// ============================================
// INTEGRATION TESTS - PARTIAL FAILURE HANDLING
// ============================================

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { getDatabase, closeDatabase, resetDatabase } from '../../src/db/migrate.js';
import { getPreparedStatements } from '../../src/db/migrate.js';
import { resetConfig } from '../../src/config/index.js';
import { ExecutorAgent } from '../../src/agents/executor.js';
import { markApprovalExecuted, getApprovalById } from '../../src/safety/approval.js';

describe('Partial Failure Handling', () => {
  beforeEach(async () => {
    vi.resetModules();
    await resetDatabase();
    resetConfig();
  });

  it('continues executing other approvals when one fails', async () => {
    const db = await getDatabase();
    const statements = await getPreparedStatements(db);

    // Insert two approvals - one will succeed, one will fail
    const idempotencyKey1 = 'success_key_123';
    const idempotencyKey2 = 'fail_key_456';

    await statements.approval.insert?.run(
      'PAUSE_CAMPAIGN',
      'campaign',
      'camp_success',
      JSON.stringify({ campaign_id: 'camp_success' }),
      'LOW',
      'Test success',
      JSON.stringify({}),
      0.9,
      'TEST',
      null, // skeptic_notes
      'APPROVED',
      'TEST',
      Date.now(),
      idempotencyKey1
    );

    await statements.approval.insert?.run(
      'INVALID_ACTION',
      'campaign',
      'camp_fail',
      JSON.stringify({ campaign_id: 'camp_fail' }),
      'LOW',
      'Test fail',
      JSON.stringify({}),
      0.9,
      'TEST',
      null, // skeptic_notes
      'APPROVED',
      'TEST',
      Date.now(),
      idempotencyKey2
    );

    const executor = new ExecutorAgent();
    const result = await executor.execute({
      runId: 'test_partial',
      timestamp: Date.now(),
      trigger: 'MANUAL',
    });

    // First should succeed (mock mode), second should fail
    expect(result.data?.summary.succeeded).toBe(1);
    expect(result.data?.summary.failed).toBe(1);

    // Check both were processed
    const approval1 = await getApprovalById(1);
    const approval2 = await getApprovalById(2);

    expect(approval1?.status).toBe('EXECUTED');
    expect(approval2?.status).toBe('FAILED');
    expect(approval2?.execution_error).toBeDefined();
  });

  it('fails closed on a budget change without human approval', async () => {
    const db = await getDatabase();
    const statements = await getPreparedStatements(db);

    await statements.approval.insert?.run(
      'UPDATE_BUDGET',
      'campaign',
      'camp_123',
      JSON.stringify({ campaign_id: 'camp_123', new_budget_paise: 100000 }),
      'MEDIUM',
      'Test rollback',
      JSON.stringify({}),
      0.8,
      'TEST',
      null, // skeptic_notes
      'APPROVED',
      'TEST',
      Date.now(),
      'rollback_test'
    );

    // Mock the update to fail
    vi.stubEnv('OPERATION_MODE', 'APPROVAL');
    resetConfig();
    const executor = new ExecutorAgent();
    const result = await executor.execute({
      runId: 'test_rollback',
      timestamp: Date.now(),
      trigger: 'MANUAL',
    });

    expect(result.data?.summary.failed).toBe(1);

    const approval = await getApprovalById(1);
    expect(approval?.status).toBe('FAILED');
    expect(approval?.execution_error).toContain('Human budget or activation approval required');
  });
});