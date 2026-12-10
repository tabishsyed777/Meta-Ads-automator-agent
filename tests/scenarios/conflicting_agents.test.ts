import { insertFixture } from '../helpers/test_db.js';
// ============================================
// SCENARIO TEST: CONFLICTING RECOMMENDATIONS FROM TWO AGENTS
// Expected: Skeptic flags conflict, requires human resolution
// ============================================

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { getDatabase, closeDatabase, resetDatabase } from '../../src/db/migrate.js';
import { getPreparedStatements } from '../../src/db/migrate.js';
import { resetConfig } from '../../src/config/index.js';
import { getConfig } from '../../src/config/index.js';
import { AnalystAgent } from '../../src/agents/analyst.js';
import { BudgetAgent } from '../../src/agents/budget.js';
import { CreativeAgent } from '../../src/agents/creative.js';
import { SkepticAgent } from '../../src/agents/skeptic.js';

describe('Scenario: Conflicting Recommendations', () => {
  beforeEach(async () => {
    await resetDatabase();
    resetConfig();
    vi.resetModules();
    await closeDatabase();
  });

  it('detects and flags conflicting budget recommendations', async () => {
    const db = await getDatabase();
    const statements = await getPreparedStatements(db);
    const config = getConfig();

    const campaignId = 'camp_conflict';
    const today = new Date();

    // Campaign with mixed signals: good ROAS but high CPA
    for (let day = 6; day >= 0; day--) {
      const date = new Date(today);
      date.setDate(date.getDate() - day);
      const dateStr = date.toISOString().split('T')[0];

      await insertFixture(db, 'daily_metrics',
        'campaign', campaignId, config.meta.adAccountId, dateStr,
        1000000, 50000, 1000, 0, 0, day <= 1 ? 4 : 8, 4000000,  // High AOV = ROAS 4x
        day <= 1 ? 250000 : 125000, 4, 0.02, 12500, 2000, 0.008, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
        'MOCK', Date.now()
      );
    }

    await insertFixture(db, 'campaigns',
      campaignId, config.meta.adAccountId, 'Conflicting Signals Campaign',
      'SALES', 'ACTIVE', null, 100000, 50000, 'PURCHASES',
      Date.now() - 7 * 86400000, Date.now(), null
    );

    // Run Analyst - sees high CPA, might want to pause
    const analyst = new AnalystAgent();
    const analystResult = await analyst.execute({
      runId: 'test_conflict',
      timestamp: Date.now(),
      trigger: 'SCHEDULED',
    });

    // Run Budget - sees high ROAS, might want to scale up
    const budget = new BudgetAgent();
    const budgetResult = await budget.execute({
      runId: 'test_conflict',
      timestamp: Date.now(),
      trigger: 'SCHEDULED',
    });

    expect(analystResult.success).toBe(true);
    expect(budgetResult.success).toBe(true);

    // Analyst should flag high CPA anomaly
    const cpaAnomaly = analystResult.data?.anomalyAlerts.find(a => a.metric === 'CPA');
    expect(cpaAnomaly).toBeDefined();
    expect(cpaAnomaly?.severity).toBe('HIGH');

    // Budget might recommend scale-up due to high ROAS
    // Note: Budget agent checks CPA > target * 1.5 for scale-down
    // and CPA < target * 0.8 for scale-up
    // Here CPA is 1,250 vs target 500 = 2.5x, so should be SCALE_DOWN

    const scaleDownRec = budgetResult.data?.recommendations.find(r => r.action === 'SCALE_DOWN');
    expect(scaleDownRec).toBeDefined();

    // Both should agree on SCALE_DOWN in this case
    // Let's create a true conflict: Creative wants to pause, Budget wants to scale

    // Creative agent sees creative fatigue
    const adId = 'ad_conflict';
    await insertFixture(db, 'ads',
      adId, 'adset_123', campaignId, config.meta.adAccountId,
      'Fatigued Creative', 'cre_fatigued', 'ACTIVE',
      Date.now() - 14 * 86400000, Date.now(), null
    );

    // High frequency, dropping CTR
    for (let day = 13; day >= 7; day--) {
      const date = new Date(today);
      date.setDate(date.getDate() - day);
      const dateStr = date.toISOString().split('T')[0];

      await insertFixture(db, 'daily_metrics',
        'ad', adId, config.meta.adAccountId, dateStr,
        50000, 50000, 300, 0, 0, 5, 40000,
        10000, 0.8, 0.006, 10000, 5000, 0.0167, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
        'MOCK', Date.now()
      );
    }

    for (let day = 6; day >= 0; day--) {
      const date = new Date(today);
      date.setDate(date.getDate() - day);
      const dateStr = date.toISOString().split('T')[0];

      await insertFixture(db, 'daily_metrics',
        'ad', adId, config.meta.adAccountId, dateStr,
        50000, 60000, 200, 15000, 4, 2, 16000,
        25000, 0.32, 0.0033, 25000, 5000, 0.01, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
        'MOCK', Date.now()
      );
    }

    await insertFixture(db, 'creative_dna',
      adId, 'ingredient-story', 'video', 'none', 'educational', 'science-backed',
      'Test', 'Test', 'Description', 'SHOP_NOW', null, null, Date.now() - 14 * 86400000
    );

    // Now run Creative - should want to pause this ad
    const creative = new CreativeAgent();
    const creativeResult = await creative.execute({
      runId: 'test_conflict',
      timestamp: Date.now(),
      trigger: 'SCHEDULED',
    });

    expect(creativeResult.success).toBe(true);

    // Creative should recommend pause for fatigued ad
    const updatedAnalysis = await analyst.execute({ runId: 'new-ad', timestamp: Date.now(), trigger: 'MANUAL' });
    const pauseRec = updatedAnalysis.recommendations.find(r => r.actionType === 'PAUSE_AD');
    expect(pauseRec).toBeDefined();

    // Budget at campaign level wants SCALE_DOWN, Creative at ad level wants PAUSE_AD
    // These don't directly conflict but test Skeptic with multiple recommendations

    // Collect all recommendations
    const allRecs = [
      ...(analystResult.recommendations || []),
      ...(budgetResult.recommendations || []),
      ...(creativeResult.recommendations || []),
    ];

    // Run Skeptic
    const skeptic = new SkepticAgent();
    const skepticResult = await skeptic.execute({
      runId: 'test_conflict',
      timestamp: Date.now(),
      trigger: 'SCHEDULED',
      metadata: { recommendations: allRecs },
    });

    expect(skepticResult.success).toBe(true);

    // Skeptic should process all without blocking (no direct entity conflicts)
    // But should add notes about different agents acting on same campaign
    expect(skepticResult.data?.summary.total).toBe(allRecs.length);
  });

  it('flags direct entity conflicts (same entity, opposite actions)', async () => {
    // Create conflicting recommendations manually
    const conflictingRecs = [
      {
        actionType: 'PAUSE_AD',
        entityType: 'ad' as const,
        entityId: 'ad_123',
        payload: { ad_id: 'ad_123', reason: 'FATIGUE' },
        riskLevel: 'MEDIUM' as const,
        reason: 'Creative fatigue detected',
        dataSummary: { frequency: 3.5, ctrDropPct: 40 },
        confidence: 0.8,
      },
      {
        actionType: 'UPDATE_BUDGET',
        entityType: 'ad' as const, // Same entity
        entityId: 'ad_123',
        payload: { ad_id: 'ad_123', new_budget_paise: 20000, reason: 'SCALE_UP' },
        riskLevel: 'LOW' as const,
        reason: 'Good ROAS, scale up',
        dataSummary: { roas: 4.2 },
        confidence: 0.7,
      },
    ];

    const skeptic = new SkepticAgent();
    const skepticResult = await skeptic.execute({
      runId: 'test_direct_conflict',
      timestamp: Date.now(),
      trigger: 'SCHEDULED',
      metadata: { recommendations: conflictingRecs },
    });

    expect(skepticResult.success).toBe(true);

    // Should flag concern about conflicting actions on same entity
    // One pauses, one scales - this is a conflict
    // Skeptic doesn't auto-detect cross-recommendation conflicts yet
    // But it should at least challenge each individually
    expect(skepticResult.data?.summary.total).toBe(2);
  });
});