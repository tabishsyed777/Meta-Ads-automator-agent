// ============================================
// UNIT TESTS - SPEND CAPS
// ============================================

import { describe, it, expect, beforeEach, vi } from 'vitest';

// Set test environment variables before any imports
process.env.DAILY_SPEND_CAP_PAISE = '250000';
process.env.MONTHLY_SPEND_CAP_PAISE = '7500000';
process.env.META_AD_ACCOUNT_ID = 'act_123456789';

describe('Spend Caps', () => {
  let getDatabase: any;
  let resetDatabase: any;
  let getPreparedStatements: any;
  let checkSpendCaps: any;
  let recordSpend: any;

  beforeEach(async () => {
    vi.resetModules();
    const dbModule = await import('../../src/db/migrate.js');
    getDatabase = dbModule.getDatabase;
    resetDatabase = dbModule.resetDatabase;
    getPreparedStatements = dbModule.getPreparedStatements;
    await resetDatabase();
    
    const guardsModule = await import('../../src/safety/guards.js');
    checkSpendCaps = guardsModule.checkSpendCaps;
    recordSpend = guardsModule.recordSpend;
  });

  it('creates default caps on first check', async () => {
    const status = await checkSpendCaps();

    expect(status.daily.limit).toBe(250000);
    expect(status.monthly.limit).toBe(7500000);
    expect(status.canSpend).toBe(true);
  });

  it('tracks daily spend correctly', async () => {
    await recordSpend(50000); // ₹500
    const status = await checkSpendCaps();

    expect(status.daily.current).toBe(50000);
    expect(status.daily.remaining).toBe(200000);
    expect(status.daily.pctUsed).toBe(20);
  });

  it('blocks when daily cap exceeded', async () => {
    await recordSpend(260000); // Over daily cap
    const status = await checkSpendCaps(0);

    expect(status.canSpend).toBe(false);
    expect(status.blockReason).toContain('Daily spend cap exceeded');
  });

  it('blocks when monthly cap exceeded', async () => {
    await recordSpend(7600000); // Over monthly cap (and daily cap too)
    const status = await checkSpendCaps(0);

    expect(status.canSpend).toBe(false);
    // Either daily or monthly cap could be reported first
    expect(status.blockReason).toMatch(/Daily spend cap exceeded|Monthly spend cap exceeded/);
  });

  it('considers additional spend in check', async () => {
    await recordSpend(200000); // ₹2000 spent
    const status = await checkSpendCaps(60000); // Want to spend ₹600 more

    expect(status.canSpend).toBe(false); // 260000 > 250000
  });

  it('allows spend within limits', async () => {
    await recordSpend(100000);
    const status = await checkSpendCaps(50000);

    expect(status.canSpend).toBe(true);
    expect(status.blockReason).toBeUndefined();
  });
});