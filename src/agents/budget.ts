import { daysAgo } from '../utils/dates.js';
// ============================================
// BUDGET AGENT
// Recommends scaling, reducing or pausing based on performance
// Enforces spend caps and budget change limits
// ============================================

import { BaseAgent, AgentContext, AgentResult, AgentRecommendation } from './base.js';
import { getDatabase } from '../db/index.js';
import { getPreparedStatements } from '../db/migrate.js';
import { getConfig } from '../config/index.js';
import { logger } from '../utils/logging.js';
import { formatPaiseCompact, calculateBudgetDelta, clampBudgetChange } from '../utils/currency.js';
import { checkSpendCaps, checkBudgetChange, runSafetyChecks } from '../safety/guards.js';
import { CONSTANTS } from '../config/constants.js';

export interface BudgetRecommendation {
  entityType: 'campaign' | 'ad_set';
  entityId: string;
  entityName: string;
  currentBudgetPaise: number;
  recommendedBudgetPaise: number;
  changePct: number;
  action: 'SCALE_UP' | 'SCALE_DOWN' | 'PAUSE' | 'MAINTAIN';
  reason: string;
  confidence: number;
  riskLevel: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  dataSummary: Record<string, unknown>;
}

export interface PacingStatus {
  entityType: 'campaign' | 'ad_set';
  entityId: string;
  name: string;
  dailyBudgetPaise: number;
  avgDailySpendPaise: number;
  pacingPct: number;
  status: 'UNDER_PACING' | 'ON_TRACK' | 'OVER_PACING';
  daysRemaining: number;
  projectedMonthlySpend: number;
}

export interface BudgetOutput {
  recommendations: BudgetRecommendation[];
  pacingStatus: PacingStatus[];
  spendCapStatus: Awaited<ReturnType<typeof checkSpendCaps>>;
  totalProjectedMonthlySpend: number;
  recommendationsSummary: {
    scaleUp: number;
    scaleDown: number;
    pause: number;
    maintain: number;
  };
}

export class BudgetAgent extends BaseAgent {
  constructor() {
    super('BUDGET');
  }

  async execute(context: AgentContext): Promise<AgentResult<BudgetOutput>> {
    this.context = context;
    this.recommendations = [];
    this.decisions = [];

    await this.recordAgentRun('STARTED', { trigger: context.trigger }, {});

    try {
      const output = await this.analyzeBudget();
      await this.recordAgentRun('COMPLETED', { trigger: context.trigger }, {
        recommendations: output.recommendations.length,
      });
      return { success: true, data: output, recommendations: this.recommendations, decisions: this.decisions };
    } catch (error) {
      await this.recordAgentRun('FAILED', { trigger: context.trigger }, {}, (error as Error).message);
      return { success: false, error: (error as Error).message, recommendations: [], decisions: this.decisions };
    }
  }

  private async analyzeBudget(): Promise<BudgetOutput> {
    const config = getConfig();
    const db = await getDatabase();
    const statements = await getPreparedStatements(db);

    // Check spend caps first
    const spendCapStatus = await checkSpendCaps();

    // Get active campaigns and ad sets with 7-day metrics
    const campaigns = await this.getActiveCampaignsWithMetrics(statements);
    const adSets = await this.getActiveAdSetsWithMetrics(statements);

    // Analyze pacing
    const pacingStatus = this.analyzePacing(campaigns, adSets, config);

    // Generate budget recommendations
    const budgetRecommendations = this.generateRecommendations(campaigns, adSets, config, spendCapStatus);

    // Convert to agent recommendations
    this.convertToAgentRecommendations(budgetRecommendations);

    // Summary
    const summary = {
      scaleUp: budgetRecommendations.filter(r => r.action === 'SCALE_UP').length,
      scaleDown: budgetRecommendations.filter(r => r.action === 'SCALE_DOWN').length,
      pause: budgetRecommendations.filter(r => r.action === 'PAUSE').length,
      maintain: budgetRecommendations.filter(r => r.action === 'MAINTAIN').length,
    };

    const totalProjectedMonthly = pacingStatus.reduce((sum, p) => sum + p.projectedMonthlySpend, 0);

    return {
      recommendations: budgetRecommendations,
      pacingStatus,
      spendCapStatus,
      totalProjectedMonthlySpend: totalProjectedMonthly,
      recommendationsSummary: summary,
    };
  }

  private async getActiveCampaignsWithMetrics(statements: any) {
    const db = await getDatabase();
    return await db.all(`
      SELECT
        c.id, c.name, c.status, c.daily_budget_paise, c.target_cpa_paise,
        v.spend_7d, v.revenue_7d, v.purchases_7d, v.cpa_7d, v.roas_7d,
        v.ctr_7d, v.avg_frequency_7d, v.days_with_data,
        (SELECT MAX(date) FROM daily_metrics WHERE entity_id=c.id AND entity_type='campaign' AND date < date('now')) AS last_complete_date
      FROM campaigns c
      LEFT JOIN v_campaign_performance_7d v ON v.id = c.id
      WHERE c.account_id = ? AND c.status = 'ACTIVE' AND c.deleted_at IS NULL
    `, getConfig().meta.adAccountId) as any[];
  }

  private async getActiveAdSetsWithMetrics(statements: any) {
    const db = await getDatabase();
    return await db.all(`
      SELECT
        a.id, a.name, a.campaign_id, a.status, a.daily_budget_paise,
        SUM(m.spend_paise) as spend_7d,
        SUM(m.revenue_paise) as revenue_7d,
        SUM(m.purchases) as purchases_7d,
        AVG(m.cpa_paise) as cpa_7d,
        AVG(m.roas) as roas_7d,
        AVG(m.ctr) as ctr_7d,
        AVG(m.frequency) as avg_frequency_7d,
        COUNT(DISTINCT m.date) as days_with_data
      FROM ad_sets a
      LEFT JOIN daily_metrics m ON m.entity_type = 'ad_set' AND m.entity_id = a.id
        AND m.date >= date('now', '-7 days') AND m.date <= date('now', '-1 day')
      WHERE a.account_id = ? AND a.status = 'ACTIVE' AND a.deleted_at IS NULL
      GROUP BY a.id
    `, getConfig().meta.adAccountId) as any[];
  }

  private analyzePacing(
    campaigns: any[],
    adSets: any[],
    config: any
  ): PacingStatus[] {
    const results: PacingStatus[] = [];

    for (const c of campaigns) {
      const dailyBudget = c.daily_budget_paise || config.campaign.dailyBudgetPaise;
      const avgDailySpend = c.days_with_data > 0 ? c.spend_7d / c.days_with_data : 0;
      const pacingPct = dailyBudget > 0 ? (avgDailySpend / dailyBudget) * 100 : 0;

      let status: 'UNDER_PACING' | 'ON_TRACK' | 'OVER_PACING' = 'ON_TRACK';
      if (pacingPct < 70) status = 'UNDER_PACING';
      else if (pacingPct > 110) status = 'OVER_PACING';

      results.push({
        entityType: 'campaign',
        entityId: c.id,
        name: c.name,
        dailyBudgetPaise: dailyBudget,
        avgDailySpendPaise: Math.round(avgDailySpend),
        pacingPct,
        status,
        daysRemaining: 30 - new Date().getDate(),
        projectedMonthlySpend: Math.round(avgDailySpend * 30),
      });
    }

    for (const a of adSets) {
      const dailyBudget = a.daily_budget_paise || (a.campaign_id ? campaigns.find(c => c.id === a.campaign_id)?.daily_budget_paise : config.campaign.dailyBudgetPaise) || config.campaign.dailyBudgetPaise;
      const avgDailySpend = a.days_with_data > 0 ? a.spend_7d / a.days_with_data : 0;
      const pacingPct = dailyBudget > 0 ? (avgDailySpend / dailyBudget) * 100 : 0;

      let status: 'UNDER_PACING' | 'ON_TRACK' | 'OVER_PACING' = 'ON_TRACK';
      if (pacingPct < 70) status = 'UNDER_PACING';
      else if (pacingPct > 110) status = 'OVER_PACING';

      results.push({
        entityType: 'ad_set',
        entityId: a.id,
        name: a.name,
        dailyBudgetPaise: dailyBudget,
        avgDailySpendPaise: Math.round(avgDailySpend),
        pacingPct,
        status,
        daysRemaining: 30 - new Date().getDate(),
        projectedMonthlySpend: Math.round(avgDailySpend * 30),
      });
    }

    return results;
  }

  private generateRecommendations(
    campaigns: any[],
    adSets: any[],
    config: any,
    spendCapStatus: any
  ): BudgetRecommendation[] {
    const recommendations: BudgetRecommendation[] = [];

    // Campaign-level recommendations
    for (const c of campaigns) {
      const dailyBudget = c.daily_budget_paise || config.campaign.dailyBudgetPaise;
      const targetCpa = c.target_cpa_paise || config.campaign.targetCpaPaise;
      const avgDailySpend = c.days_with_data > 0 ? c.spend_7d / c.days_with_data : 0;
      const pacingPct = dailyBudget > 0 ? (avgDailySpend / dailyBudget) * 100 : 0;
      const cpa7d = c.cpa_7d;
      const roas7d = c.roas_7d;

      // Safety check: don't recommend if spend caps near limit
      if (c.last_complete_date !== daysAgo(1) || spendCapStatus.daily.pctUsed > 90 || spendCapStatus.monthly.pctUsed > 90) {
        recommendations.push({
          entityType: 'campaign',
          entityId: c.id,
          entityName: c.name,
          currentBudgetPaise: dailyBudget,
          recommendedBudgetPaise: dailyBudget,
          changePct: 0,
          action: 'MAINTAIN',
          reason: 'Holding budget until spend and data freshness checks pass',
          confidence: 1.0,
          riskLevel: 'LOW',
          dataSummary: { spendCapDailyPct: spendCapStatus.daily.pctUsed, spendCapMonthlyPct: spendCapStatus.monthly.pctUsed },
        });
        continue;
      }

      // Scale up: Good CPA + under-pacing
      if (cpa7d && cpa7d < targetCpa * 0.8 && pacingPct < 80 && c.purchases_7d >= config.safety.minConversions) {
        const proposedBudget = Math.round(dailyBudget * 1.2);
        const clampedBudget = clampBudgetChange(dailyBudget, proposedBudget, config.safety.maxDailyBudgetChangePct);
        const changePct = calculateBudgetDelta(dailyBudget, clampedBudget) * 100;

        recommendations.push({
          entityType: 'campaign',
          entityId: c.id,
          entityName: c.name,
          currentBudgetPaise: dailyBudget,
          recommendedBudgetPaise: clampedBudget,
          changePct,
          action: 'SCALE_UP',
          reason: `CPA ${formatPaiseCompact(cpa7d)} is ${((targetCpa - cpa7d) / targetCpa * 100).toFixed(0)}% below target ${formatPaiseCompact(targetCpa)}, pacing at ${pacingPct.toFixed(0)}%`,
          confidence: 0.75,
          riskLevel: 'LOW',
          dataSummary: { cpa7d, targetCpa, pacingPct, purchases7d: c.purchases_7d, roas7d },
        });
      }
      // Scale down: Bad CPA + over-pacing
      else if (cpa7d && cpa7d > targetCpa * 1.5 && pacingPct > 90) {
        const proposedBudget = Math.round(dailyBudget * 0.8);
        const clampedBudget = clampBudgetChange(dailyBudget, proposedBudget, config.safety.maxDailyBudgetChangePct);
        const changePct = calculateBudgetDelta(dailyBudget, clampedBudget) * 100;

        recommendations.push({
          entityType: 'campaign',
          entityId: c.id,
          entityName: c.name,
          currentBudgetPaise: dailyBudget,
          recommendedBudgetPaise: clampedBudget,
          changePct,
          action: 'SCALE_DOWN',
          reason: `CPA ${formatPaiseCompact(cpa7d)} is ${((cpa7d - targetCpa) / targetCpa * 100).toFixed(0)}% above target ${formatPaiseCompact(targetCpa)}, pacing at ${pacingPct.toFixed(0)}%`,
          confidence: 0.8,
          riskLevel: 'MEDIUM',
          dataSummary: { cpa7d, targetCpa, pacingPct, purchases7d: c.purchases_7d, roas7d },
        });
      }
      // Pause: Very bad CPA with sufficient data
      else if (cpa7d && cpa7d > targetCpa * 3 && c.purchases_7d >= config.safety.minConversions && c.days_with_data >= config.safety.minDays) {
        recommendations.push({
          entityType: 'campaign',
          entityId: c.id,
          entityName: c.name,
          currentBudgetPaise: dailyBudget,
          recommendedBudgetPaise: 0,
          changePct: -100,
          action: 'PAUSE',
          reason: `CPA ${formatPaiseCompact(cpa7d)} is 3x target ${formatPaiseCompact(targetCpa)} with sufficient data (${c.days_with_data}d, ${c.purchases_7d} purchases)`,
          confidence: 0.85,
          riskLevel: 'HIGH',
          dataSummary: { cpa7d, targetCpa, pacingPct, purchases7d: c.purchases_7d, daysWithData: c.days_with_data },
        });
      }
      // Maintain
      else {
        recommendations.push({
          entityType: 'campaign',
          entityId: c.id,
          entityName: c.name,
          currentBudgetPaise: dailyBudget,
          recommendedBudgetPaise: dailyBudget,
          changePct: 0,
          action: 'MAINTAIN',
          reason: `CPA ${cpa7d ? formatPaiseCompact(cpa7d) : 'N/A'} vs target ${formatPaiseCompact(targetCpa)}, pacing ${pacingPct.toFixed(0)}% - holding`,
          confidence: 0.6,
          riskLevel: 'LOW',
          dataSummary: { cpa7d, targetCpa, pacingPct, purchases7d: c.purchases_7d, daysWithData: c.days_with_data },
        });
      }
    }

    // Ad set level recommendations (similar logic)
    for (const a of adSets) {
      if (!a.daily_budget_paise) continue; // Using campaign budget

      const dailyBudget = a.daily_budget_paise;
      const targetCpa = config.campaign.targetCpaPaise;
      const avgDailySpend = a.days_with_data > 0 ? a.spend_7d / a.days_with_data : 0;
      const pacingPct = dailyBudget > 0 ? (avgDailySpend / dailyBudget) * 100 : 0;
      const cpa7d = a.cpa_7d;
      const roas7d = a.roas_7d;

      if (cpa7d && cpa7d < targetCpa * 0.8 && pacingPct < 80 && a.purchases_7d >= config.safety.minConversions) {
        const proposedBudget = Math.round(dailyBudget * 1.15);
        const clampedBudget = clampBudgetChange(dailyBudget, proposedBudget, config.safety.maxDailyBudgetChangePct);
        const changePct = calculateBudgetDelta(dailyBudget, clampedBudget) * 100;

        recommendations.push({
          entityType: 'ad_set',
          entityId: a.id,
          entityName: a.name,
          currentBudgetPaise: dailyBudget,
          recommendedBudgetPaise: clampedBudget,
          changePct,
          action: 'SCALE_UP',
          reason: `Ad set CPA ${formatPaiseCompact(cpa7d)} below target, pacing ${pacingPct.toFixed(0)}%`,
          confidence: 0.7,
          riskLevel: 'LOW',
          dataSummary: { cpa7d, targetCpa, pacingPct, purchases7d: a.purchases_7d, roas7d },
        });
      } else if (cpa7d && cpa7d > targetCpa * 2 && pacingPct > 80) {
        const proposedBudget = Math.round(dailyBudget * 0.7);
        const clampedBudget = clampBudgetChange(dailyBudget, proposedBudget, config.safety.maxDailyBudgetChangePct);
        const changePct = calculateBudgetDelta(dailyBudget, clampedBudget) * 100;

        recommendations.push({
          entityType: 'ad_set',
          entityId: a.id,
          entityName: a.name,
          currentBudgetPaise: dailyBudget,
          recommendedBudgetPaise: clampedBudget,
          changePct,
          action: 'SCALE_DOWN',
          reason: `Ad set CPA ${formatPaiseCompact(cpa7d)} 2x target, pacing ${pacingPct.toFixed(0)}%`,
          confidence: 0.75,
          riskLevel: 'MEDIUM',
          dataSummary: { cpa7d, targetCpa, pacingPct, purchases7d: a.purchases_7d, roas7d },
        });
      }
    }

    return recommendations;
  }

  private convertToAgentRecommendations(budgetRecs: BudgetRecommendation[]): void {
    for (const rec of budgetRecs) {
      if (rec.action === 'MAINTAIN') continue;

      let actionType = 'UPDATE_BUDGET';
      if (rec.action === 'PAUSE') actionType = rec.entityType === 'campaign' ? 'PAUSE_CAMPAIGN' : 'PAUSE_AD_SET';

      const riskLevel = rec.riskLevel;
      const confidence = rec.confidence;

      this.addRecommendation({
        actionType,
        entityType: rec.entityType,
        entityId: rec.entityId,
        payload: {
          [rec.entityType === 'campaign' ? 'campaign_id' : 'ad_set_id']: rec.entityId,
          previous_budget_paise: rec.currentBudgetPaise,
          new_budget_paise: rec.recommendedBudgetPaise,
          reason: rec.action,
        },
        riskLevel,
        reason: rec.reason,
        dataSummary: rec.dataSummary,
        confidence,
      });
    }
  }
}