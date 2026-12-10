// ============================================
// UNIT TESTS - MINIMUM DATA GUARDS
// ============================================

import { describe, it, expect, beforeEach, vi } from 'vitest';

// Set test environment variables before any imports
process.env.MIN_SPEND_PAISE = '100000';
process.env.MIN_CONVERSIONS = '2';
process.env.MIN_DAYS = '3';
process.env.CAMPAIGN_CURRENCY = 'INR';
process.env.META_AD_ACCOUNT_ID = 'act_123456789';

describe('Minimum Data Guards', () => {
  let getDatabase: any;
  let resetDatabase: any;
  let checkMinData: any;
  let upsertDailyMetrics: any;

  beforeEach(async () => {
    vi.resetModules();
    const dbModule = await import('../../src/db/migrate.js');
    getDatabase = dbModule.getDatabase;
    resetDatabase = dbModule.resetDatabase;
    await resetDatabase();
    
    const guardsModule = await import('../../src/safety/guards.js');
    checkMinData = guardsModule.checkMinData;
    
    const testDbModule = await import('../helpers/test_db.js');
    upsertDailyMetrics = testDbModule.upsertDailyMetrics;
  });

  it('passes when all minimums met', async () => {
    const db = await getDatabase();

    // Insert 3 days of metrics with sufficient spend and conversions
    const today = new Date();
    for (let i = 2; i >= 0; i--) {
      const date = new Date(today);
      date.setDate(date.getDate() - i);
      const dateStr = date.toISOString().split('T')[0];

      await upsertDailyMetrics(db, {
        entity_type: 'campaign',
        entity_id: 'camp_123',
        account_id: 'act_123456789',
        date: dateStr,
        spend_paise: 50000,
        impressions: 10000,
        clicks: 200,
        reach: 8000,
        frequency: 1.25,
        purchases: 1,
        revenue_paise: 60000,
        leads: 0,
        add_to_carts: 0,
        initiates_checkout: 0,
        cpa_paise: 50000,
        roas: 1.2,
        ctr: 0.02,
        cpc_paise: 250,
        cpm_paise: 5000,
        cvr: 0.005,
        ctr_link_clicks: 0,
        outbound_clicks: 0,
        landing_page_views: 0,
        video_plays: 0,
        video_p25_watched: 0,
        video_p50_watched: 0,
        video_p75_watched: 0,
        video_p100_watched: 0,
        thruplays: 0,
        cost_per_thruplay_paise: null,
        data_source: 'MOCK',
        fetched_at: Date.now(),
      });
    }

    const result = await checkMinData('campaign', 'camp_123', 7);

    expect(result.passed).toBe(true);
    expect(result.reasons).toHaveLength(0);
    expect(result.metrics.spendPaise).toBe(150000);
    expect(result.metrics.conversions).toBe(3);
    expect(result.metrics.daysRunning).toBe(3);
  });

  it('fails on insufficient spend', async () => {
    const db = await getDatabase();

    const today = new Date();
    const dateStr = today.toISOString().split('T')[0];

    await upsertDailyMetrics(db, {
      entity_type: 'campaign',
      entity_id: 'camp_123',
      account_id: 'act_123456789',
      date: dateStr,
      spend_paise: 10000,
      impressions: 2000,
      clicks: 10,
      reach: 1500,
      frequency: 1.33,
      purchases: 0,
      revenue_paise: 0,
      leads: 0,
      add_to_carts: 0,
      initiates_checkout: 0,
      cpa_paise: null,
      roas: null,
      ctr: 0.005,
      cpc_paise: 1000,
      cpm_paise: 5000,
      cvr: 0,
      ctr_link_clicks: 0,
      outbound_clicks: 0,
      landing_page_views: 0,
      video_plays: 0,
      video_p25_watched: 0,
      video_p50_watched: 0,
      video_p75_watched: 0,
      video_p100_watched: 0,
      thruplays: 0,
      cost_per_thruplay_paise: null,
      data_source: 'MOCK',
      fetched_at: Date.now(),
    });

    const result = await checkMinData('campaign', 'camp_123', 7);

    expect(result.passed).toBe(false);
    expect(result.reasons.some(r => r.includes('Insufficient spend'))).toBe(true);
  });

  it('fails on insufficient conversions', async () => {
    const db = await getDatabase();

    const today = new Date();
    for (let i = 2; i >= 0; i--) {
      const date = new Date(today);
      date.setDate(date.getDate() - i);
      const dateStr = date.toISOString().split('T')[0];

      await upsertDailyMetrics(db, {
        entity_type: 'campaign',
        entity_id: 'camp_123',
        account_id: 'act_123456789',
        date: dateStr,
        spend_paise: 50000,
        impressions: 10000,
        clicks: 200,
        reach: 8000,
        frequency: 1.25,
        purchases: 0,
        revenue_paise: 0,
        leads: 0,
        add_to_carts: 0,
        initiates_checkout: 0,
        cpa_paise: null,
        roas: null,
        ctr: 0.02,
        cpc_paise: 250,
        cpm_paise: 5000,
        cvr: 0,
        ctr_link_clicks: 0,
        outbound_clicks: 0,
        landing_page_views: 0,
        video_plays: 0,
        video_p25_watched: 0,
        video_p50_watched: 0,
        video_p75_watched: 0,
        video_p100_watched: 0,
        thruplays: 0,
        cost_per_thruplay_paise: null,
        data_source: 'MOCK',
        fetched_at: Date.now(),
      });
    }

    const result = await checkMinData('campaign', 'camp_123', 7);

    expect(result.passed).toBe(false);
    expect(result.reasons.some(r => r.includes('Insufficient conversions'))).toBe(true);
  });

  it('fails on insufficient days', async () => {
    const db = await getDatabase();

    const today = new Date();
    const dateStr = today.toISOString().split('T')[0];

    await upsertDailyMetrics(db, {
      entity_type: 'campaign',
      entity_id: 'camp_123',
      account_id: 'act_123456789',
      date: dateStr,
      spend_paise: 200000,
      impressions: 40000,
      clicks: 500,
      reach: 30000,
      frequency: 1.33,
      purchases: 5,
      revenue_paise: 60000,
      leads: 0,
      add_to_carts: 0,
      initiates_checkout: 0,
      cpa_paise: 40000,
      roas: 0.3,
      ctr: 0.0125,
      cpc_paise: 400,
      cpm_paise: 5000,
      cvr: 0.01,
      ctr_link_clicks: 0,
      outbound_clicks: 0,
      landing_page_views: 0,
      video_plays: 0,
      video_p25_watched: 0,
      video_p50_watched: 0,
      video_p75_watched: 0,
      video_p100_watched: 0,
      thruplays: 0,
      cost_per_thruplay_paise: null,
      data_source: 'MOCK',
      fetched_at: Date.now(),
    });

    const result = await checkMinData('campaign', 'camp_123', 7);

    expect(result.passed).toBe(false);
    expect(result.reasons.some(r => r.includes('Insufficient days'))).toBe(true);
  });

  it('works for ad sets and ads too', async () => {
    const db = await getDatabase();

    const today = new Date();
    for (let i = 2; i >= 0; i--) {
      const date = new Date(today);
      date.setDate(date.getDate() - i);
      const dateStr = date.toISOString().split('T')[0];

      await upsertDailyMetrics(db, {
        entity_type: 'ad',
        entity_id: 'ad_123',
        account_id: 'act_123456789',
        date: dateStr,
        spend_paise: 50000,
        impressions: 10000,
        clicks: 200,
        reach: 8000,
        frequency: 1.25,
        purchases: 1,
        revenue_paise: 60000,
        leads: 0,
        add_to_carts: 0,
        initiates_checkout: 0,
        cpa_paise: 50000,
        roas: 1.2,
        ctr: 0.02,
        cpc_paise: 250,
        cpm_paise: 5000,
        cvr: 0.005,
        ctr_link_clicks: 0,
        outbound_clicks: 0,
        landing_page_views: 0,
        video_plays: 0,
        video_p25_watched: 0,
        video_p50_watched: 0,
        video_p75_watched: 0,
        video_p100_watched: 0,
        thruplays: 0,
        cost_per_thruplay_paise: null,
        data_source: 'MOCK',
        fetched_at: Date.now(),
      });
    }

    const result = await checkMinData('ad', 'ad_123', 7);

    expect(result.passed).toBe(true);
  });
});