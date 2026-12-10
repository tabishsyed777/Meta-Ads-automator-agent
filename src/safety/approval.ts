// ============================================
// APPROVAL QUEUE SYSTEM
// Human-in-the-loop for HIGH/CRITICAL risk actions
// ============================================

import { getDatabase } from '../db/index.js';
import { getPreparedStatements } from '../db/migrate.js';
import { generateIdempotencyKey } from './guards.js';
import { logger } from '../utils/logging.js';
import { CONSTANTS } from '../config/constants.js';

export type RiskLevel = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
export type ApprovalStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'FAILED' | 'EXECUTING' | 'EXECUTED' | 'ROLLED_BACK';

export interface ApprovalRequest {
  actionType: string;
  entityType?: 'campaign' | 'ad_set' | 'ad';
  entityId?: string;
  payload: Record<string, unknown>;
  riskLevel: RiskLevel;
  reason: string;
  dataSummary: Record<string, unknown>;
  confidence: number;
  recommendingAgent: string;
  skepticNotes?: string;
}

export interface ApprovalQueueItem {
  id: number;
  actionType: string;
  entityType?: string;
  entityId?: string;
  payload: Record<string, unknown>;
  riskLevel: RiskLevel;
  reason: string;
  dataSummary: Record<string, unknown>;
  confidence: number;
  recommendingAgent: string;
  skepticNotes: string | null;
  status: ApprovalStatus;
  requestedBy: string;
  approvedBy: string | null;
  createdAt: number;
  decidedAt: number | null;
  executedAt: number | null;
  rollbackPayload: Record<string, unknown> | null;
  executionError: string | null;
  idempotencyKey: string;
}

export interface ApprovalDecision {
  approvalId: number;
  decision: 'APPROVE' | 'REJECT';
  decidedBy: string;
  notes?: string;
}

// ============================================
// RISK LEVEL CALCULATION
// ============================================

export async function calculateRiskLevel(params: {
  actionType: string;
  budgetChangePct?: number;
  spendImpactPaise?: number;
  isNewEntity: boolean;
  affectsLiveCampaign: boolean;
  policySensitive: boolean;
}): Promise<RiskLevel> {
  let score = 0;

  // Base score by action type
  const highRiskActions = [
    'CREATE_CAMPAIGN', 'ACTIVATE_ENTITY', 'UPDATE_BUDGET',
    'DELETE_CAMPAIGN', 'DELETE_AD_SET', 'DELETE_AD',
  ];
  const criticalRiskActions = ['DELETE_CAMPAIGN', 'DELETE_AD_SET', 'DELETE_AD'];

  if (criticalRiskActions.includes(params.actionType)) score += 50;
  else if (highRiskActions.includes(params.actionType)) score += 30;
  else score += 10;

  // Budget change impact
  if (params.budgetChangePct !== undefined) {
    if (params.budgetChangePct > 50) score += 30;
    else if (params.budgetChangePct > 20) score += 20;
    else if (params.budgetChangePct > 10) score += 10;
  }

  // Spend impact
  if (params.spendImpactPaise !== undefined) {
    const config = await import('../config/index.js').then(m => m.getConfig());
    const dailyBudget = config.campaign.dailyBudgetPaise;
    const pctOfDaily = (params.spendImpactPaise / dailyBudget) * 100;
    if (pctOfDaily > 50) score += 20;
    else if (pctOfDaily > 20) score += 10;
  }

  // New entity creation
  if (params.isNewEntity) score += 10;

  // Affects live campaign
  if (params.affectsLiveCampaign) score += 15;

  // Policy sensitive
  if (params.policySensitive) score += 25;

  // Map score to risk level
  if (score >= 70) return 'CRITICAL';
  if (score >= 50) return 'HIGH';
  if (score >= 30) return 'MEDIUM';
  return 'LOW';
}

// ============================================
// APPROVAL QUEUE OPERATIONS
// ============================================

export async function requestApproval(request: ApprovalRequest): Promise<number> {
  const db = await getDatabase();
  const statements = await getPreparedStatements(db);

  const idempotencyKey = generateIdempotencyKey(request.actionType, request.payload);

  // Check for duplicate
  const existing = await statements.approval.getByIdempotency?.get(idempotencyKey) as any;
  if (existing) {
    logger.info({ idempotencyKey, existingId: existing.id }, 'Duplicate approval request');
    return existing.id;
  }

  const result = await statements.approval.insert?.run(
    request.actionType,
    request.entityType || null,
    request.entityId || null,
    JSON.stringify(request.payload),
    request.riskLevel,
    request.reason,
    JSON.stringify(request.dataSummary),
    request.confidence,
    request.recommendingAgent,
    request.skepticNotes || null,
    'PENDING',
    'AUTOMATED',
    Date.now(),
    idempotencyKey,
  );

  const approvalId = result?.lastID as number;

  logger.info({
    approvalId,
    actionType: request.actionType,
    riskLevel: request.riskLevel,
    agent: request.recommendingAgent,
  }, 'Approval requested');

  // Log decision
  await import('../utils/logging.js').then(m => m.logDecision({
    agent: request.recommendingAgent,
    action: 'REQUEST_APPROVAL',
    inputSummary: { actionType: request.actionType, riskLevel: request.riskLevel },
    outputSummary: { approvalId },
    reasoning: request.reason,
    confidence: request.confidence,
    riskLevel: request.riskLevel,
  }));

  return approvalId;
}

export async function getPendingApprovals(riskLevel?: RiskLevel): Promise<ApprovalQueueItem[]> {
  const db = await getDatabase();
  const statements = await getPreparedStatements(db);

  let items = await statements.approval.getPending?.all() as any[] || [];

  if (riskLevel) {
    items = items.filter(i => i.risk_level === riskLevel);
  }

  return items.map(item => ({
    ...item, actionType: item.action_type, entityType: item.entity_type, entityId: item.entity_id,
    payload: JSON.parse(item.payload),
    dataSummary: JSON.parse(item.data_summary),
    rollbackPayload: item.rollback_payload ? JSON.parse(item.rollback_payload) : null,
    createdAt: item.created_at,
    decidedAt: item.decided_at,
    executedAt: item.executed_at,
  }));
}

export async function getApprovalById(approvalId: number): Promise<ApprovalQueueItem | null> {
  const db = await getDatabase();
  const item = await db.get('SELECT * FROM approval_queue WHERE id = ?', approvalId) as any;

  if (!item) return null;

  return {
    ...item, actionType: item.action_type, entityType: item.entity_type, entityId: item.entity_id,
    payload: JSON.parse(item.payload),
    dataSummary: JSON.parse(item.data_summary),
    rollbackPayload: item.rollback_payload ? JSON.parse(item.rollback_payload) : null,
    createdAt: item.created_at,
    decidedAt: item.decided_at,
    executedAt: item.executed_at,
  };
}

export async function decideApproval(decision: ApprovalDecision): Promise<void> {
  const db = await getDatabase();
  const statements = await getPreparedStatements(db);

  const item = await getApprovalById(decision.approvalId);
  if (!item) throw new Error(`Approval ${decision.approvalId} not found`);

  if (item.status !== 'PENDING') {
    throw new Error(`Approval ${decision.approvalId} already ${item.status}`);
  }

  const newStatus = decision.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED';

  const decisionResult = await db.run("UPDATE approval_queue SET status=?, decided_at=?, approved_by=? WHERE id=? AND status='PENDING'", newStatus, Date.now(), decision.decidedBy, decision.approvalId);
  if (decisionResult.changes !== 1) throw new Error('Approval has already changed');

  logger.info({
    approvalId: decision.approvalId,
    decision: decision.decision,
    decidedBy: decision.decidedBy,
  }, 'Approval decided');
}

export async function markApprovalExecuted(
  approvalId: number,
  rollbackPayload: Record<string, unknown> | null = null,
  executionError: string | null = null
): Promise<void> {
  const db = await getDatabase();
  const statements = await getPreparedStatements(db);

  const status = executionError ? 'FAILED' : 'EXECUTED';

  await db.run('UPDATE approval_queue SET status=?, executed_at=?, rollback_payload=?, execution_error=? WHERE id=?', status, Date.now(), rollbackPayload ? JSON.stringify(rollbackPayload) : null, executionError, approvalId);

  logger.info({ approvalId, status, error: executionError }, 'Approval execution recorded');
}

// ============================================
// AUTO-APPROVAL FOR LOW RISK (in AUTONOMOUS mode)
// ============================================

export async function autoApproveLowRisk(): Promise<number> {
  const config = await import('../config/index.js').then(m => m.getConfig());

  if (config.operation.mode !== 'AUTONOMOUS') {
    return 0;
  }

  const pending = await getPendingApprovals('LOW');
  let approved = 0;

  for (const item of pending) {
    // Auto-approve LOW risk with high confidence
    if (item.confidence >= 0.8) {
      await decideApproval({
        approvalId: item.id,
        decision: 'APPROVE',
        decidedBy: 'AUTO_APPROVE',
        notes: 'Auto-approved: LOW risk, high confidence',
      });
      approved++;
    }
  }

  if (approved > 0) {
    logger.info({ approved }, 'Auto-approved LOW risk items');
  }

  return approved;
}

// ============================================
// APPROVAL UI HELPERS (for CLI/console display)
// ============================================

export function formatApprovalForDisplay(item: ApprovalQueueItem): string {
  const lines = [
    `╔═══ APPROVAL #${item.id} ═════════════════════════════════════════════════╗`,
    `║ Action:      ${item.actionType.padEnd(58)}║`,
    `║ Entity:      ${(item.entityType || 'N/A') + (item.entityId ? ` (${item.entityId})` : '').padEnd(58)}║`,
    `║ Risk:        ${item.riskLevel.padEnd(58)}║`,
    `║ Confidence:  ${(item.confidence * 100).toFixed(0) + '%'.padEnd(58)}║`,
    `║ Agent:       ${item.recommendingAgent.padEnd(58)}║`,
    `║ Reason:      ${item.reason.substring(0, 58).padEnd(58)}║`,
    `║ Data:        ${JSON.stringify(item.dataSummary).substring(0, 58).padEnd(58)}║`,
    `║ Created:     ${new Date(item.createdAt).toLocaleString().padEnd(58)}║`,
    `╠══════════════════════════════════════════════════════════════════════════╣`,
  ];

  if (item.skepticNotes) {
    lines.push(`║ SKEPTIC:     ${item.skepticNotes.substring(0, 58).padEnd(58)}║`);
    lines.push(`╠══════════════════════════════════════════════════════════════════════════╣`);
  }

  lines.push(`║ Decision:    [A]pprove  [R]eject  [S]kip  [V]iew details              ║`);
  lines.push(`╚══════════════════════════════════════════════════════════════════════════╝`);

  return lines.join('\n');
}

export function formatDailyBrief(approvals: ApprovalQueueItem[]): string {
  if (approvals.length === 0) {
    return '✅ No approvals needed today.';
  }

  const byRisk: Record<RiskLevel, ApprovalQueueItem[]> = {
    LOW: [],
    MEDIUM: [],
    HIGH: [],
    CRITICAL: [],
  };

  for (const a of approvals) {
    byRisk[a.riskLevel].push(a);
  }

  let brief = `📋 DAILY APPROVAL BRIEF (${new Date().toLocaleDateString()})\n`;
  brief += '='.repeat(60) + '\n\n';

  for (const risk of ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as RiskLevel[]) {
    const items = byRisk[risk];
    if (items.length === 0) continue;

    brief += `🔴 ${risk} (${items.length})\n`;
    for (const item of items) {
      brief += `  • ${item.actionType}: ${item.reason}\n`;
      brief += `    Confidence: ${(item.confidence * 100).toFixed(0)}% | Agent: ${item.recommendingAgent}\n`;
    }
    brief += '\n';
  }

  return brief;
}