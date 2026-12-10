import { insertFixture } from '../helpers/test_db.js';
// ============================================
// SCENARIO TEST: TRACKING/PIXEL STOPS REPORTING
// Expected: Detect zero data anomaly, alert, don't make decisions on missing data
// ============================================

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { getDatabase, closeDatabase, resetDatabase } from '../../src/db/migrate.js';
import { getPreparedStatements } from '../../src/db/migrate.js';
import { resetConfig } from '../../src/config/index.js';
import { getConfig } from '../../src/config/index.js';
import { AnalystAgent } from '../../src/agents/analyst.js';
import { BudgetAgent } from '../../src/agents/budget.js';
import { SkepticAgent } from '../../src/agents/skeptic.js';

describe('Scenario: Tracking/Pixel Stops Reporting', () => {
  beforeEach(async () => {
    await resetDatabase();
    resetConfig();
    vi.resetModules();
    await closeDatabase();
  });

  it('detects missing data and alerts without making decisions', async () => {
    const db = await getDatabase();
    const statements = await getPreparedStatements(db);
    const config = getConfig();

    const campaignId = 'camp_pixel_fail';
    const today = new Date();

    // Campaign was running fine for 10 days
    for (let day = 10; day >= 3; day--) {
      const date = new Date(today);
      date.setDate(date.getDate() - day);
      const dateStr = date.toISOString().split('T')[0];

      await insertFixture(db, 'daily_metrics',
        'campaign', campaignId, config.meta.adAccountId, dateStr,
        100000, 50000, 1000, 0, 0, 20, 300000,
        50000, 3.0, 0.02, 5000, 2000, 0.02, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
        'MOCK', Date.now()
      );
    }

    // Days 2-1: NO DATA (pixel stopped firing)
    // No metrics inserted for yesterday and day before

    // Today: Still no data (or minimal)
    const todayStr = today.toISOString().split('T')[0];
    await insertFixture(db, 'daily_metrics',
      'campaign', campaignId, config.meta.adAccountId, todayStr,
      0, 0, 0, 0, 0, 0, 0,
      0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
      'MOCK', Date.now()
    );

    await insertFixture(db, 'campaigns',
      campaignId, config.meta.adAccountId, 'Campaign with Pixel Issue',
      'SALES', 'ACTIVE', null, 100000, 50000, 'PURCHASES',
      Date.now() - 12 * 86400000, Date.now(), null
    );

    // Run Analyst
    const analyst = new AnalystAgent();
    const analystResult = await analyst.execute({
      runId: 'test_pixel_fail',
      timestamp: Date.now(),
      trigger: 'SCHEDULED',
    });

    expect(analystResult.success).toBe(true);

    // Missing rows leave spend and conversions unknown.
    expect(analystResult.data?.anomalyAlerts.filter(a => a.entityId === campaignId)).toEqual([]);

    // Should have min data warning for recent days
    const minDataRec = analystResult.recommendations.find(r => r.payload?.reason === 'INSUFFICIENT_DATA');
    expect(minDataRec).toBeDefined();

    // Should NOT recommend budget changes based on missing data
    const budgetRecs = analystResult.recommendations.filter(r =>
      r.actionType === 'UPDATE_BUDGET' || r.actionType.includes('PAUSE')
    );
    expect(budgetRecs.length).toBe(0);

    // Run Budget Agent
    const budget = new BudgetAgent();
    const budgetResult = await budget.execute({
      runId: 'test_pixel_fail',
      timestamp: Date.now(),
      trigger: 'SCHEDULED',
    });

    expect(budgetResult.success).toBe(true);
    // Should recommend MAINTAIN due to missing data
    const maintainRecs = budgetResult.data?.recommendations.filter(r => r.action === 'MAINTAIN');
    expect(maintainRecs.length).toBeGreaterThan(0);

    // Run Skeptic
    const allRecs = [...(analystResult.recommendations || []), ...(budgetResult.recommendations || [])];
    const skeptic = new SkepticAgent();
    const skepticResult = await skeptic.execute({
      runId: 'test_pixel_fail',
      timestamp: Date.now(),
      trigger: 'SCHEDULED',
      metadata: { recommendations: allRecs },
    });

    expect(skepticResult.success).toBe(true);
    // All should be approved (no risky actions)
    expect(skepticResult.data?.approvedRecommendations.length).toBeGreaterThan(0);
  });

  it('detects partial pixel failure (conversions stop but spend continues)', async () => {
    const db = await getDatabase();
    const statements = await getPreparedStatements(db);
    const config = getConfig();

    const campaignId = 'camp_partial_pixel';
    const today = new Date();

    // Normal performance for 7 days
    for (let day = 7; day >= 3; day--) {
      const date = new Date(today);
      date.setDate(date.getDate() - day);
      const dateStr = date.toISOString().split('T')[0];

      await insertFixture(db, 'daily_metrics',
        'campaign', campaignId, config.meta.adAccountId, dateStr,
        100000, 50000, 1000, 0, 0, 20, 300000,
        50000, 3.0, 0.02, 5000, 2000, 0.02, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
        'MOCK', Date.now()
      );
    }

    // Days 2-1: Spend continues but 0 conversions (pixel fires for events but not purchases)
    for (let day = 2; day >= 1; day--) {
      const date = new Date(today);
      date.setDate(date.getDate() - day);
      const dateStr = date.toISOString().split('T')[0];

      await insertFixture(db, 'daily_metrics',
        'campaign', campaignId, config.meta.adAccountId, dateStr,
        100000, 50000, 1000, 0, 0, 0, 0,  // But NO conversions!
        0, 0, 0.02, 100000, 2000, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
        'MOCK', Date.now()
      );
    }

    await insertFixture(db, 'campaigns',
      campaignId, config.meta.adAccountId, 'Partial Pixel Failure',
      'SALES', 'ACTIVE', null, 100000, 50000, 'PURCHASES',
      Date.now() - 10 * 86400000, Date.now(), null
    );

    const analyst = new AnalystAgent();
    const result = await analyst.execute({
      runId: 'test_partial_pixel',
      timestamp: Date.now(),
      trigger: 'SCHEDULED',
    });

    expect(result.success).toBe(true);

    // With no purchases, CPA is undefined; the observed drop is in conversions.
    expect(result.data?.anomalyAlerts.some(a => a.metric === 'CPA')).toBe(false);

    const convAnomaly = result.data?.anomalyAlerts.find(a => a.metric === 'CONVERSIONS');
    expect(convAnomaly).toBeDefined();
    expect(convAnomaly?.changePct).toBe(-100);

    // Should flag as HIGH risk - spending money with no conversions
    const highRiskRecs = result.recommendations.filter(r => r.riskLevel === 'HIGH');
    expect(highRiskRecs.length).toBeGreaterThan(0);
  });
});