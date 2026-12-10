// ============================================
// IDEMPOTENCY KEYS - PREVENT DUPLICATE ACTIONS ON RETRY
// ============================================

import { getDatabase } from '../db/index.js';
import { getPreparedStatements } from '../db/migrate.js';
import { generateIdempotencyKey, checkIdempotency, recordIdempotency } from './guards.js';
import { logger } from '../utils/logging.js';

export interface IdempotentAction<T> {
  actionType: string;
  payload: Record<string, unknown>;
  execute: () => Promise<T>;
  date?: Date;
  ttlHours?: number;
}

export async function executeIdempotent<T>(action: IdempotentAction<T>): Promise<T> {
  const key = generateIdempotencyKey(action.actionType, action.payload, action.date);

  // Check existing
  const existing = await checkIdempotency(key);
  if (existing.exists) {
    logger.info({ key, actionType: action.actionType }, 'Returning cached idempotent result');
    return existing.result as T;
  }

  try {
    const result = await action.execute();
    await recordIdempotency(key, action.actionType, result, 'SUCCESS', action.ttlHours);
    return result;
  } catch (error) {
    await recordIdempotency(key, action.actionType, { error: (error as Error).message }, 'FAILED', action.ttlHours);
    throw error;
  }
}

export async function cleanupExpiredIdempotencyKeys(): Promise<number> {
  const db = await getDatabase();
  const statements = await getPreparedStatements(db);

  const result = await statements.idempotency.cleanup?.run(Date.now());
  return result?.changes || 0;
}

export async function getIdempotencyStats(): Promise<{ total: number; expired: number; byStatus: Record<string, number> }> {
  const db = await getDatabase();

  const total = await db.get('SELECT COUNT(*) as count FROM idempotency_keys') as { count: number };
  const expired = await db.get('SELECT COUNT(*) as count FROM idempotency_keys WHERE expires_at < ?', Date.now()) as { count: number };
  const byStatus = await db.all('SELECT status, COUNT(*) as count FROM idempotency_keys GROUP BY status') as Array<{ status: string; count: number }>;

  return {
    total: total.count,
    expired: expired.count,
    byStatus: Object.fromEntries(byStatus.map(s => [s.status, s.count])),
  };
}