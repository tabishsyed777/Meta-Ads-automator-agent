import { existsSync } from 'node:fs';
// ============================================
// KILL SWITCH - EMERGENCY STOP
// Controlled via environment variable
// ============================================

import { getConfig } from '../config/index.js';
import { getDatabase } from '../db/index.js';
import { logger } from '../utils/logging.js';

export function isKillSwitchActive(): boolean {
  return getConfig().operation.killSwitch || existsSync('./KILL_SWITCH');
}

export function assertNotKilled(operation: string): void {
  if (isKillSwitchActive()) {
    const msg = `Kill switch active - blocking ${operation}`;
    logger.error({ operation }, msg);
    throw new Error(msg);
  }
}

export async function engageKillSwitch(reason: string): Promise<void> {
  const db = await getDatabase();
  const fs = await import('fs');

  // Write kill switch file
  fs.writeFileSync('./KILL_SWITCH', `Engaged at ${new Date().toISOString()}\nReason: ${reason}`);


  // Log to decision log
  const statements = await import('../db/migrate.js').then(m => m.getPreparedStatements(db));
  await statements.decision_log.insert?.run({
    agent: 'SYSTEM',
    action: 'KILL_SWITCH_ENGAGED',
    input_summary: JSON.stringify({ reason }),
    output_summary: JSON.stringify({}),
    reasoning: reason,
    confidence: 1,
    risk_level: 'CRITICAL',
    metadata: JSON.stringify({}),
    timestamp: Date.now(),
  });

  logger.warn({ reason }, 'KILL SWITCH ENGAGED');
}

export async function releaseKillSwitch(reason: string): Promise<void> {
  const db = await getDatabase();
  const fs = await import('fs');

  // Remove kill switch file
  if (fs.existsSync('./KILL_SWITCH')) {
    fs.unlinkSync('./KILL_SWITCH');
  }


  // Log to decision log
  const statements = await import('../db/migrate.js').then(m => m.getPreparedStatements(db));
  await statements.decision_log.insert?.run({
    agent: 'SYSTEM',
    action: 'KILL_SWITCH_RELEASED',
    input_summary: JSON.stringify({ reason }),
    output_summary: JSON.stringify({}),
    reasoning: reason,
    confidence: 1,
    risk_level: 'LOW',
    metadata: JSON.stringify({}),
    timestamp: Date.now(),
  });

  logger.info({ reason }, 'Kill switch released');
}

export function getKillSwitchStatus(): { active: boolean; source: 'env' | 'file' | 'both' } {
  const config = getConfig();
  const envActive = config.operation.killSwitch;

  const fileActive = existsSync('./KILL_SWITCH');
  return {
    active: envActive || fileActive,
    source: (envActive && fileActive) ? 'both' : envActive ? 'env' : fileActive ? 'file' : 'env',
  };
}