import { insertFixture } from '../helpers/test_db.js';
// ============================================
// SCENARIO TEST: CPA DOUBLES OVERNIGHT
// Expected: Detect anomaly, recommend pause/scale-down, require approval
// ============================================

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { getDatabase, closeDatabase, resetDatabase } from '../../src/db/migrate.js';
import { getPreparedStatements } from '../../src/db/migrate.js';
import { resetConfig } from '../../src/config/index.js';
import { getConfig } from '../../src/config/index.js';
import { AnalystAgent } from '../../src/agents/analyst.js';
import { BudgetAgent } from '../../src/agents/budget.js';
import { SkepticAgent } from '../../src/agents/skeptic.js';

describe('Scenario: CPA Doubles Overnight', () => {
  beforeEach(async () => {
    await resetDatabase();
    resetConfig();
    vi.resetModules();
    await closeDatabase();
  });

  it('detects CPA anomaly and recommends action', async () => {
    const db = await getDatabase();
    const statements = await getPreparedStatements(db);
    const config = getConfig();

    // Setup: Campaign running well for 7 days
    const campaignId = 'camp_cpa_double';
    const today = new Date();

    // Days 1-6: Good performance (CPA ~₹400)
    for (let day = 6; day >= 1; day--) {
      const date = new Date(today);
      date.setDate(date.getDate() - day);
      const dateStr = date.toISOString().split('T')[0];

      await insertFixture(db, 'daily_metrics',
        'campaign', campaignId, config.meta.adAccountId, dateStr,
        1000000, 50000, 1000, 0, 0, 25, 300000,
        40000, 3.0, 0.02, 100, 2000, 0.025, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
        'MOCK', Date.now()
      );
    }

    // Day 7 (yesterday): CPA doubles to ₹800
    const yesterday = new Date(today);
    yesterday.setDate(yesterday.getDate() - 1);
    const yesterdayStr = yesterday.toISOString().split('T')[0];

    await insertFixture(db, 'daily_metrics',
      'campaign', campaignId, config.meta.adAccountId, yesterdayStr,
      1000000, 50000, 1000, 0, 0, 12, 150000,
      83333, 1.5, 0.02, 8333, 2000, 0.012, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
      'MOCK', Date.now()
    );

    // Campaign entity
    await insertFixture(db, 'campaigns',
      campaignId, config.meta.adAccountId, 'Test Campaign',
      'SALES', 'ACTIVE', null, 1000000, 25000, 'PURCHASES',
      Date.now() - 7 * 86400000, Date.now(), null
    );

    // Run Analyst
    const analyst = new AnalystAgent();
    const analystResult = await analyst.execute({
      runId: 'test_cpa_double',
      timestamp: Date.now(),
      trigger: 'SCHEDULED',
    });

    expect(analystResult.success).toBe(true);
    expect(analystResult.data?.anomalyAlerts.length).toBeGreaterThan(0);

    const cpaAnomaly = analystResult.data?.anomalyAlerts.find(a => a.metric === 'CPA');
    expect(cpaAnomaly).toBeDefined();
    expect(cpaAnomaly?.severity).toBe('HIGH');
    expect(cpaAnomaly?.changePct).toBeGreaterThan(50); // More than 50% increase

    // Run Budget Agent
    const budget = new BudgetAgent();
    const budgetResult = await budget.execute({
      runId: 'test_cpa_double',
      timestamp: Date.now(),
      trigger: 'SCHEDULED',
    });

    expect(budgetResult.success).toBe(true);
    const scaleDownRec = budgetResult.data?.recommendations.find(r => r.action === 'SCALE_DOWN');
    expect(scaleDownRec).toBeDefined();
    expect(scaleDownRec?.riskLevel).toBe('MEDIUM');

    // Run Skeptic
    const allRecs = [
      ...(analystResult.recommendations || []),
      ...(budgetResult.recommendations || []),
    ];

    const skeptic = new SkepticAgent();
    const skepticResult = await skeptic.execute({
      runId: 'test_cpa_double',
      timestamp: Date.now(),
      trigger: 'SCHEDULED',
      metadata: { recommendations: allRecs },
    });

    expect(skepticResult.success).toBe(true);
    // Should approve since data is sufficient (7 days, 162 conversions baseline)
    expect(skepticResult.data?.approvedRecommendations.length + skepticResult.data?.requiresHumanReview.length).toBeGreaterThan(0);
  });
});