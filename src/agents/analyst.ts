// ============================================
// ANALYST AGENT
// Reads performance, detects creative fatigue and anomalies
// ============================================

import { BaseAgent, AgentContext, AgentResult, AgentRecommendation } from './base.js';
import { getDatabase } from '../db/index.js';
import { getPreparedStatements } from '../db/migrate.js';
import { getConfig } from '../config/index.js';
import { logger } from '../utils/logging.js';
import { toAccountDate, daysAgo, startOfDayInAccountTz } from '../utils/dates.js';
import { formatPaiseCompact, calculateCTR, calculateCPA as calcCPA, calculateROAS } from '../utils/currency.js';
import { CONSTANTS } from '../config/constants.js';

export interface CreativeFatigueSignal {
  adId: string;
  adName: string;
  frequency: number;
  ctrDropPct: number;
  baselineCtr: number;
  currentCtr: number;
  daysRunning: number;
  spendPaise: number;
  purchases: number;
  severity: 'MILD' | 'MODERATE' | 'SEVERE';
}

export interface AnomalySignal {
  entityType: 'campaign' | 'ad_set' | 'ad';
  entityId: string;
  entityName: string;
  metric: 'CPA' | 'SPEND' | 'CTR' | 'CONVERSIONS' | 'ROAS';
  baselineValue: number;
  currentValue: number;
  changePct: number;
  severity: 'LOW' | 'MEDIUM' | 'HIGH';
  description: string;
}

export interface PerformanceSummary {
  entityType: 'campaign' | 'ad_set' | 'ad';
  entityId: string;
  name: string;
  status: string;
  spend7d: number;
  revenue7d: number;
  purchases7d: number;
  cpa7d: number | null;
  roas7d: number | null;
  ctr7d: number;
  frequency7d: number;
  impressions7d: number;
  clicks7d: number;
  latestDate?: string;
  daysWithData: number;
  fatigueSignals: CreativeFatigueSignal[];
  anomalies: AnomalySignal[];
}

export interface AnalystOutput {
  accountSummary: {
    totalSpend7d: number;
    totalRevenue7d: number;
    totalPurchases7d: number;
    avgCpa7d: number | null;
    avgRoas7d: number | null;
    activeCampaigns: number;
    activeAdSets: number;
    activeAds: number;
  };
  performanceByCampaign: PerformanceSummary[];
  performanceByAdSet: PerformanceSummary[];
  performanceByAd: PerformanceSummary[];
  fatigueAlerts: CreativeFatigueSignal[];
  anomalyAlerts: AnomalySignal[];
  recommendations: AgentRecommendation[];
}

export class AnalystAgent extends BaseAgent {
  constructor() {
    super('ANALYST');
  }

  async execute(context: AgentContext): Promise<AgentResult<AnalystOutput>> {
    this.context = context;
    this.recommendations = [];
    this.decisions = [];

    await this.recordAgentRun('STARTED', { trigger: context.trigger }, {});

    try {
      const output = await this.analyze();
      await this.recordAgentRun('COMPLETED', { trigger: context.trigger }, { campaignsAnalyzed: output.performanceByCampaign.length });
      return { success: true, data: output, recommendations: this.recommendations, decisions: this.decisions };
    } catch (error) {
      await this.recordAgentRun('FAILED', { trigger: context.trigger }, {}, (error as Error).message);
      return { success: false, error: (error as Error).message, recommendations: [], decisions: this.decisions };
    }
  }

  private async analyze(): Promise<AnalystOutput> {
    const config = getConfig();
    const db = await getDatabase();
    const statements = await getPreparedStatements(db);

    // Get date range (last 7 days, excluding today which may be incomplete)
    const until = daysAgo(1);
    const since = daysAgo(8);

    this.logger.info({ since, until }, 'Starting analysis');

    // Fetch all active entities
    const campaigns = await this.getActiveCampaigns(statements);
    const adSets = await this.getActiveAdSets(statements);
    const ads = await this.getActiveAds(statements);

    // Analyze each level
    const campaignPerf = await this.analyzeEntities('campaign', campaigns, since, until, statements);
    const adSetPerf = await this.analyzeEntities('ad_set', adSets, since, until, statements);
    const adPerf = await this.analyzeEntities('ad', ads, since, until, statements);

    // Collect fatigue signals (only for ads)
    const fatigueAlerts = adPerf.flatMap(p => p.fatigueSignals).filter(f => f.severity !== 'MILD');

    // Collect anomalies
    const anomalyAlerts = [
      ...campaignPerf.flatMap(p => p.anomalies),
      ...adSetPerf.flatMap(p => p.anomalies),
      ...adPerf.flatMap(p => p.anomalies),
    ].filter(a => a.severity !== 'LOW');

    // Generate recommendations
    this.generateRecommendations(campaignPerf, adSetPerf, adPerf, fatigueAlerts, anomalyAlerts);

    // Account summary
    const accountSummary = this.computeAccountSummary(campaignPerf);

    return {
      accountSummary,
      performanceByCampaign: campaignPerf,
      performanceByAdSet: adSetPerf,
      performanceByAd: adPerf,
      fatigueAlerts,
      anomalyAlerts,
      recommendations: this.recommendations,
    };
  }

  private async getActiveCampaigns(statements: any) {
    const rows = await statements.campaigns.getActive.all(getConfig().meta.adAccountId) || [];
    return rows.map((r: any) => ({ id: r.id, name: r.name, status: r.status }));
  }

  private async getActiveAdSets(statements: any) {
    const rows = await (await getDatabase()).all('SELECT * FROM ad_sets WHERE account_id = ?', getConfig().meta.adAccountId) || [];
    return rows.filter((r: any) => r.status === 'ACTIVE' && !r.deleted_at)
      .map((r: any) => ({ id: r.id, name: r.name, campaign_id: r.campaign_id, status: r.status }));
  }

  private async getActiveAds(statements: any) {
    const db = await getDatabase();
    const rows = await db.all('SELECT id, name, ad_set_id, campaign_id, status FROM ads WHERE status = "ACTIVE" AND deleted_at IS NULL') as any[];
    return rows.map(r => ({ id: r.id, name: r.name, ad_set_id: r.ad_set_id, campaign_id: r.campaign_id, status: r.status }));
  }

  private async analyzeEntities(
    entityType: 'campaign' | 'ad_set' | 'ad',
    entities: Array<{ id: string; name: string; status: string; campaign_id?: string; ad_set_id?: string }>,
    since: string,
    until: string,
    statements: any
  ): Promise<PerformanceSummary[]> {
    const results: PerformanceSummary[] = [];

    for (const entity of entities) {
      const metrics = await statements.daily_metrics.getByEntity.all(entityType, entity.id, since, until) || [];



      const summary = this.computeEntitySummary(entityType, entity, metrics);
      summary.fatigueSignals = entityType === 'ad' ? this.detectFatigue(entity, await statements.daily_metrics.getByEntity.all(entityType, entity.id, daysAgo(21), until)) : [];
      summary.anomalies = summary.latestDate === until ? this.detectAnomalies(entityType, entity, metrics) : [];

      results.push(summary);
    }

    return results;
  }

  private computeEntitySummary(
    entityType: 'campaign' | 'ad_set' | 'ad',
    entity: { id: string; name: string; status: string },
    metrics: any[]
  ): PerformanceSummary {
    const spend7d = metrics.reduce((sum, m) => sum + m.spend_paise, 0);
    const revenue7d = metrics.reduce((sum, m) => sum + m.revenue_paise, 0);
    const purchases7d = metrics.reduce((sum, m) => sum + m.purchases, 0);
    const impressions7d = metrics.reduce((sum, m) => sum + m.impressions, 0);
    const clicks7d = metrics.reduce((sum, m) => sum + m.clicks, 0);
    const avgFrequency = metrics.length > 0
      ? metrics.reduce((sum, m) => sum + m.frequency, 0) / metrics.length
      : 0;

    const cpa7d = calcCPA(spend7d, purchases7d);
    const roas7d = calculateROAS(revenue7d, spend7d);
    const ctr7d = impressions7d > 0 ? clicks7d / impressions7d : 0;
    const daysWithData = new Set(metrics.map(m => m.date)).size;

    return {
      entityType,
      entityId: entity.id,
      name: entity.name,
      status: entity.status,
      spend7d,
      revenue7d,
      purchases7d,
      cpa7d,
      roas7d,
      ctr7d,
      frequency7d: avgFrequency,
      impressions7d,
      clicks7d,
      latestDate: metrics[0]?.date,
      daysWithData,
      fatigueSignals: [],
      anomalies: [],
    };
  }

  private detectFatigue(entity: { id: string; name: string }, metrics: any[]): CreativeFatigueSignal[] {
    const config = getConfig();

    // Need at least 7 days of data for fatigue detection
    if (metrics.length < 7) return [];

    // Sort by date
    const sorted = [...metrics].sort((a, b) => a.date.localeCompare(b.date));

    // Calculate baseline CTR (first 3 days with spend)
    const baselineDays = sorted.filter(m => m.spend_paise > 0).slice(0, 3);
    if (baselineDays.length < 2) return [];

    const baselineCtr = baselineDays.reduce((sum, m) => sum + (m.ctr || 0), 0) / baselineDays.length;

    // Current CTR (last 3 days with spend)
    const currentDays = sorted.filter(m => m.spend_paise > 0).slice(-3);
    if (currentDays.length < 2) return [];

    const currentCtr = currentDays.reduce((sum, m) => sum + (m.ctr || 0), 0) / currentDays.length;

    // Average frequency (last 7 days)
    const avgFrequency = sorted.slice(-7).reduce((sum, m) => sum + m.frequency, 0) / Math.min(7, sorted.length);

    const ctrDropPct = baselineCtr > 0 ? ((baselineCtr - currentCtr) / baselineCtr) * 100 : 0;

    const totalSpend = sorted.reduce((sum, m) => sum + m.spend_paise, 0);
    const totalPurchases = sorted.reduce((sum, m) => sum + m.purchases, 0);
    const daysRunning = sorted.length;

    // Check thresholds
    const frequencyThreshold = config.safety.fatigueFrequencyThreshold;
    const ctrDropThreshold = config.safety.fatigueCtrDropPct;

    if (avgFrequency < frequencyThreshold && ctrDropPct < ctrDropThreshold) {
      return [];
    }

    let severity: 'MILD' | 'MODERATE' | 'SEVERE' = 'MILD';
    if (avgFrequency > frequencyThreshold * 1.5 || ctrDropPct > ctrDropThreshold * 1.5) {
      severity = 'SEVERE';
    } else if (avgFrequency > frequencyThreshold || ctrDropPct > ctrDropThreshold) {
      severity = 'MODERATE';
    }

    return [{
      adId: entity.id,
      adName: entity.name,
      frequency: avgFrequency,
      ctrDropPct,
      baselineCtr,
      currentCtr,
      daysRunning,
      spendPaise: totalSpend,
      purchases: totalPurchases,
      severity,
    }];
  }

  private detectAnomalies(
    entityType: 'campaign' | 'ad_set' | 'ad',
    entity: { id: string; name: string },
    metrics: any[]
  ): AnomalySignal[] {
    const config = getConfig();
    const anomalies: AnomalySignal[] = [];

    if (metrics.length < 3) return anomalies;

    const sorted = [...metrics].sort((a, b) => a.date.localeCompare(b.date));
    const recent = sorted.slice(-1); // Last 3 days
    const baseline = sorted.slice(0, -1); // Earlier days

    if (baseline.length === 0) return anomalies;

    // Baseline averages
    const baselineSpend = baseline.reduce((sum, m) => sum + m.spend_paise, 0) / baseline.length;
    const baselineCpa = baseline.filter(m => m.purchases > 0)
      .reduce((sum, m) => sum + (m.cpa_paise || 0), 0) / baseline.filter(m => m.purchases > 0).length || 0;
    const baselineCtr = baseline.reduce((sum, m) => sum + (m.ctr || 0), 0) / baseline.length;
    const baselineConv = baseline.reduce((sum, m) => sum + m.purchases, 0) / baseline.length;

    // Recent averages
    const recentSpend = recent.reduce((sum, m) => sum + m.spend_paise, 0) / recent.length;
    const recentCpa = recent.filter(m => m.purchases > 0)
      .reduce((sum, m) => sum + (m.cpa_paise || 0), 0) / recent.filter(m => m.purchases > 0).length || 0;
    const recentCtr = recent.reduce((sum, m) => sum + (m.ctr || 0), 0) / recent.length;
    const recentConv = recent.reduce((sum, m) => sum + m.purchases, 0) / recent.length;

    const cpaMultiplier = config.safety.anomalyCpaMultiplier;
    const spendSpikePct = config.safety.anomalySpendSpikePct;

    // CPA anomaly
    if (baselineCpa > 0 && recentCpa >= baselineCpa * cpaMultiplier) {
      anomalies.push({
        entityType,
        entityId: entity.id,
        entityName: entity.name,
        metric: 'CPA',
        baselineValue: baselineCpa,
        currentValue: recentCpa,
        changePct: ((recentCpa - baselineCpa) / baselineCpa) * 100,
        severity: recentCpa >= baselineCpa * cpaMultiplier ? 'HIGH' : 'MEDIUM',
        description: `CPA increased ${((recentCpa - baselineCpa) / baselineCpa * 100).toFixed(0)}% vs baseline`,
      });
    }

    // Spend spike
    if (baselineSpend > 0 && recentSpend > baselineSpend * (1 + spendSpikePct / 100)) {
      anomalies.push({
        entityType,
        entityId: entity.id,
        entityName: entity.name,
        metric: 'SPEND',
        baselineValue: baselineSpend,
        currentValue: recentSpend,
        changePct: ((recentSpend - baselineSpend) / baselineSpend) * 100,
        severity: recentSpend > baselineSpend * 2 ? 'HIGH' : 'MEDIUM',
        description: `Daily spend spiked ${((recentSpend - baselineSpend) / baselineSpend * 100).toFixed(0)}%`,
      });
    }

    // CTR drop (not fatigue, just anomaly)
    if (baselineCtr > 0 && recentCtr < baselineCtr * 0.5) {
      anomalies.push({
        entityType,
        entityId: entity.id,
        entityName: entity.name,
        metric: 'CTR',
        baselineValue: baselineCtr,
        currentValue: recentCtr,
        changePct: ((recentCtr - baselineCtr) / baselineCtr) * 100,
        severity: 'MEDIUM',
        description: `CTR dropped ${((recentCtr - baselineCtr) / baselineCtr * 100).toFixed(0)}%`,
      });
    }

    // Conversion drop
    if (recentConv === 0 && (baselineConv > 0 || sorted.reduce((sum, m) => sum + m.spend_paise, 0) >= config.safety.minSpendPaise && recentCtr >= 0.02)) {
      anomalies.push({
        entityType,
        entityId: entity.id,
        entityName: entity.name,
        metric: 'CONVERSIONS',
        baselineValue: baselineConv,
        currentValue: 0,
        changePct: -100,
        severity: 'HIGH',
        description: 'Recorded zero conversions; verify tracking before taking action',
      });
    }

    // ROAS drop
    const baselineRoas = baseline.filter(m => m.roas !== null && m.roas !== undefined)
      .reduce((sum, m) => sum + (m.roas || 0), 0) / baseline.filter(m => m.roas !== null).length || 0;
    const recentRoas = recent.filter(m => m.roas !== null && m.roas !== undefined)
      .reduce((sum, m) => sum + (m.roas || 0), 0) / recent.filter(m => m.roas !== null).length || 0;

    if (baselineRoas > 0 && recentRoas < baselineRoas * 0.5) {
      anomalies.push({
        entityType,
        entityId: entity.id,
        entityName: entity.name,
        metric: 'ROAS',
        baselineValue: baselineRoas,
        currentValue: recentRoas,
        changePct: ((recentRoas - baselineRoas) / baselineRoas) * 100,
        severity: 'HIGH',
        description: `ROAS dropped ${((recentRoas - baselineRoas) / baselineRoas * 100).toFixed(0)}%`,
      });
    }

    return anomalies;
  }

  private computeAccountSummary(campaignPerf: PerformanceSummary[]) {
    const totalSpend7d = campaignPerf.reduce((sum, c) => sum + c.spend7d, 0);
    const totalRevenue7d = campaignPerf.reduce((sum, c) => sum + c.revenue7d, 0);
    const totalPurchases7d = campaignPerf.reduce((sum, c) => sum + c.purchases7d, 0);

    return {
      totalSpend7d,
      totalRevenue7d,
      totalPurchases7d,
      avgCpa7d: calcCPA(totalSpend7d, totalPurchases7d),
      avgRoas7d: calculateROAS(totalRevenue7d, totalSpend7d),
      activeCampaigns: campaignPerf.filter(c => c.status === 'ACTIVE').length,
      activeAdSets: 0, // Will be filled by caller
      activeAds: 0,
    };
  }

  private generateRecommendations(
    campaigns: PerformanceSummary[],
    adSets: PerformanceSummary[],
    ads: PerformanceSummary[],
    fatigueAlerts: CreativeFatigueSignal[],
    anomalyAlerts: AnomalySignal[]
  ): void {
    const config = getConfig();

    // Fatigue recommendations
    for (const fatigue of fatigueAlerts) {
      if (fatigue.severity === 'SEVERE' || fatigue.severity === 'MODERATE') {
        this.addRecommendation({
          actionType: 'PAUSE_AD',
          entityType: 'ad',
          entityId: fatigue.adId,
          payload: { ad_id: fatigue.adId, reason: 'CREATIVE_FATIGUE' },
          riskLevel: 'MEDIUM',
          reason: `Creative fatigue detected: frequency ${fatigue.frequency.toFixed(1)}, CTR drop ${fatigue.ctrDropPct.toFixed(0)}%`,
          dataSummary: {
            frequency: fatigue.frequency,
            ctrDropPct: fatigue.ctrDropPct,
            baselineCtr: fatigue.baselineCtr,
            currentCtr: fatigue.currentCtr,
            spendPaise: fatigue.spendPaise,
            purchases: fatigue.purchases,
          },
          confidence: fatigue.severity === 'SEVERE' ? 0.9 : 0.7,
        });
      }
    }

    // Anomaly recommendations
    for (const anomaly of anomalyAlerts) {
      if (anomaly.severity === 'HIGH') {
        let actionType = 'PAUSE_AD';
        let entityType: 'campaign' | 'ad_set' | 'ad' = 'ad';

        if (anomaly.entityType === 'campaign') {
          actionType = 'PAUSE_CAMPAIGN';
          entityType = 'campaign';
        } else if (anomaly.entityType === 'ad_set') {
          actionType = 'PAUSE_AD_SET';
          entityType = 'ad_set';
        }

        this.addRecommendation({
          actionType,
          entityType,
          entityId: anomaly.entityId,
          payload: { [entityType === 'campaign' ? 'campaign_id' : entityType === 'ad_set' ? 'ad_set_id' : 'ad_id']: anomaly.entityId, reason: `ANOMALY_${anomaly.metric}` },
          riskLevel: 'HIGH',
          reason: `${anomaly.metric} anomaly: ${anomaly.description}`,
          dataSummary: {
            metric: anomaly.metric,
            baseline: anomaly.baselineValue,
            current: anomaly.currentValue,
            changePct: anomaly.changePct,
          },
          confidence: 0.8,
        });
      }
    }

    // Budget pacing recommendations
    for (const campaign of campaigns) {
      if (campaign.status !== 'ACTIVE' || campaign.latestDate !== daysAgo(1) || campaign.daysWithData < config.safety.minDays || campaign.purchases7d < config.safety.minConversions) continue;

      const dailyBudget = config.campaign.dailyBudgetPaise;
      const avgDailySpend = campaign.spend7d / Math.max(campaign.daysWithData, 1);
      const pacingPct = (avgDailySpend / dailyBudget) * 100;

      if (pacingPct < 50 && campaign.cpa7d && campaign.cpa7d < config.campaign.targetCpaPaise) {
        // Under-pacing with good CPA - consider scaling
        this.addRecommendation({
          actionType: 'UPDATE_BUDGET',
          entityType: 'campaign',
          entityId: campaign.entityId,
          payload: {
            campaign_id: campaign.entityId,
            previous_budget_paise: dailyBudget,
            new_budget_paise: Math.round(dailyBudget * 1.2),
            reason: 'UNDER_PACING_GOOD_CPA',
          },
          riskLevel: 'LOW',
          reason: `Campaign under-pacing (${pacingPct.toFixed(0)}% of budget) with CPA ${formatPaiseCompact(campaign.cpa7d)} < target`,
          dataSummary: {
            currentBudgetPaise: dailyBudget,
            avgDailySpend: avgDailySpend,
            pacingPct,
            cpa7d: campaign.cpa7d,
            targetCpaPaise: config.campaign.targetCpaPaise,
          },
          confidence: 0.6,
        });
      } else if (pacingPct > 100 && campaign.cpa7d && campaign.cpa7d > config.campaign.targetCpaPaise * 1.5) {
        // Over-pacing with bad CPA - reduce budget
        this.addRecommendation({
          actionType: 'UPDATE_BUDGET',
          entityType: 'campaign',
          entityId: campaign.entityId,
          payload: {
            campaign_id: campaign.entityId,
            previous_budget_paise: dailyBudget,
            new_budget_paise: Math.round(dailyBudget * 0.8),
            reason: 'OVER_PACING_BAD_CPA',
          },
          riskLevel: 'MEDIUM',
          reason: `Campaign over-pacing (${pacingPct.toFixed(0)}% of budget) with CPA ${formatPaiseCompact(campaign.cpa7d)} > 1.5x target`,
          dataSummary: {
            currentBudgetPaise: dailyBudget,
            avgDailySpend: avgDailySpend,
            pacingPct,
            cpa7d: campaign.cpa7d,
            targetCpaPaise: config.campaign.targetCpaPaise,
          },
          confidence: 0.7,
        });
      }
    }

    // Min data warnings
    for (const ad of [...campaigns, ...adSets, ...ads]) {
      const minData = ad.latestDate !== daysAgo(1) || ad.daysWithData < config.safety.minDays || ad.spend7d < config.safety.minSpendPaise || ad.purchases7d < config.safety.minConversions;
      if (minData && ad.status === 'ACTIVE') {
        this.addRecommendation({
          actionType: 'NO_ACTION',
          entityType: ad.entityType,
          entityId: ad.entityId,
          payload: { reason: 'INSUFFICIENT_DATA' },
          riskLevel: 'LOW',
          reason: `Insufficient data for decisions: ${ad.daysWithData} days, ${formatPaiseCompact(ad.spend7d)} spend, ${ad.purchases7d} conversions`,
          dataSummary: {
            daysWithData: ad.daysWithData,
            spendPaise: ad.spend7d,
            purchases: ad.purchases7d,
            minDays: config.safety.minDays,
            minSpendPaise: config.safety.minSpendPaise,
            minConversions: config.safety.minConversions,
          },
          confidence: 1.0,
        });
      }
    }
  }
}