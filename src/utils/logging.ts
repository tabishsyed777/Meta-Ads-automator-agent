// ============================================
// STRUCTURED LOGGING (Pino-based)
// Outputs JSONL for easy parsing
// ============================================

import { pino } from 'pino';
import { getConfig } from '../config/index.js';
import { resolve } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = __filename.substring(0, __filename.lastIndexOf('/'));

let loggerInstance: pino.Logger | null = null;

export function getLogger(): pino.Logger {
  if (!loggerInstance) {
    const config = getConfig();

    // Ensure log directory exists
    const logDir = resolve(config.logging.file, '..');
    import('fs').then(fs => fs.mkdirSync(logDir, { recursive: true })).catch(() => {});

    const transports: pino.TransportTargetOptions[] = [
      {
        target: 'pino-pretty',
        options: {
          colorize: true,
          translateTime: 'HH:MM:ss Z',
          ignore: 'pid,hostname',
        },
        level: config.logging.level,
      },
    ];

    // Add file transport in production
    if (process.env.NODE_ENV === 'production') {
      transports.push({
        target: 'pino/file',
        options: { destination: config.logging.file },
        level: config.logging.level,
      });
    }

    loggerInstance = pino({
      level: config.logging.level,
      transport: transports.length > 1 ? { targets: transports } : transports[0],
      base: {
        service: 'meta-ads-automator',
        version: '1.0.0',
      },
      timestamp: () => `,"timestamp":"${new Date().toISOString()}"`,
      formatters: {
        level: (label) => ({ level: label }),
      },
    });
  }
  return loggerInstance;
}

export const logger = getLogger();

// ============================================
// CONVENIENCE METHODS WITH CONTEXT
// ============================================

export function createAgentLogger(agentName: string) {
  const base = getLogger().child({ agent: agentName });
  return {
    debug: (obj: Record<string, unknown>, msg: string) => base.debug(obj, msg),
    info: (obj: Record<string, unknown>, msg: string) => base.info(obj, msg),
    warn: (obj: Record<string, unknown>, msg: string) => base.warn(obj, msg),
    error: (obj: Record<string, unknown>, msg: string) => base.error(obj, msg),
    trace: (obj: Record<string, unknown>, msg: string) => base.trace(obj, msg),
  };
}

export function createActionLogger(actionType: string) {
  const base = getLogger().child({ action: actionType });
  return {
    start: (context: Record<string, unknown>) => base.info({ ...context, phase: 'start' }, `Starting ${actionType}`),
    success: (context: Record<string, unknown>) => base.info({ ...context, phase: 'success' }, `${actionType} completed`),
    failure: (context: Record<string, unknown>, error: Error) => base.error({ ...context, phase: 'failure', error: error.message, stack: error.stack }, `${actionType} failed`),
  };
}

// ============================================
// DECISION LOG HELPER
// ============================================

export interface DecisionLogEntry {
  agent: string;
  action: string;
  inputSummary: Record<string, unknown>;
  outputSummary: Record<string, unknown>;
  reasoning: string;
  confidence: number;
  riskLevel: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  metadata?: Record<string, unknown>;
}

export async function logDecision(entry: DecisionLogEntry): Promise<void> {
  const db = await import('../db/index.js').then(m => m.getDatabase());
  const statements = await import('../db/migrate.js').then(m => m.getPreparedStatements(db));

  await statements.decision_log.insert.run(
    entry.agent,
    entry.action,
    JSON.stringify(entry.inputSummary),
    JSON.stringify(entry.outputSummary),
    entry.reasoning,
    entry.confidence,
    entry.riskLevel,
    JSON.stringify(entry.metadata || {}),
    Date.now(),
  );

  // Also log to console
  const log = getLogger().child({ agent: entry.agent, decision: entry.action });
  log.info({
    confidence: entry.confidence,
    risk: entry.riskLevel,
    reasoning: entry.reasoning,
  }, `Decision: ${entry.action}`);
}

// ============================================
// AUDIT LOG HELPER
// ============================================

export interface AuditLogEntry {
  actionType: string;
  entityType?: string;
  entityId?: string;
  payload: Record<string, unknown>;
  riskLevel: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  reason: string;
  dataSummary: Record<string, unknown>;
  confidence: number;
  recommendingAgent: string;
  idempotencyKey: string;
}

export async function logAudit(entry: AuditLogEntry): Promise<number> {
  const db = await import('../db/index.js').then(m => m.getDatabase());
  const statements = await import('../db/migrate.js').then(m => m.getPreparedStatements(db));

  const result = await statements.approval.insert.run(
    entry.actionType,
    entry.entityType || null,
    entry.entityId || null,
    JSON.stringify(entry.payload),
    entry.riskLevel,
    entry.reason,
    JSON.stringify(entry.dataSummary),
    entry.confidence,
    entry.recommendingAgent,
    null,
    'PENDING',
    'AUTOMATED',
    Date.now(),
    entry.idempotencyKey,
  );

  return result?.lastID as number || 0;
}