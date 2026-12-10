// ============================================
// UNIT TESTS - IDEMPOTENCY
// ============================================

import { describe, it, expect, beforeEach, vi } from 'vitest';

// Set test environment variables before any imports
process.env.META_AD_ACCOUNT_ID = 'act_123456789';

describe('Idempotency', () => {
  let generateIdempotencyKey: any;
  let checkIdempotency: any;
  let recordIdempotency: any;
  let withIdempotency: any;
  let clearIdempotencyMemoryStore: any;
  let resetDatabase: any;
  let resetConfig: any;

  beforeEach(async () => {
    vi.resetModules();
    const guardsModule = await import('../../src/safety/guards.js');
    generateIdempotencyKey = guardsModule.generateIdempotencyKey;
    checkIdempotency = guardsModule.checkIdempotency;
    recordIdempotency = guardsModule.recordIdempotency;
    withIdempotency = guardsModule.withIdempotency;
    clearIdempotencyMemoryStore = guardsModule.clearIdempotencyMemoryStore;
    
    const dbModule = await import('../../src/db/migrate.js');
    resetDatabase = dbModule.resetDatabase;
    await resetDatabase();
    
    const configModule = await import('../../src/config/index.js');
    resetConfig = configModule.resetConfig;
    resetConfig();
    clearIdempotencyMemoryStore();
  });

  it('generates consistent keys for same input', () => {
    const payload = { campaign_id: '123', new_budget_paise: 100000 };
    const date = new Date('2024-01-15');

    const key1 = generateIdempotencyKey('UPDATE_BUDGET', payload, date);
    const key2 = generateIdempotencyKey('UPDATE_BUDGET', payload, date);

    expect(key1).toBe(key2);
    expect(key1.length).toBe(32); // SHA256 truncated
  });

  it('generates different keys for different inputs', () => {
    const date = new Date('2024-01-15');

    const key1 = generateIdempotencyKey('UPDATE_BUDGET', { budget: 100000 }, date);
    const key2 = generateIdempotencyKey('UPDATE_BUDGET', { budget: 200000 }, date);

    expect(key1).not.toBe(key2);
  });

  it('generates different keys for different dates', () => {
    const payload = { budget: 100000 };
    const date1 = new Date('2024-01-15');
    const date2 = new Date('2024-01-16');

    const key1 = generateIdempotencyKey('UPDATE_BUDGET', payload, date1);
    const key2 = generateIdempotencyKey('UPDATE_BUDGET', payload, date2);

    expect(key1).not.toBe(key2);
  });

  it('checks and records idempotency', async () => {
    const key = 'test_key_123';

    // Initially doesn't exist
    const check1 = await checkIdempotency(key);
    expect(check1.exists).toBe(false);

    // Record success
    await recordIdempotency(key, 'TEST_ACTION', { result: 'ok' }, 'SUCCESS');

    // Now exists
    const check2 = await checkIdempotency(key);
    expect(check2.exists).toBe(true);
    expect(check2.result).toEqual({ result: 'ok' });
  });

  it('records failures', async () => {
    const key = 'test_key_fail';

    await recordIdempotency(key, 'TEST_ACTION', { error: 'timeout' }, 'FAILED');

    const check = await checkIdempotency(key);
    expect(check.exists).toBe(true);
    expect(check.result).toEqual({ error: 'timeout' });
  });

  it('withIdempotency returns cached result', async () => {
    let callCount = 0;
    const payload = { test: 'data' };

    const result1 = await withIdempotency('TEST_ACTION', payload, async () => {
      callCount++;
      return { value: 42 };
    });

    expect(result1).toEqual({ value: 42 });
    expect(callCount).toBe(1);

    // Second call should return cached
    const result2 = await withIdempotency('TEST_ACTION', payload, async () => {
      callCount++;
      return { value: 99 }; // Different value - should not be called
    });

    expect(result2).toEqual({ value: 42 });
    expect(callCount).toBe(1); // Not incremented
  });

  it('withIdempotency re-throws errors', async () => {
    const payload = { test: 'error' };

    await expect(
      withIdempotency('TEST_ACTION', payload, async () => {
        throw new Error('Simulated error');
      })
    ).rejects.toThrow('Simulated error');

    // Second call should also throw (not cached on failure)
    await expect(
      withIdempotency('TEST_ACTION', payload, async () => {
        return { value: 42 };
      })
    ).rejects.toThrow('Simulated error');
  });

  it('different payloads generate different keys', async () => {
    const key1 = generateIdempotencyKey('UPDATE_BUDGET', { budget: 100000 });
    const key2 = generateIdempotencyKey('UPDATE_BUDGET', { budget: 200000 });

    expect(key1).not.toBe(key2);
  });

  it('different dates generate different keys', async () => {
    const payload = { budget: 100000 };
    const date1 = new Date('2024-01-15');
    const date2 = new Date('2024-01-16');
    const key1 = generateIdempotencyKey('UPDATE_BUDGET', payload, date1);
    const key2 = generateIdempotencyKey('UPDATE_BUDGET', payload, date2);

    expect(key1).not.toBe(key2);
  });
});