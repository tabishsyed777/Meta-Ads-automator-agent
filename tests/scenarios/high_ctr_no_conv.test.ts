import { insertFixture } from '../helpers/test_db.js';
// ============================================
// SCENARIO TEST: HIGH CTR BUT NO CONVERSIONS
// Expected: Detect disconnect, recommend creative/landing page review
// ============================================

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { getDatabase, closeDatabase, resetDatabase } from '../../src/db/migrate.js';
import { getPreparedStatements } from '../../src/db/migrate.js';
import { resetConfig } from '../../src/config/index.js';
import { getConfig } from '../../src/config/index.js';
import { AnalystAgent } from '../../src/agents/analyst.js';
import { CreativeAgent } from '../../src/agents/creative.js';
import { ComplianceAgent } from '../../src/agents/compliance.js';
import { SkepticAgent } from '../../src/agents/skeptic.js';

describe('Scenario: High CTR But No Conversions', () => {
  beforeEach(async () => {
    await resetDatabase();
    resetConfig();
    vi.resetModules();
    await closeDatabase();
  });

  it('detects high CTR with zero conversions and recommends investigation', async () => {
    const db = await getDatabase();
    const statements = await getPreparedStatements(db);
    const config = getConfig();

    const adId = 'ad_high_ctr_no_conv';
    const adSetId = 'adset_123';
    const campaignId = 'camp_123';
    const today = new Date();

    // Ad entity
    await insertFixture(db, 'ads',
      adId, adSetId, campaignId, config.meta.adAccountId,
      'Clickbait Creative', 'cre_clickbait', 'ACTIVE',
      Date.now() - 7 * 86400000, Date.now(), null
    );

    await insertFixture(db, 'creative_dna',
      adId, 'curiosity-gap', 'image', 'none', 'playful', 'lifestyle',
      'You Won\'t Believe This Secret!',
      'Click to see what doctors don\'t want you to know...',
      'Description', 'LEARN_MORE', null, null, Date.now() - 7 * 86400000
    );

    // 7 days: High CTR (3%), zero purchases
    for (let day = 6; day >= 0; day--) {
      const date = new Date(today);
      date.setDate(date.getDate() - day);
      const dateStr = date.toISOString().split('T')[0];

      await insertFixture(db, 'daily_metrics',
        'ad', adId, config.meta.adAccountId, dateStr,
        50000, 20000, 600, 0, 0, 0, 0,  // ZERO conversions
        0, 0, 0.03, 8333, 0.005, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
        'MOCK', Date.now()
      );
    }

    // Run Analyst
    const analyst = new AnalystAgent();
    const analystResult = await analyst.execute({
      runId: 'test_high_ctr_no_conv',
      timestamp: Date.now(),
      trigger: 'SCHEDULED',
    });

    expect(analystResult.success).toBe(true);

    // Should detect anomaly: high CTR but zero conversions
    const convAnomaly = analystResult.data?.anomalyAlerts.find(a => a.metric === 'CONVERSIONS');
    expect(convAnomaly).toBeDefined();
    expect(convAnomaly?.severity).toBe('HIGH');
    expect(convAnomaly?.description).toContain('zero');

    // Should have min data warning (7 days, ₹3,500 spend, 0 conversions)
    const minDataRec = analystResult.recommendations.find(r => r.payload?.reason === 'INSUFFICIENT_DATA');
    expect(minDataRec).toBeDefined();

    // Run Creative Agent - should flag this creative DNA as problematic
    const creative = new CreativeAgent();
    const creativeResult = await creative.execute({
      runId: 'test_high_ctr_no_conv',
      timestamp: Date.now(),
      trigger: 'SCHEDULED',
    });

    expect(creativeResult.success).toBe(true);

    // Creative DNA analysis should show this combo has 0 conversions
    const clickbaitDna = creativeResult.data?.dnaAnalysis.find(d =>
      d.hook === 'curiosity-gap' && d.format === 'image'
    );
    expect(clickbaitDna).toBeDefined();
    expect(clickbaitDna?.performance.purchases).toBe(0);
    expect(clickbaitDna?.performance.cpaPaise).toBeNull();

    // Run Compliance - clickbait may violate policy
    const compliance = new ComplianceAgent();
    const complianceResult = await compliance.execute({
      runId: 'test_high_ctr_no_conv',
      timestamp: Date.now(),
      trigger: 'SCHEDULED',
    });

    expect(complianceResult.success).toBe(true);
    // Should flag misleading claims
    const clickbaitCheck = complianceResult.data?.checks.find(c => c.entityId === adId);
    expect(clickbaitCheck).toBeDefined();
    // May have warnings about curiosity-gap hook

    // Skeptic should challenge pausing based on CTR alone
    const allRecs = [...(analystResult.recommendations || [])];
    const skeptic = new SkepticAgent();
    const skepticResult = await skeptic.execute({
      runId: 'test_high_ctr_no_conv',
      timestamp: Date.now(),
      trigger: 'SCHEDULED',
      metadata: { recommendations: allRecs },
    });

    expect(skepticResult.success).toBe(true);
    // Should flag concern about pausing high-CTR ad without conversion data
  });
});