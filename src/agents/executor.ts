// ============================================
// EXECUTOR AGENT
// ONLY agent allowed to change the ad account
// Creates PAUSED, requires approval for activation
// Idempotent, with rollback capability
// ============================================

import { BaseAgent, AgentContext, AgentResult, AgentRecommendation } from './base.js';
import { getDatabase } from '../db/index.js';
import { getPreparedStatements } from '../db/migrate.js';
import { getConfig } from '../config/index.js';
import { logger } from '../utils/logging.js';
import { generateIdempotencyKey, checkIdempotency, recordIdempotency } from '../safety/guards.js';
import { markApprovalExecuted, getApprovalById } from '../safety/approval.js';
import { isMockMode, canWrite, runSafetyChecks, assertKillSwitchInactive } from '../safety/guards.js';
import {
  fetchCampaignById, fetchAdSetById, fetchAccountInfo, getAdAccount,
  createCampaign as apiCreateCampaign,
  updateCampaign as apiUpdateCampaign,
  createAdSet as apiCreateAdSet,
  updateAdSet as apiUpdateAdSet,
  createAd as apiCreateAd,
  updateAd as apiUpdateAd,
  createCreative as apiCreateCreative,
  pauseEntity,
  activateEntity,
} from '../meta/api.js';
import { CONSTANTS } from '../config/constants.js';

export interface ExecutionResult {
  approvalId: number;
  actionType: string;
  entityType: string;
  entityId: string;
  success: boolean;
  metaEntityId?: string;
  error?: string;
  rollbackData?: Record<string, unknown>;
}

export interface ExecutorOutput {
  executions: ExecutionResult[];
  summary: {
    total: number;
    succeeded: number;
    failed: number;
    skipped: number;
  };
}

export class ExecutorAgent extends BaseAgent {
  constructor() {
    super('EXECUTOR');
  }

  async execute(context: AgentContext): Promise<AgentResult<ExecutorOutput>> {
    this.context = context;
    this.recommendations = [];
    this.decisions = [];

    await this.recordAgentRun('STARTED', { trigger: context.trigger }, {});

    try {
      // Get approved actions from approval queue
      const approvals = isMockMode() || canWrite() ? await this.getApprovedActions() : [];
      const output = await this.executeApprovedActions(approvals);
      await this.recordAgentRun('COMPLETED', { trigger: context.trigger }, output.summary);
      return { success: true, data: output, recommendations: this.recommendations, decisions: this.decisions };
    } catch (error) {
      await this.recordAgentRun('FAILED', { trigger: context.trigger }, {}, (error as Error).message);
      return { success: false, error: (error as Error).message, recommendations: [], decisions: this.decisions };
    }
  }

  private async getApprovedActions(): Promise<any[]> {
    const db = await getDatabase();
    return await db.all('SELECT * FROM approval_queue WHERE status = "APPROVED" ORDER BY created_at ASC') as any[];
  }

  private async executeApprovedActions(approvals: any[]): Promise<ExecutorOutput> {
    const results: ExecutionResult[] = [];
    let succeeded = 0, failed = 0, skipped = 0;

    for (const approval of approvals) {
      const payload = JSON.parse(approval.payload);
      const rollbackPayload = approval.rollback_payload ? JSON.parse(approval.rollback_payload) : null;

      // Check idempotency
      const idempotencyKey = approval.idempotency_key;
      const existing = await checkIdempotency(idempotencyKey);
      if (existing.exists) {
        logger.info({ approvalId: approval.id, idempotencyKey }, 'Skipping - already executed');
        results.push({
          approvalId: approval.id,
          actionType: approval.action_type,
          entityType: approval.entity_type || 'unknown',
          entityId: approval.entity_id || 'unknown',
          success: true,
          error: 'Skipped - idempotent duplicate',
        });
        skipped++;
        continue;
      }

      // Verify kill switch
      try {
        assertKillSwitchInactive();
      } catch (e) {
        results.push({
          approvalId: approval.id,
          actionType: approval.action_type,
          entityType: approval.entity_type || 'unknown',
          entityId: approval.entity_id || 'unknown',
          success: false,
          error: 'Kill switch active',
        });
        await markApprovalExecuted(approval.id, rollbackPayload || undefined, 'Kill switch active');
        failed++;
        continue;
      }

      const db = await getDatabase();
      const claim = await db.run("UPDATE approval_queue SET status='EXECUTING' WHERE id=? AND status='APPROVED'", approval.id);
      if (claim.changes !== 1) { skipped++; continue; }
      // Execute based on action type
      let result: ExecutionResult;
      try {
        result = await this.executeAction(approval, payload);
        succeeded++;
      } catch (error) {
        result = {
          approvalId: approval.id,
          actionType: approval.action_type,
          entityType: approval.entity_type || 'unknown',
          entityId: approval.entity_id || 'unknown',
          success: false,
          error: (error as Error).message,
        };
        failed++;
      }

      // Record execution
      await markApprovalExecuted(
        approval.id,
        result.rollbackData || rollbackPayload || undefined,
        result.error
      );

      // Record idempotency
      await recordIdempotency(idempotencyKey, approval.action_type, result, result.success ? 'SUCCESS' : 'FAILED');

      results.push(result);

      // Log decision
      this.logDecision({
        action: `EXECUTE_${approval.action_type}`,
        inputSummary: { approvalId: approval.id, actionType: approval.action_type },
        outputSummary: { success: result.success, metaEntityId: result.metaEntityId, error: result.error },
        reasoning: `Executed approved action ${approval.action_type}`,
        confidence: result.success ? 1 : 0,
        riskLevel: approval.risk_level,
      });
    }

    return {
      executions: results,
      summary: { total: approvals.length, succeeded, failed, skipped },
    };
  }

  private async executeAction(approval: any, payload: any): Promise<ExecutionResult> {
    const config = getConfig();
    const isMock = isMockMode();

    const budget = payload.new_budget_paise ?? payload.daily_budget_paise;
    const activates = approval.action_type.startsWith('ACTIVATE_') || payload.status === 'ACTIVE';
    if (!isMock && (activates || budget !== undefined)) {
      if (!approval.approved_by || approval.approved_by === 'AUTO_APPROVE') throw new Error('Human budget or activation approval required');
      if (budget !== undefined && (!Number.isSafeInteger(budget) || budget <= 0)) throw new Error('Expected positive integer paise');
      const account = await fetchAccountInfo();
      if (account.id !== config.meta.adAccountId || account.currency !== 'INR') throw new Error('Account identity or currency mismatch');
      const adSet = !!payload.ad_set_id;
      const id = payload.ad_set_id || payload.campaign_id;
      const target = id ? await (adSet ? fetchAdSetById(id) : fetchCampaignById(id)) : null;
      if (id && (!target || 'account_id' in target && 'act_' + target.account_id !== account.id)) throw new Error('Approval target mismatch');
      const current = Number(target?.daily_budget || 0);
      if (payload.new_budget_paise !== undefined && current !== payload.previous_budget_paise) throw new Error('Budget changed or approval lacks previous budget');
      const checks = await runSafetyChecks({ entityType: adSet ? 'ad_set' : 'campaign', entityId: id,
        additionalSpendPaise: activates ? budget ?? current : Math.max(0, (budget ?? current) - current),
        currentBudgetPaise: current || undefined, proposedBudgetPaise: budget });
      const expectedSpend = activates ? budget ?? current : Math.max(0, (budget ?? current) - current);
      for (const [period, cap] of [['today', config.safety.dailySpendCapPaise], ['this_month', config.safety.monthlySpendCapPaise]] as const) {
        const totals = await getAdAccount().getInsights(['spend'], { level: 'account', date_preset: period });
        const observed = totals.length === 1 ? Number(totals[0].spend) : NaN;
        if (!Number.isFinite(observed) || observed < 0 || Math.round(observed * 100) + expectedSpend > cap) {
          throw new Error('Insufficient verified spend headroom for ' + period);
        }
      }
      if (!checks.passed) throw new Error(checks.blockReasons.join('; '));
    }

    switch (approval.action_type) {
      case 'CREATE_CAMPAIGN': {
        if (isMock) {
          const mockId = `mock_campaign_${Date.now()}`;
          return { approvalId: approval.id, actionType: approval.action_type, entityType: 'campaign', entityId: mockId, success: true, metaEntityId: mockId, rollbackData: { action: 'DELETE_CAMPAIGN', campaign_id: mockId } };
        }
        const campaign = await apiCreateCampaign({
          name: payload.name,
          objective: payload.objective || config.campaign.objective,
          status: 'PAUSED', // ALWAYS create paused
          daily_budget: payload.daily_budget_paise,
          target_cpa: payload.target_cpa_paise,
          optimization_goal: payload.optimization_goal || config.campaign.optimizationGoal,
        });
        return {
          approvalId: approval.id,
          actionType: approval.action_type,
          entityType: 'campaign',
          entityId: campaign.id,
          success: true,
          metaEntityId: campaign.id,
          rollbackData: { action: 'DELETE_CAMPAIGN', campaign_id: campaign.id },
        };
      }

      case 'UPDATE_CAMPAIGN': {
        if (isMock) {
          return { approvalId: approval.id, actionType: approval.action_type, entityType: 'campaign', entityId: payload.campaign_id, success: true, metaEntityId: payload.campaign_id, rollbackData: { action: 'UPDATE_CAMPAIGN', campaign_id: payload.campaign_id, previous: payload.previous_state } };
        }
        const campaign = await apiUpdateCampaign(payload.campaign_id, {
          status: payload.status,
          daily_budget: payload.new_budget_paise,
          target_cpa: payload.new_target_cpa_paise,
        });
        return {
          approvalId: approval.id,
          actionType: approval.action_type,
          entityType: 'campaign',
          entityId: campaign.id,
          success: true,
          metaEntityId: campaign.id,
          rollbackData: { action: 'UPDATE_CAMPAIGN', campaign_id: payload.campaign_id, previous: payload.previous_state },
        };
      }

      case 'PAUSE_AD': {
        if (!payload.ad_id) throw new Error('Missing ad ID');
        if (!isMock) await pauseEntity('ad', payload.ad_id);
        return { approvalId: approval.id, actionType: approval.action_type, entityType: 'ad', entityId: payload.ad_id, success: true };
      }
      case 'PAUSE_CAMPAIGN': {
        if (isMock) {
          return { approvalId: approval.id, actionType: approval.action_type, entityType: 'campaign', entityId: payload.campaign_id, success: true, rollbackData: { action: 'ACTIVATE_CAMPAIGN', campaign_id: payload.campaign_id } };
        }
        await pauseEntity('campaign', payload.campaign_id);
        return {
          approvalId: approval.id,
          actionType: approval.action_type,
          entityType: 'campaign',
          entityId: payload.campaign_id,
          success: true,
          rollbackData: { action: 'ACTIVATE_CAMPAIGN', campaign_id: payload.campaign_id },
        };
      }

      case 'ACTIVATE_CAMPAIGN': {
        if (isMock) {
          return { approvalId: approval.id, actionType: approval.action_type, entityType: 'campaign', entityId: payload.campaign_id, success: true, rollbackData: { action: 'PAUSE_CAMPAIGN', campaign_id: payload.campaign_id } };
        }
        await activateEntity('campaign', payload.campaign_id);
        return {
          approvalId: approval.id,
          actionType: approval.action_type,
          entityType: 'campaign',
          entityId: payload.campaign_id,
          success: true,
          rollbackData: { action: 'PAUSE_CAMPAIGN', campaign_id: payload.campaign_id },
        };
      }

      case 'CREATE_AD_SET': {
        if (isMock) {
          const mockId = `mock_adset_${Date.now()}`;
          return { approvalId: approval.id, actionType: approval.action_type, entityType: 'ad_set', entityId: mockId, success: true, metaEntityId: mockId, rollbackData: { action: 'DELETE_AD_SET', ad_set_id: mockId } };
        }
        const adSet = await apiCreateAdSet({
          campaign_id: payload.campaign_id,
          name: payload.name,
          targeting: payload.targeting,
          daily_budget: payload.daily_budget_paise,
          optimization_goal: payload.optimization_goal || config.campaign.optimizationGoal,
          status: 'PAUSED', // ALWAYS create paused
        });
        return {
          approvalId: approval.id,
          actionType: approval.action_type,
          entityType: 'ad_set',
          entityId: adSet.id,
          success: true,
          metaEntityId: adSet.id,
          rollbackData: { action: 'DELETE_AD_SET', ad_set_id: adSet.id },
        };
      }

      case 'UPDATE_AD_SET': {
        if (isMock) {
          return { approvalId: approval.id, actionType: approval.action_type, entityType: 'ad_set', entityId: payload.ad_set_id, success: true, rollbackData: { action: 'UPDATE_AD_SET', ad_set_id: payload.ad_set_id, previous: payload.previous_state } };
        }
        await apiUpdateAdSet(payload.ad_set_id, {
          status: payload.status,
          daily_budget: payload.new_budget_paise,
        });
        return {
          approvalId: approval.id,
          actionType: approval.action_type,
          entityType: 'ad_set',
          entityId: payload.ad_set_id,
          success: true,
          rollbackData: { action: 'UPDATE_AD_SET', ad_set_id: payload.ad_set_id, previous: payload.previous_state },
        };
      }

      case 'PAUSE_AD_SET': {
        if (isMock) {
          return { approvalId: approval.id, actionType: approval.action_type, entityType: 'ad_set', entityId: payload.ad_set_id, success: true, rollbackData: { action: 'ACTIVATE_AD_SET', ad_set_id: payload.ad_set_id } };
        }
        await pauseEntity('adset', payload.ad_set_id);
        return {
          approvalId: approval.id,
          actionType: approval.action_type,
          entityType: 'ad_set',
          entityId: payload.ad_set_id,
          success: true,
          rollbackData: { action: 'ACTIVATE_AD_SET', ad_set_id: payload.ad_set_id },
        };
      }

      case 'CREATE_AD': {
        if (isMock) {
          const mockId = `mock_ad_${Date.now()}`;
          return { approvalId: approval.id, actionType: approval.action_type, entityType: 'ad', entityId: mockId, success: true, metaEntityId: mockId, rollbackData: { action: 'DELETE_AD', ad_id: mockId } };
        }
        const ad = await apiCreateAd({
          adset_id: payload.adset_id,
          name: payload.name,
          creative_id: payload.creative_id,
          status: 'PAUSED', // ALWAYS create paused
        });
        return {
          approvalId: approval.id,
          actionType: approval.action_type,
          entityType: 'ad',
          entityId: ad.id,
          success: true,
          metaEntityId: ad.id,
          rollbackData: { action: 'DELETE_AD', ad_id: ad.id },
        };
      }

      case 'CREATE_CREATIVE': {
        if (isMock) {
          const mockId = `mock_creative_${Date.now()}`;
          return { approvalId: approval.id, actionType: approval.action_type, entityType: 'creative', entityId: mockId, success: true, metaEntityId: mockId, rollbackData: { action: 'DELETE_CREATIVE', creative_id: mockId } };
        }
        const creative = await apiCreateCreative({
          name: payload.name,
          title: payload.title,
          body: payload.body,
          call_to_action_type: payload.call_to_action_type,
          image_hash: payload.image_hash,
        });
        return {
          approvalId: approval.id,
          actionType: approval.action_type,
          entityType: 'creative',
          entityId: creative.id,
          success: true,
          metaEntityId: creative.id,
          rollbackData: { action: 'DELETE_CREATIVE', creative_id: creative.id },
        };
      }

      case 'UPDATE_BUDGET': {
        const { campaign_id, ad_set_id, new_budget_paise } = payload;
        if (isMock) {
          const entityId = campaign_id || ad_set_id;
          return { approvalId: approval.id, actionType: approval.action_type, entityType: campaign_id ? 'campaign' : 'ad_set', entityId, success: true, rollbackData: { action: 'UPDATE_BUDGET', ...payload, previous_budget: payload.previous_budget_paise } };
        }
        if (campaign_id) {
          await apiUpdateCampaign(campaign_id, { daily_budget: new_budget_paise });
        } else if (ad_set_id) {
          await apiUpdateAdSet(ad_set_id, { daily_budget: new_budget_paise });
        }
        return {
          approvalId: approval.id,
          actionType: approval.action_type,
          entityType: campaign_id ? 'campaign' : 'ad_set',
          entityId: campaign_id || ad_set_id,
          success: true,
          rollbackData: { action: 'UPDATE_BUDGET', ...payload, previous_budget: payload.previous_budget_paise },
        };
      }

      case 'UPDATE_BID': {
        // Similar to budget update
        if (isMock) {
          return { approvalId: approval.id, actionType: approval.action_type, entityType: 'ad_set', entityId: payload.ad_set_id, success: true };
        }
        throw new Error('Bid changes require manual review in Ads Manager');
      }

      default:
        throw new Error(`Unknown action type: ${approval.action_type}`);
    }
  }

  // Rollback capability
  async rollback(approvalId: number): Promise<ExecutionResult> {
    const approval = await getApprovalById(approvalId);
    if (!approval) throw new Error(`Approval ${approvalId} not found`);

    if (approval.status !== 'EXECUTED') {
      throw new Error(`Cannot rollback approval with status: ${approval.status}`);
    }

    const rollbackPayload = approval.rollbackPayload;
    if (!rollbackPayload) throw new Error('No rollback data available');

    // Execute rollback based on rollback action
    const rollbackResult = await this.executeRollbackAction(rollbackPayload);

    // Update approval status
    if (!rollbackResult.success) throw new Error(rollbackResult.error);
    // Actually we need a new status for rolled back
    const db = await getDatabase();
    await db.run('UPDATE approval_queue SET status = "ROLLED_BACK" WHERE id = ?', approvalId);

    return {
      approvalId,
      actionType: `ROLLBACK_${approval.actionType}`,
      entityType: approval.entityType || 'unknown',
      entityId: approval.entityId || 'unknown',
      success: rollbackResult.success,
      error: rollbackResult.error,
    };
  }

  private async executeRollbackAction(rollback: any): Promise<{ success: boolean; error?: string }> {
    const isMock = isMockMode();

    try {
      switch (rollback.action) {
        case 'DELETE_CAMPAIGN':
          if (!isMock) {
            // Would need delete API - for now just pause
            await pauseEntity('campaign', rollback.campaign_id);
          }
          break;
        case 'DELETE_AD_SET':
          if (!isMock) await pauseEntity('adset', rollback.ad_set_id);
          break;
        case 'DELETE_AD':
          if (!isMock) await pauseEntity('ad', rollback.ad_id);
          break;
        case 'UPDATE_CAMPAIGN':
          if (!isMock && rollback.previous) {
            await apiUpdateCampaign(rollback.campaign_id, rollback.previous);
          }
          break;
        case 'UPDATE_BUDGET':
          if (!isMock) {
            if (rollback.campaign_id) await apiUpdateCampaign(rollback.campaign_id, { daily_budget: rollback.previous_budget });
            if (rollback.ad_set_id) await apiUpdateAdSet(rollback.ad_set_id, { daily_budget: rollback.previous_budget });
          }
          break;
        case 'ACTIVATE_CAMPAIGN':
        case 'ACTIVATE_AD_SET':
        case 'ACTIVATE_AD':
          throw new Error('Reactivation requires a fresh approval');
        case 'PAUSE_CAMPAIGN':
        case 'PAUSE_AD_SET':
        case 'PAUSE_AD':
          if (!isMock) {
            if (rollback.campaign_id) await pauseEntity('campaign', rollback.campaign_id);
            else if (rollback.ad_set_id) await pauseEntity('adset', rollback.ad_set_id);
            else if (rollback.ad_id) await pauseEntity('ad', rollback.ad_id);
            else throw new Error('Missing rollback target');
          }
          break;
        default: throw new Error('Unsupported rollback ' + rollback.action);
      }
      return { success: true };
    } catch (error) {
      return { success: false, error: (error as Error).message };
    }
  }
}