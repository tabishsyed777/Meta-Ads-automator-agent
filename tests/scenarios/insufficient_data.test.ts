import { insertFixture } from '../helpers/test_db.js';
// ============================================
// SCENARIO TEST: ONLY A FEW HOURS OF DATA
// Expected: Min data guards block decisions, flag as insufficient
// ============================================

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { getDatabase, closeDatabase, resetDatabase } from '../../src/db/migrate.js';
import { getPreparedStatements } from '../../src/db/migrate.js';
import { resetConfig } from '../../src/config/index.js';
import { getConfig } from '../../src/config/index.js';
import { AnalystAgent } from '../../src/agents/analyst.js';
import { BudgetAgent } from '../../src/agents/budget.js';
import { SkepticAgent } from '../../src/agents/skeptic.js';
import { checkMinData, runSafetyChecks } from '../../src/safety/guards.js';

describe('Scenario: Only a Few Hours of Data', () => {
  beforeEach(async () => {
    await resetDatabase();
    resetConfig();
    vi.resetModules();
    await closeDatabase();
  });

  it('blocks decisions when insufficient data', async () => {
    const db = await getDatabase();
    const statements = await getPreparedStatements(db);
    const config = getConfig();

    const campaignId = 'camp_new';
    const today = new Date();
    const dateStr = today.toISOString().split('T')[0];

    // Campaign created today, only few hours of data
    await insertFixture(db, 'campaigns',
      campaignId, config.meta.adAccountId, 'New Campaign',
      'SALES', 'ACTIVE', null, 100000, 50000, 'PURCHASES',
      Date.now() - 2 * 3600000, Date.now(), null
    );

    // Only 1 data point (today), low spend, 0 conversions
    await insertFixture(db, 'daily_metrics',
      'campaign', campaignId, config.meta.adAccountId, dateStr,
      5000, 2000, 20, 0, 0, 0, 0,
      0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
      'MOCK', Date.now()
    );

    // Check min data directly
    const minDataResult = await checkMinData('campaign', campaignId, 7);
    expect(minDataResult.passed).toBe(false);
    expect(minDataResult.reasons.length).toBeGreaterThanOrEqual(2); // spend, conversions, days
    expect(minDataResult.metrics.spendPaise).toBe(5000);
    expect(minDataResult.metrics.conversions).toBe(0);
    expect(minDataResult.metrics.daysRunning).toBe(1);

    // Run safety checks
    const safetyResult = await runSafetyChecks({
      entityType: 'campaign',
      entityId: campaignId,
      lookbackDays: 7,
    });

    expect(safetyResult.passed).toBe(false);
    expect(safetyResult.blockReasons.length).toBeGreaterThan(0);
    expect(safetyResult.blockReasons.some(r => r.includes('Insufficient spend'))).toBe(true);
    expect(safetyResult.blockReasons.some(r => r.includes('Insufficient conversions'))).toBe(true);
    expect(safetyResult.blockReasons.some(r => r.includes('Insufficient days'))).toBe(true);

    // Run Analyst
    const analyst = new AnalystAgent();
    const analystResult = await analyst.execute({
      runId: 'test_insufficient_data',
      timestamp: Date.now(),
      trigger: 'SCHEDULED',
    });

    expect(analystResult.success).toBe(true);

    // Should have min data recommendation (NO_ACTION)
    const minDataRec = analystResult.recommendations.find(r => r.actionType === 'NO_ACTION');
    expect(minDataRec).toBeDefined();
    expect(minDataRec?.reason).toContain('Insufficient data');
    expect(minDataRec?.riskLevel).toBe('LOW');

    // Should NOT have pause/scale recommendations
    const pauseRec = analystResult.recommendations.find(r => r.actionType.includes('PAUSE'));
    expect(pauseRec).toBeUndefined();

    const scaleRec = analystResult.recommendations.find(r => r.actionType === 'UPDATE_BUDGET');
    expect(scaleRec).toBeUndefined();

    // Run Budget Agent
    const budget = new BudgetAgent();
    const budgetResult = await budget.execute({
      runId: 'test_insufficient_data',
      timestamp: Date.now(),
      trigger: 'SCHEDULED',
    });

    expect(budgetResult.success).toBe(true);
    // Should recommend MAINTAIN (no action)
    const maintainRecs = budgetResult.data?.recommendations.filter(r => r.action === 'MAINTAIN');
    expect(maintainRecs.length).toBeGreaterThan(0);

    // Run Skeptic on any recommendations
    const allRecs = [...(analystResult.recommendations || []), ...(budgetResult.recommendations || [])];
    const skeptic = new SkepticAgent();
    const skepticResult = await skeptic.execute({
      runId: 'test_insufficient_data',
      timestamp: Date.now(),
      trigger: 'SCHEDULED',
      metadata: { recommendations: allRecs },
    });

    expect(skepticResult.success).toBe(true);
    // Skeptic should flag concerns about any action recommendations
    // Since there are only NO_ACTION/MAINTAIN, they should be approved
    expect(skepticResult.data?.approvedRecommendations.length).toBeGreaterThan(0);
  });

  it('allows decisions after minimum data threshold met', async () => {
    const db = await getDatabase();
    const statements = await getPreparedStatements(db);
    const config = getConfig();

    const campaignId = 'camp_ready';
    const today = new Date();

    // Campaign running 3 days with sufficient data
    for (let day = 2; day >= 0; day--) {
      const date = new Date(today);
      date.setDate(date.getDate() - day);
      const dateStr = date.toISOString().split('T')[0];

      await insertFixture(db, 'daily_metrics',
        'campaign', campaignId, config.meta.adAccountId, dateStr,
        50000, 25000, 500, 0, 0, 2, 120000,
        25000, 2.4, 0.02, 250, 2000, 0.004, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
        'MOCK', Date.now()
      );
    }

    await insertFixture(db, 'campaigns',
      campaignId, config.meta.adAccountId, 'Ready Campaign',
      'SALES', 'ACTIVE', null, 100000, 50000, 'PURCHASES',
      Date.now() - 3 * 86400000, Date.now(), null
    );

    const minDataResult = await checkMinData('campaign', campaignId, 7);
    expect(minDataResult.passed).toBe(true);
    expect(minDataResult.metrics.spendPaise).toBe(150000);
    expect(minDataResult.metrics.conversions).toBe(6);
    expect(minDataResult.metrics.daysRunning).toBe(3);
  });
});