import { insertFixture } from '../helpers/test_db.js';
// ============================================
// SCENARIO TEST: WINNING AD SHOWS FATIGUE
// Expected: Detect fatigue (frequency > 2.5, CTR drop > 30%), recommend pause
// ============================================

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { getDatabase, closeDatabase, resetDatabase } from '../../src/db/migrate.js';
import { getPreparedStatements } from '../../src/db/migrate.js';
import { resetConfig } from '../../src/config/index.js';
import { getConfig } from '../../src/config/index.js';
import { AnalystAgent } from '../../src/agents/analyst.js';
import { CreativeAgent } from '../../src/agents/creative.js';
import { SkepticAgent } from '../../src/agents/skeptic.js';

describe('Scenario: Winning Ad Shows Fatigue', () => {
  beforeEach(async () => {
    await resetDatabase();
    resetConfig();
    vi.resetModules();
    await closeDatabase();
  });

  it('detects creative fatigue and recommends pause', async () => {
    const db = await getDatabase();
    const statements = await getPreparedStatements(db);
    const config = getConfig();

    const adId = 'ad_winner_fatigued';
    const adSetId = 'adset_123';
    const campaignId = 'camp_123';
    const today = new Date();

    // Ad entity - was a winner
    await insertFixture(db, 'ads',
      adId, adSetId, campaignId, config.meta.adAccountId,
      'Winner - Video Ingredient Story', 'cre_winner', 'ACTIVE',
      Date.now() - 21 * 86400000, Date.now(), null
    );

    await insertFixture(db, 'creative_dna',
      adId, 'ingredient-story', 'video', 'none', 'educational', 'science-backed',
      'Why 20% Vitamin C Changes Everything',
      'Clinical-grade Vitamin C...',
      'Description', 'LEARN_MORE', null, null, Date.now() - 21 * 86400000
    );

    // Days 1-7: Strong performance (baseline)
    for (let day = 20; day >= 14; day--) {
      const date = new Date(today);
      date.setDate(date.getDate() - day);
      const dateStr = date.toISOString().split('T')[0];

      await insertFixture(db, 'daily_metrics',
        'ad', adId, config.meta.adAccountId, dateStr,
        80000, 40000, 1200, 0, 0, 20, 160000,
        40000, 2.0, 0.03, 6666, 2000, 0.0167, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
        'MOCK', Date.now()
      );
    }

    // Days 8-14: Performance declining
    for (let day = 13; day >= 7; day--) {
      const date = new Date(today);
      date.setDate(date.getDate() - day);
      const dateStr = date.toISOString().split('T')[0];

      const ctr = 0.03 - (13 - day) * 0.002; // CTR dropping from 3% to 1.6%
      const clicks = Math.round(40000 * ctr);
      const purchases = Math.max(5, Math.round(clicks * 0.015)); // CVR ~1.5%

      await insertFixture(db, 'daily_metrics',
        'ad', adId, config.meta.adAccountId, dateStr,
        80000, 40000, clicks, 0, 0, purchases, purchases * 8000,
        80000 / Math.max(purchases, 1), purchases * 8000 / 80000, ctr,
        80000 / Math.max(clicks, 1), 2000, clicks / purchases, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
        'MOCK', Date.now()
      );
    }

    // Days 15-21: Fatigued (high frequency, low CTR)
    for (let day = 6; day >= 0; day--) {
      const date = new Date(today);
      date.setDate(date.getDate() - day);
      const dateStr = date.toISOString().split('T')[0];

      await insertFixture(db, 'daily_metrics',
        'ad', adId, config.meta.adAccountId, dateStr,
        80000, 50000, 500, 12500, 4, 6, 48000,
        13333, 0.6, 0.01, 16000, 8000, 0.012, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
        'MOCK', Date.now()
      );
    }

    // Run Analyst
    const analyst = new AnalystAgent();
    const analystResult = await analyst.execute({
      runId: 'test_fatigue',
      timestamp: Date.now(),
      trigger: 'SCHEDULED',
    });

    expect(analystResult.success).toBe(true);

    // Should detect fatigue
    const fatigueAlert = analystResult.data?.fatigueAlerts.find(f => f.adId === adId);
    expect(fatigueAlert).toBeDefined();
    expect(fatigueAlert?.severity).toBe('SEVERE'); // frequency > 2.5 AND CTR drop > 30%
    expect(fatigueAlert?.frequency).toBeGreaterThan(2.5);
    expect(fatigueAlert?.ctrDropPct).toBeGreaterThan(30);

    // Should recommend pause
    const pauseRec = analystResult.recommendations.find(r => r.actionType === 'PAUSE_AD');
    expect(pauseRec).toBeDefined();
    expect(pauseRec?.entityId).toBe(adId);
    expect(pauseRec?.riskLevel).toBe('MEDIUM');

    // Run Creative Agent - should identify this DNA combo as fatigued
    const creative = new CreativeAgent();
    const creativeResult = await creative.execute({
      runId: 'test_fatigue',
      timestamp: Date.now(),
      trigger: 'SCHEDULED',
    });

    expect(creativeResult.success).toBe(true);

    const fatiguedDna = creativeResult.data?.dnaAnalysis.find(d =>
      d.hook === 'ingredient-story' && d.format === 'video'
    );
    expect(fatiguedDna).toBeDefined();
    expect(fatiguedDna?.performance.ctr).toBeLessThan(0.02); // Current CTR low

    // Run Skeptic - should verify sufficient data (21 days, good spend)
    const skeptic = new SkepticAgent();
    const skepticResult = await skeptic.execute({
      runId: 'test_fatigue',
      timestamp: Date.now(),
      trigger: 'SCHEDULED',
      metadata: { recommendations: analystResult.recommendations },
    });

    expect(skepticResult.success).toBe(true);
    // Should approve since 21 days data, sufficient spend
    expect(skepticResult.data?.approvedRecommendations.length).toBeGreaterThan(0);
  });
});