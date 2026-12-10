// ============================================
// SAFETY GUARDS - ENFORCED IN CODE, NOT PROMPTS
// These are HARD limits that cannot be bypassed
// ============================================

import { getConfig } from '../config/index.js';
import { getDatabase } from '../db/index.js';
import { getPreparedStatements, upsertSpendCaps } from '../db/migrate.js';
import { logger, logDecision } from '../utils/logging.js';
import { CONSTANTS } from '../config/constants.js';
import { calculateBudgetDelta, clampBudgetChange } from '../utils/currency.js';
import { toAccountDate } from '../utils/dates.js';

// In-memory fallback for idempotency (used in tests)
export const idempotencyMemoryStore = new Map<string, { result: any; status: string; expiresAt: number }>();

/**
 * Clear the in-memory idempotency store (for testing)
 */
export function clearIdempotencyMemoryStore(): void {
  idempotencyMemoryStore.clear();
}

// ============================================
// SPEND CAPS
// ============================================

export interface SpendCapStatus {
  daily: { limit: number; current: number; remaining: number; pctUsed: number };
  monthly: { limit: number; current: number; remaining: number; pctUsed: number };
  canSpend: boolean;
  blockReason?: string;
}

export async function checkSpendCaps(additionalPaise: number = 0): Promise<SpendCapStatus> {
  const config = getConfig();
  const db = await getDatabase();
  const statements = await getPreparedStatements(db);

  const today = toAccountDate(new Date());
  const todayStart = new Date(today).getTime();
  const todayEnd = todayStart + 86400000;

  const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1).getTime();
  const monthEnd = new Date(new Date().getFullYear(), new Date().getMonth() + 1, 1).getTime();

  // Get or create daily cap
  let dailyCap = await statements.spend_caps.getByScope?.get('daily', '') as any;
  if (!dailyCap) {
    dailyCap = {
      limit_paise: config.safety.dailySpendCapPaise,
      current_spend_paise: 0,
    };
    // Create it
    await upsertSpendCaps(db, {
      scope: 'daily',
      entity_id: '',
      limit_paise: config.safety.dailySpendCapPaise,
      current_spend_paise: 0,
      period_start: todayStart,
      period_end: todayEnd,
      is_active: 1,
      alert_threshold_pct: 80,
      hard_stop: 1,
      created_at: Date.now(),
      updated_at: Date.now(),
    });
  }

  // Get or create monthly cap
  let monthlyCap = await statements.spend_caps.getByScope?.get('monthly', '') as any;
  if (!monthlyCap) {
    monthlyCap = {
      limit_paise: config.safety.monthlySpendCapPaise,
      current_spend_paise: 0,
    };
    await upsertSpendCaps(db, {
      scope: 'monthly',
      entity_id: '',
      limit_paise: config.safety.monthlySpendCapPaise,
      current_spend_paise: 0,
      period_start: monthStart,
      period_end: monthEnd,
      is_active: 1,
      alert_threshold_pct: 80,
      hard_stop: 1,
      created_at: Date.now(),
      updated_at: Date.now(),
    });
  }

  const dailyCurrent = dailyCap.current_spend_paise + additionalPaise;
  const monthlyCurrent = monthlyCap.current_spend_paise + additionalPaise;

  const dailyPct = (dailyCurrent / dailyCap.limit_paise) * 100;
  const monthlyPct = (monthlyCurrent / monthlyCap.limit_paise) * 100;

  const canSpend = dailyCurrent <= dailyCap.limit_paise && monthlyCurrent <= monthlyCap.limit_paise;

  let blockReason: string | undefined;
  if (dailyCurrent > dailyCap.limit_paise) {
    blockReason = `Daily spend cap exceeded: ${dailyCurrent} > ${dailyCap.limit_paise}`;
  }
  if (monthlyCurrent > monthlyCap.limit_paise) {
    blockReason = (blockReason ? blockReason + "; " : "") + `Monthly spend cap exceeded: ${monthlyCurrent} > ${monthlyCap.limit_paise}`;
  }

  return {
    daily: {
      limit: dailyCap.limit_paise,
      current: dailyCap.current_spend_paise,
      remaining: Math.max(0, dailyCap.limit_paise - dailyCap.current_spend_paise),
      pctUsed: (dailyCap.current_spend_paise / dailyCap.limit_paise) * 100,
    },
    monthly: {
      limit: monthlyCap.limit_paise,
      current: monthlyCap.current_spend_paise,
      remaining: Math.max(0, monthlyCap.limit_paise - monthlyCap.current_spend_paise),
      pctUsed: (monthlyCap.current_spend_paise / monthlyCap.limit_paise) * 100,
    },
    canSpend,
    blockReason,
  };
}

export async function recordSpend(spendPaise: number): Promise<void> {
  const db = await getDatabase();

  const today = toAccountDate(new Date());
  const todayStart = new Date(today).getTime();
  const todayEnd = todayStart + 86400000;

  const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1).getTime();
  const monthEnd = new Date(new Date().getFullYear(), new Date().getMonth() + 1, 1).getTime();

  const config = getConfig();

  // Update daily
  await upsertSpendCaps(db, {
    scope: 'daily',
    entity_id: '',
    limit_paise: config.safety.dailySpendCapPaise,
    current_spend_paise: spendPaise, // This will be added via trigger
    period_start: todayStart,
    period_end: todayEnd,
    is_active: 1,
    alert_threshold_pct: 80,
    hard_stop: 1,
    created_at: Date.now(),
    updated_at: Date.now(),
  });

  // Update monthly
  await upsertSpendCaps(db, {
    scope: 'monthly',
    entity_id: '',
    limit_paise: config.safety.monthlySpendCapPaise,
    current_spend_paise: spendPaise,
    period_start: monthStart,
    period_end: monthEnd,
    is_active: 1,
    alert_threshold_pct: 80,
    hard_stop: 1,
    created_at: Date.now(),
    updated_at: Date.now(),
  });
}

// ============================================
// MINIMUM DATA GUARDS
// ============================================

export interface MinDataCheckResult {
  passed: boolean;
  reasons: string[];
  metrics: {
    spendPaise: number;
    conversions: number;
    daysRunning: number;
  };
}

export async function checkMinData(
  entityType: 'campaign' | 'ad_set' | 'ad',
  entityId: string,
  lookbackDays: number = 7
): Promise<MinDataCheckResult> {
  const config = getConfig();
  const db = await getDatabase();
  const statements = await getPreparedStatements(db);

  const since = toAccountDate(subDays(new Date(), lookbackDays));
  const until = toAccountDate(new Date());

  const metrics = (await statements.daily_metrics.getByEntity?.all(entityType, entityId, since, until)) as any[] || [];

  const totalSpend = metrics.reduce((sum, m) => sum + m.spend_paise, 0);
  const totalConversions = metrics.reduce((sum, m) => sum + m.purchases, 0);
  const daysWithData = new Set(metrics.map(m => m.date)).size;

  const reasons: string[] = [];

  if (totalSpend < config.safety.minSpendPaise) {
    reasons.push(`Insufficient spend: ${totalSpend} paise < ${config.safety.minSpendPaise} paise (min ${config.safety.minSpendPaise / 100} ${config.campaign.currency})`);
  }

  if (totalConversions < config.safety.minConversions) {
    reasons.push(`Insufficient conversions: ${totalConversions} < ${config.safety.minConversions}`);
  }

  if (daysWithData < config.safety.minDays) {
    reasons.push(`Insufficient days with data: ${daysWithData} < ${config.safety.minDays}`);
  }

  return {
    passed: reasons.length === 0,
    reasons,
    metrics: {
      spendPaise: totalSpend,
      conversions: totalConversions,
      daysRunning: daysWithData,
    },
  };
}

function subDays(date: Date, days: number): Date {
  const result = new Date(date);
  result.setDate(result.getDate() - days);
  return result;
}

// ============================================
// BUDGET CHANGE LIMITS
// ============================================

export interface BudgetChangeCheckResult {
  allowed: boolean;
  clampedBudgetPaise: number;
  changePct: number;
  reason?: string;
}

export function checkBudgetChange(
  currentBudgetPaise: number,
  proposedBudgetPaise: number
): BudgetChangeCheckResult {
  const config = getConfig();
  const maxChangePct = config.safety.maxDailyBudgetChangePct;

  const changePct = calculateBudgetDelta(currentBudgetPaise, proposedBudgetPaise) * 100;
  const clampedBudget = clampBudgetChange(currentBudgetPaise, proposedBudgetPaise, maxChangePct);

  const allowed = Math.abs(changePct) <= maxChangePct;
  let reason: string | undefined;

  if (!allowed) {
    if (changePct > maxChangePct) {
      reason = `Budget increase ${changePct.toFixed(1)}% exceeds max ${maxChangePct}%`;
    } else {
      reason = `Budget decrease ${Math.abs(changePct).toFixed(1)}% exceeds max ${maxChangePct}%`;
    }
  }

  return {
    allowed,
    clampedBudgetPaise: clampedBudget,
    changePct,
    reason,
  };
}

// ============================================
// KILL SWITCH
// ============================================

import { isKillSwitchActive } from './kill_switch.js';
export { isKillSwitchActive };

export function assertKillSwitchInactive(): void {
  if (isKillSwitchActive()) {
    throw new Error('Kill switch is active - all automated actions blocked');
  }
}

// ============================================
// OPERATION MODE CHECKS
// ============================================

export type OperationMode = 'MOCK' | 'READ_ONLY' | 'APPROVAL' | 'AUTONOMOUS';

export function getOperationMode(): OperationMode {
  const config = getConfig();
  return config.operation.mode;
}

export function canRead(): boolean {
  return true; // All modes can read
}

export function canWrite(): boolean {
  const mode = getOperationMode();
  return mode === 'APPROVAL' || mode === 'AUTONOMOUS';
}

export function requiresApproval(): boolean {
  const mode = getOperationMode();
  return mode === 'APPROVAL' || mode === 'AUTONOMOUS'; // Even autonomous logs to approval queue
}

export function isMockMode(): boolean {
  return getOperationMode() === 'MOCK';
}

// ============================================
// IDEMPOTENCY
// ============================================

import { createHash } from 'crypto';

export function generateIdempotencyKey(
  actionType: string,
  payload: Record<string, unknown>,
  date: Date = new Date()
): string {
  const dateStr = toAccountDate(date);
  const content = `${actionType}:${JSON.stringify(payload)}:${dateStr}`;
  return createHash('sha256').update(content).digest('hex').substring(0, 32);
}

export async function checkIdempotency(key: string): Promise<{ exists: boolean; result?: any; status?: string }> {
  // Try in-memory store first (for tests)
  const memEntry = idempotencyMemoryStore.get(key);
  if (memEntry && memEntry.expiresAt > Date.now()) {
    return { exists: true, result: memEntry.result, status: memEntry.status };
  }

  // Try database
  try {
    const db = await getDatabase();
    const statements = await getPreparedStatements(db);

    const row = await statements.idempotency.get?.get(key) as any;
    if (row) {
      return { exists: true, result: row.result ? JSON.parse(row.result) : undefined, status: row.status };
    }
  } catch {
    // Database not available, use memory store
  }
  return { exists: false };
}

export async function recordIdempotency(
  key: string,
  actionType: string,
  result: any,
  status: 'SUCCESS' | 'FAILED' = 'SUCCESS',
  ttlHours: number = 24
): Promise<void> {
  // Store in memory (for tests)
  idempotencyMemoryStore.set(key, {
    result,
    status,
    expiresAt: Date.now() + ttlHours * 3600000,
  });

  // Try database
  try {
    const db = await getDatabase();
    const statements = await getPreparedStatements(db);

    await statements.idempotency.insert?.run({
      key,
      action_type: actionType,
      result: JSON.stringify(result),
      status,
      created_at: Date.now(),
      expires_at: Date.now() + ttlHours * 3600000,
    });
  } catch {
    // Database not available, memory store is sufficient for tests
  }
}

export async function withIdempotency<T>(
  actionType: string,
  payload: Record<string, unknown>,
  operation: () => Promise<T>,
  date: Date = new Date()
): Promise<T> {
  const key = generateIdempotencyKey(actionType, payload, date);

  const existing = await checkIdempotency(key);
  if (existing.exists) {
    // If previous attempt failed, re-throw the error
    if (existing.status === 'FAILED') {
      throw new Error(existing.result?.error || 'Previous attempt failed');
    }
    logger.info({ key, actionType }, 'Idempotent operation - returning cached result');
    return existing.result;
  }

  try {
    const result = await operation();
    await recordIdempotency(key, actionType, result, 'SUCCESS');
    return result;
  } catch (error) {
    await recordIdempotency(key, actionType, { error: (error as Error).message }, 'FAILED');
    throw error;
  }
}

// ============================================
// COMPOSITE SAFETY CHECK
// ============================================

export interface SafetyCheckResult {
  passed: boolean;
  checks: {
    killSwitch: boolean;
    spendCaps: SpendCapStatus;
    minData?: MinDataCheckResult;
    budgetChange?: BudgetChangeCheckResult;
    operationMode: OperationMode;
  };
  blockReasons: string[];
}

export async function runSafetyChecks(params: {
  entityType?: 'campaign' | 'ad_set' | 'ad';
  entityId?: string;
  proposedBudgetPaise?: number;
  currentBudgetPaise?: number;
  additionalSpendPaise?: number;
  lookbackDays?: number;
}): Promise<SafetyCheckResult> {
  const blockReasons: string[] = [];

  // Kill switch
  const killSwitch = isKillSwitchActive();
  if (killSwitch) blockReasons.push('Kill switch is active');

  // Spend caps
  const spendCaps = await checkSpendCaps(params.additionalSpendPaise || 0);
  if (!spendCaps.canSpend) {
    blockReasons.push(spendCaps.blockReason || 'Spend cap exceeded');
  }

  // Minimum data
  let minData: MinDataCheckResult | undefined;
  if (params.entityType && params.entityId) {
    minData = await checkMinData(params.entityType, params.entityId, params.lookbackDays);
    if (!minData.passed) {
      blockReasons.push(...minData.reasons);
    }
  }

  // Budget change
  let budgetChange: BudgetChangeCheckResult | undefined;
  if (params.currentBudgetPaise !== undefined && params.proposedBudgetPaise !== undefined) {
    budgetChange = checkBudgetChange(params.currentBudgetPaise, params.proposedBudgetPaise);
    if (!budgetChange.allowed) {
      blockReasons.push(budgetChange.reason || 'Budget change exceeds limit');
    }
  }

  // Operation mode
  const operationMode = getOperationMode();

  return {
    passed: blockReasons.length === 0,
    checks: {
      killSwitch,
      spendCaps,
      minData,
      budgetChange,
      operationMode,
    },
    blockReasons,
  };
}