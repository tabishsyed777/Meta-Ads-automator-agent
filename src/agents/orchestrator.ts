// ============================================
// ORCHESTRATOR AGENT
// Plans the work, assigns agents, keeps decision log
// Runs daily loop: observe > diagnose > propose > check > approve > execute > measure > learn
// ============================================

import { BaseAgent, AgentContext, AgentResult, AgentRecommendation } from './base.js';
import { getDatabase } from '../db/index.js';
import { getPreparedStatements } from '../db/migrate.js';
import { getConfig } from '../config/index.js';
import { logger } from '../utils/logging.js';
import { formatDailyBrief } from '../safety/approval.js';
import { isKillSwitchActive, getOperationMode } from '../safety/guards.js';
import { AnalystAgent } from './analyst.js';
import { StrategistAgent } from './strategist.js';
import { CreativeAgent } from './creative.js';
import { BudgetAgent } from './budget.js';
import { ComplianceAgent } from './compliance.js';
import { SkepticAgent } from './skeptic.js';
import { ExecutorAgent } from './executor.js';
import { CONSTANTS } from '../config/constants.js';

export interface DailyRunSummary {
  date: string;
  phase: 'OBSERVE' | 'DIAGNOSE' | 'PROPOSE' | 'CHECK' | 'APPROVE' | 'EXECUTE' | 'MEASURE' | 'LEARN';
  agent: string;
  status: 'STARTED' | 'COMPLETED' | 'FAILED' | 'SKIPPED';
  durationMs: number;
  outputSummary: Record<string, unknown>;
  error?: string;
}

export interface OrchestratorOutput {
  dailyBrief: string;
  runSummary: DailyRunSummary[];
  allRecommendations: AgentRecommendation[];
  approvedActions: number;
  executedActions: number;
}

export class OrchestratorAgent extends BaseAgent {
  private agents: Map<string, BaseAgent> = new Map();
  private runSummary: DailyRunSummary[] = [];

  constructor() {
    super('ORCHESTRATOR');
    this.initializeAgents();
  }

  private initializeAgents(): void {
    this.agents.set('ANALYST', new AnalystAgent());
    this.agents.set('STRATEGIST', new StrategistAgent());
    this.agents.set('CREATIVE', new CreativeAgent());
    this.agents.set('BUDGET', new BudgetAgent());
    this.agents.set('COMPLIANCE', new ComplianceAgent());
    this.agents.set('SKEPTIC', new SkepticAgent());
    this.agents.set('EXECUTOR', new ExecutorAgent());
  }

  async execute(context: AgentContext): Promise<AgentResult<OrchestratorOutput>> {
    this.context = context;
    this.recommendations = [];
    this.decisions = [];
    this.runSummary = [];

    await this.recordAgentRun('STARTED', { trigger: context.trigger }, {});

    try {
      // Check kill switch
      if (isKillSwitchActive()) {
        logger.warn('Kill switch active - skipping daily run');
        await this.recordAgentRun('SKIPPED', { trigger: context.trigger }, { reason: 'kill_switch' });
        return { success: true, data: { dailyBrief: 'Kill switch active - no actions taken', runSummary: [], allRecommendations: [], approvedActions: 0, executedActions: 0 }, recommendations: [], decisions: this.decisions };
      }

      // Phase 1: OBSERVE - Sync data from Meta
      await this.runPhase('OBSERVE', 'SYNC', async () => {
        await this.syncFromMeta();
        return { success: true, recommendations: [], decisions: [] };
      });

      // Phase 2: DIAGNOSE - Analyst reads performance
      const analystResult = await this.runPhase('DIAGNOSE', 'ANALYST', async () => {
        const agent = this.agents.get('ANALYST')!;
        return agent.execute({ ...context, metadata: { phase: 'DIAGNOSE' } });
      });

      // Phase 3: PROPOSE - Other agents propose actions
      const strategistResult = await this.runPhase('PROPOSE', 'STRATEGIST', async () => {
        const agent = this.agents.get('STRATEGIST')!;
        return agent.execute({ ...context, metadata: { phase: 'PROPOSE', analystData: analystResult?.data } });
      });

      const creativeResult = await this.runPhase('PROPOSE', 'CREATIVE', async () => {
        const agent = this.agents.get('CREATIVE')!;
        return agent.execute({ ...context, metadata: { phase: 'PROPOSE', analystData: analystResult?.data } });
      });

      const budgetResult = await this.runPhase('PROPOSE', 'BUDGET', async () => {
        const agent = this.agents.get('BUDGET')!;
        return agent.execute({ ...context, metadata: { phase: 'PROPOSE', analystData: analystResult?.data } });
      });

      // Phase 4: CHECK - Compliance validates
      const allProposals = [
        ...(strategistResult?.recommendations || []),
        ...(creativeResult?.recommendations || []),
        ...(budgetResult?.recommendations || []),
      ];

      const complianceResult = await this.runPhase<any>('CHECK', 'COMPLIANCE', async () => {
        const agent = this.agents.get('COMPLIANCE')!;
        return agent.execute({ ...context, metadata: { phase: 'CHECK', proposals: allProposals } });
      });

      // Filter out blocked proposals
      const compliantProposals = this.filterCompliantProposals(allProposals, complianceResult?.data?.checks || []);

      // Phase 5: APPROVE - Skeptic challenges
      const skepticResult = await this.runPhase<any>('APPROVE', 'SKEPTIC', async () => {
        const agent = this.agents.get('SKEPTIC')!;
        return agent.execute({ ...context, metadata: { phase: 'APPROVE', recommendations: compliantProposals } });
      });

      // Collect final recommendations
      const finalRecommendations = [
        ...(skepticResult?.data?.approvedRecommendations || []),
        ...(skepticResult?.data?.requiresHumanReview || []),
      ];

      // Add to approval queue
      await this.queueForApproval(finalRecommendations);

      // Phase 6: EXECUTE - Executor runs approved actions
      const executorResult = await this.runPhase<any>('EXECUTE', 'EXECUTOR', async () => {
        const agent = this.agents.get('EXECUTOR')!;
        return agent.execute({ ...context, metadata: { phase: 'EXECUTE' } });
      });

      // Phase 7: MEASURE - (Handled by next day's Analyst)

      // Phase 8: LEARN - Update hypothesis log
      await this.runPhase('LEARN', 'LEARN', async () => {
        await this.updateHypothesisLog();
        return { success: true, recommendations: [], decisions: [] };
      });

      // Generate daily brief
      const pendingApprovals = await this.getPendingApprovalsForBrief();
      const dailyBrief = this.generateDailyBrief(
        analystResult?.data,
        strategistResult?.data,
        creativeResult?.data,
        budgetResult?.data,
        complianceResult?.data,
        skepticResult?.data,
        executorResult?.data,
        pendingApprovals
      );

      await this.recordAgentRun('COMPLETED', { trigger: context.trigger }, {
        phasesCompleted: this.runSummary.length,
        recommendations: finalRecommendations.length,
      });

      return {
        success: true,
        data: {
          dailyBrief,
          runSummary: this.runSummary,
          allRecommendations: finalRecommendations,
          approvedActions: executorResult?.data?.summary?.succeeded || 0,
          executedActions: executorResult?.data?.summary?.succeeded || 0,
        },
        recommendations: this.recommendations,
        decisions: this.decisions,
      };
    } catch (error) {
      await this.recordAgentRun('FAILED', { trigger: context.trigger }, {}, (error as Error).message);
      return { success: false, error: (error as Error).message, recommendations: [], decisions: this.decisions };
    }
  }

  private async runPhase<T = any>(
    phase: DailyRunSummary['phase'],
    agentName: string,
    operation: () => Promise<AgentResult<T>>
  ): Promise<AgentResult<T> | null> {
    const startTime = Date.now();
    try {
      logger.info({ phase, agent: agentName }, `Starting phase: ${phase} - ${agentName}`);
      const result = await operation();
      if (!result.success) throw new Error(result.error || agentName + " failed");
      const durationMs = Date.now() - startTime;

      this.runSummary.push({
        date: new Date().toISOString().slice(0,10),
        phase,
        agent: agentName,
        status: result.success ? 'COMPLETED' : 'FAILED',
        durationMs,
        outputSummary: result.data ? { success: true, ...this.summarizeOutput(result.data) } : { success: false },
        error: result.error,
      });

      if (!result.success) {
        logger.error({ phase, agent: agentName, error: result.error }, `Phase failed: ${phase} - ${agentName}`);
      } else {
        logger.info({ phase, agent: agentName, durationMs }, `Phase completed: ${phase} - ${agentName}`);
      }

      return result;
    } catch (error) {
      const durationMs = Date.now() - startTime;
      this.runSummary.push({
        date: new Date().toISOString().slice(0,10),
        phase,
        agent: agentName,
        status: 'FAILED',
        durationMs,
        outputSummary: {},
        error: (error as Error).message,
      });
      logger.error({ phase, agent: agentName, error: (error as Error).message }, `Phase error: ${phase} - ${agentName}`);
      throw error;
    }
  }

  private summarizeOutput(data: any): Record<string, unknown> {
    if (!data) return {};
    const summary: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(data)) {
      if (Array.isArray(value)) {
        summary[key] = value.length;
      } else if (typeof value === 'object' && value !== null) {
        summary[key] = 'object';
      } else {
        summary[key] = value;
      }
    }
    return summary;
  }

  private async syncFromMeta(): Promise<void> {
    const config = getConfig();
    const mode = getOperationMode();

    if (mode === 'MOCK') {
      logger.info('Mock mode - skipping Meta sync');
      return;
    }

    // Sync campaigns, ad sets, ads
    const sync = await import('../meta/api.js').then(m => m.syncAccountToLocal());
    if (sync.errors.length) throw new Error(sync.errors.join('; '));

    // Sync last 7 days metrics
    const { syncMetrics } = await import('../meta/api.js');
    for (const level of ['campaign', 'adset', 'ad'] as const) {
      await syncMetrics({ datePreset: 'last_7d', level });
    }
  }

  private filterCompliantProposals(proposals: AgentRecommendation[], complianceChecks: any[]): AgentRecommendation[] {
    const violationMap = new Map<string, any[]>();

    for (const check of complianceChecks) {
      if (!check.passed) {
        violationMap.set(check.entityId, check.violations);
      }
    }

    return proposals.filter(p => {
      const violations = violationMap.get(p.entityId || '');
      return !violations || violations.length === 0;
    });
  }

  private async queueForApproval(recommendations: AgentRecommendation[]): Promise<void> {
    const { requestApproval } = await import('../safety/approval.js');

    for (const rec of recommendations) {
      // Skip NO_ACTION
      if (rec.actionType === 'NO_ACTION') continue;

      // Skip if already in queue (idempotency handled in requestApproval)
      await requestApproval({
        actionType: rec.actionType,
        entityType: rec.entityType,
        entityId: rec.entityId,
        payload: rec.payload,
        riskLevel: rec.riskLevel,
        reason: rec.reason,
        dataSummary: rec.dataSummary,
        confidence: rec.confidence,
        recommendingAgent: 'ORCHESTRATOR',
      });
    }
  }

  private async updateHypothesisLog(): Promise<void> {
    // This would check running hypotheses and conclude them if they have enough data
    const db = await getDatabase();
    const running = await db.all('SELECT * FROM hypothesis_log WHERE status = "RUNNING"') as any[];

    for (const hyp of running) {
      // Check if hypothesis has enough data to conclude
      // This is a simplified version - real implementation would do statistical testing
      if (hyp.spend_a_paise && hyp.spend_b_paise) {
        const totalSpend = hyp.spend_a_paise + hyp.spend_b_paise;
        const minSpend = getConfig().safety.minSpendPaise * 2; // Both variants

        if (totalSpend >= minSpend && hyp.conversions_a !== null && hyp.conversions_b !== null) {
          // Simple conclusion logic
          const cpaA = hyp.conversions_a > 0 ? hyp.spend_a_paise / hyp.conversions_a : Infinity;
          const cpaB = hyp.conversions_b > 0 ? hyp.spend_b_paise / hyp.conversions_b : Infinity;

          let result: 'A_WON' | 'B_WON' | 'INCONCLUSIVE' = 'INCONCLUSIVE';
          let confidence = 0.5;

          if (cpaA < cpaB * 0.8) { result = 'A_WON'; confidence = 0.8; }
          else if (cpaB < cpaA * 0.8) { result = 'B_WON'; confidence = 0.8; }

          if (result !== 'INCONCLUSIVE') {
            await db.run('UPDATE hypothesis_log SET result = ?, confidence = ?, status = "CONCLUDED", concluded_at = ?, lesson = ? WHERE id = ?', result, confidence, Date.now(), `Variant ${result === 'A_WON' ? 'A' : 'B'} won with lower CPA`, hyp.id);

            this.logDecision({
              action: 'CONCLUDE_HYPOTHESIS',
              inputSummary: { hypothesisId: hyp.id, hypothesis: hyp.hypothesis },
              outputSummary: { result, confidence },
              reasoning: `Hypothesis concluded: ${result} with ${(confidence * 100).toFixed(0)}% confidence`,
              confidence,
              riskLevel: 'LOW',
            });
          }
        }
      }
    }
  }

  private async getPendingApprovalsForBrief(): Promise<any[]> {
    const db = await getDatabase();
    return await db.all('SELECT * FROM approval_queue WHERE status = "PENDING" ORDER BY risk_level DESC, created_at ASC') as any[];
  }

  private generateDailyBrief(
    analyst: any,
    strategist: any,
    creative: any,
    budget: any,
    compliance: any,
    skeptic: any,
    executor: any,
    pendingApprovals: any[]
  ): string {
    const lines: string[] = [];
    const date = new Date().toLocaleDateString('en-IN', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });

    lines.push(`╔══════════════════════════════════════════════════════════════════╗`);
    lines.push(`║           DAILY META ADS BRIEF - ${date.padEnd(30)}║`);
    lines.push(`╚═══════════════════════════════════════════════════════════════════╝`);
    lines.push('');

    // Account Summary
    if (analyst?.accountSummary) {
      const a = analyst.accountSummary;
      lines.push(`📊 ACCOUNT PERFORMANCE (Last 7 Days)`);
      lines.push(`   Spend: ${this.formatCurrency(a.totalSpend7d)} | Revenue: ${this.formatCurrency(a.totalRevenue7d)} | Purchases: ${a.totalPurchases7d}`);
      lines.push(`   CPA: ${a.avgCpa7d ? this.formatCurrency(a.avgCpa7d) : 'N/A'} | ROAS: ${a.avgRoas7d ? a.avgRoas7d.toFixed(2) + 'x' : 'N/A'}`);
      lines.push(`   Active: ${a.activeCampaigns} campaigns, ${a.activeAdSets} ad sets, ${a.activeAds} ads`);
      lines.push('');
    }

    // Fatigue Alerts
    if (analyst?.fatigueAlerts?.length > 0) {
      lines.push(`⚠️  CREATIVE FATIGUE ALERTS (${analyst.fatigueAlerts.length})`);
      for (const f of analyst.fatigueAlerts.slice(0, 3)) {
        lines.push(`   • ${f.adName}: Frequency ${f.frequency.toFixed(1)}, CTR drop ${f.ctrDropPct.toFixed(0)}% (${f.severity})`);
      }
      lines.push('');
    }

    // Anomalies
    if (analyst?.anomalyAlerts?.length > 0) {
      lines.push(`🚨 ANOMALIES DETECTED (${analyst.anomalyAlerts.length})`);
      for (const a of analyst.anomalyAlerts.slice(0, 3)) {
        lines.push(`   • ${a.entityName} (${a.entityType}): ${a.metric} ${a.changePct > 0 ? '+' : ''}${a.changePct.toFixed(0)}% (${a.severity})`);
      }
      lines.push('');
    }

    // Budget Pacing
    if (budget?.pacingStatus?.length > 0) {
      const under = budget.pacingStatus.filter((p: any) => p.status === 'UNDER_PACING').length;
      const over = budget.pacingStatus.filter((p: any) => p.status === 'OVER_PACING').length;
      lines.push(`💰 BUDGET PACING`);
      lines.push(`   On track: ${budget.pacingStatus.length - under - over} | Under-pacing: ${under} | Over-pacing: ${over}`);
      lines.push(`   Projected monthly: ${this.formatCurrency(budget.totalProjectedMonthlySpend)}`);
      lines.push('');
    }

    // Compliance
    if (compliance) {
      lines.push(`🛡️  COMPLIANCE CHECK`);
      lines.push(`   ${compliance.overallPassed ? '✅ All clear' : `❌ ${compliance.criticalViolations} violations, ${compliance.totalWarnings} warnings`}`);
      lines.push('');
    }

    // Skeptic Summary
    if (skeptic?.summary) {
      lines.push(`🤔 SKEPTIC REVIEW`);
      lines.push(`   Approved: ${skeptic.summary.approved} | Needs review: ${skeptic.summary.needsReview} | Blocked: ${skeptic.summary.blocked}`);
      lines.push('');
    }

    // Executions
    if (executor) {
      lines.push(`⚡ EXECUTIONS`);
      lines.push(`   Succeeded: ${executor.summary?.succeeded || 0} | Failed: ${executor.summary?.failed || 0} | Skipped: ${executor.summary?.skipped || 0}`);
      lines.push('');
    }

    // Pending Approvals
    if (pendingApprovals.length > 0) {
      lines.push(`⏳ PENDING APPROVALS (${pendingApprovals.length})`);
      lines.push(formatDailyBrief(pendingApprovals.map(p => ({
        ...p,
        payload: JSON.parse(p.payload),
        dataSummary: JSON.parse(p.data_summary),
        createdAt: p.created_at,
        riskLevel: p.risk_level,
        confidence: p.confidence,
        recommendingAgent: p.recommending_agent,
        reason: p.reason,
        skepticNotes: p.skeptic_notes,
      }))));
    } else {
      lines.push(`✅ No approvals needed today`);
    }

    lines.push('');
    lines.push(`Mode: ${getOperationMode()} | Kill Switch: ${isKillSwitchActive() ? '🔴 ACTIVE' : '🟢 INACTIVE'}`);
    lines.push(`Generated at ${new Date().toLocaleTimeString('en-IN')}`);

    return lines.join('\n');
  }

  private formatCurrency(paise: number): string {
    return `₹${(paise / 100).toLocaleString('en-IN')}`;
  }
}