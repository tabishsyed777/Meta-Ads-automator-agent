// ============================================
// BASE AGENT CLASS
// All agents extend this for consistent logging, decision tracking
// ============================================

import { createAgentLogger, logDecision } from '../utils/logging.js';
import { getDatabase } from '../db/index.js';
import { getPreparedStatements } from '../db/migrate.js';
import { CONSTANTS } from '../config/constants.js';

export interface AgentContext {
  runId: string;
  timestamp: number;
  trigger: 'SCHEDULED' | 'MANUAL' | 'TRIGGERED';
  metadata?: Record<string, unknown>;
}

export interface AgentResult<T = unknown> {
  success: boolean;
  data?: T;
  error?: string;
  recommendations: AgentRecommendation[];
  decisions: AgentDecision[];
}

export interface AgentRecommendation {
  actionType: string;
  entityType?: 'campaign' | 'ad_set' | 'ad';
  entityId?: string;
  payload: Record<string, unknown>;
  riskLevel: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  reason: string;
  dataSummary: Record<string, unknown>;
  confidence: number;
}

export interface AgentDecision {
  action: string;
  inputSummary: Record<string, unknown>;
  outputSummary: Record<string, unknown>;
  reasoning: string;
  confidence: number;
  riskLevel: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
}

export abstract class BaseAgent {
  protected name: string;
  protected logger = createAgentLogger(this.constructor.name);
  protected context: AgentContext | null = null;
  protected recommendations: AgentRecommendation[] = [];
  protected decisions: AgentDecision[] = [];

  constructor(name: string) {
    this.name = name;
  }

  abstract execute(context: AgentContext): Promise<AgentResult>;

  protected async run<T>(operation: () => Promise<T>): Promise<T> {
    const startTime = Date.now();
    try {
      const result = await operation();
      this.logDecision({
        action: 'INTERNAL_OPERATION',
        inputSummary: {},
        outputSummary: { durationMs: Date.now() - startTime },
        reasoning: 'Internal operation completed',
        confidence: 1,
        riskLevel: 'LOW',
      });
      return result;
    } catch (error) {
      this.logDecision({
        action: 'INTERNAL_OPERATION_FAILED',
        inputSummary: {},
        outputSummary: { error: (error as Error).message, durationMs: Date.now() - startTime },
        reasoning: `Internal operation failed: ${(error as Error).message}`,
        confidence: 0,
        riskLevel: 'HIGH',
      });
      throw error;
    }
  }

  protected addRecommendation(rec: AgentRecommendation): void {
    this.recommendations.push(rec);
  }

  protected logDecision(decision: AgentDecision): void {
    this.decisions.push(decision);
    logDecision({
      agent: this.name,
      ...decision,
    }).catch(err => this.logger.error({ error: err.message }, 'Failed to log decision'));
  }

  protected async recordAgentRun(
    status: 'STARTED' | 'COMPLETED' | 'FAILED' | 'SKIPPED',
    inputSummary: Record<string, unknown>,
    outputSummary: Record<string, unknown>,
    error?: string
  ): Promise<number> {
    const db = await getDatabase();
    const statements = await getPreparedStatements(db);

    const startedAt = this.context?.timestamp || Date.now();
    const durationMs = Date.now() - startedAt;

    const result = await statements.agent_runs.insert?.run(
      this.name,
      this.context?.trigger || 'SCHEDULED',
      status,
      JSON.stringify(inputSummary),
      JSON.stringify(outputSummary),
      error || null,
      durationMs,
      startedAt,
      status === 'COMPLETED' || status === 'FAILED' ? Date.now() : null,
    );

    return result?.lastID as number || 0;
  }

  protected async getConfig() {
    return (await import('../config/index.js')).getConfig();
  }

  // Utility methods for subclasses
  protected async formatPaise(paise: number): Promise<string> {
    const { formatPaiseCompact } = await import('../utils/currency.js');
    return formatPaiseCompact(paise);
  }

  protected async calculateCPA(spend: number, conversions: number): Promise<number | null> {
    const { calculateCPA } = await import('../utils/currency.js');
    return calculateCPA(spend, conversions);
  }

  protected async calculateROAS(revenue: number, spend: number): Promise<number | null> {
    const { calculateROAS } = await import('../utils/currency.js');
    return calculateROAS(revenue, spend);
  }
}

// ============================================
// AGENT REGISTRY
// ============================================

export type AgentName =
  | 'ORCHESTRATOR'
  | 'ANALYST'
  | 'STRATEGIST'
  | 'CREATIVE'
  | 'BUDGET'
  | 'COMPLIANCE'
  | 'SKEPTIC'
  | 'EXECUTOR';

export const AGENT_NAMES: AgentName[] = [
  'ORCHESTRATOR',
  'ANALYST',
  'STRATEGIST',
  'CREATIVE',
  'BUDGET',
  'COMPLIANCE',
  'SKEPTIC',
  'EXECUTOR',
];

export function isValidAgentName(name: string): name is AgentName {
  return AGENT_NAMES.includes(name as AgentName);
}