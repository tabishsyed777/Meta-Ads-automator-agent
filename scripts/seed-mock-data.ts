// ============================================
// MOCK DATA SEEDING SCRIPT
// Creates realistic sample data for testing/development
// Run: npx tsx scripts/seed-mock-data.ts
// ============================================

import { getDatabase, closeDatabase } from '../src/db/migrate.js';
import { getConfig } from '../src/config/index.js';
import { logger } from '../src/utils/logging.js';
import { toAccountDate, subDays } from '../src/utils/dates.js';
import { CONSTANTS } from '../src/config/constants.js';

async function seedMockData(): Promise<void> {
  try {
    const config = getConfig();
    const db = await getDatabase();

    logger.info('Seeding mock data...');

    const accountId = config.meta.adAccountId;
    const now = Date.now();

    // ============================================
    // CAMPAIGNS
    // ============================================
    const campaigns = [
      {
        id: '23847654321',
        name: 'Acquisition - Cold Traffic',
        objective: 'SALES',
        status: 'ACTIVE',
        bid_strategy: 'LOWEST_COST_WITH_BID_CAP',
        daily_budget_paise: 100000, // ₹1,000
        target_cpa_paise: 50000, // ₹500
        optimization_goal: 'PURCHASES',
        created_at: now - 30 * 86400000,
        updated_at: now - 86400000,
      },
      {
        id: '23847654322',
        name: 'Retargeting - Warm Traffic',
        objective: 'SALES',
        status: 'ACTIVE',
        bid_strategy: 'COST_CAP',
        daily_budget_paise: 50000, // ₹500
        target_cpa_paise: 40000, // ₹400
        optimization_goal: 'PURCHASES',
        created_at: now - 30 * 86400000,
        updated_at: now - 86400000,
      },
      {
        id: '23847654323',
        name: 'LAL Expansion - 1% Purchasers',
        objective: 'SALES',
        status: 'ACTIVE',
        bid_strategy: 'LOWEST_COST_WITHOUT_CAP',
        daily_budget_paise: 50000, // ₹500
        target_cpa_paise: 50000, // ₹500
        optimization_goal: 'PURCHASES',
        created_at: now - 14 * 86400000,
        updated_at: now - 86400000,
      },
    ];

    for (const c of campaigns) {
      await db.run(`
        INSERT OR REPLACE INTO campaigns (id, account_id, name, objective, status, bid_strategy,
          daily_budget_paise, target_cpa_paise, optimization_goal, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `, c.id, accountId, c.name, c.objective, c.status, c.bid_strategy,
        c.daily_budget_paise, c.target_cpa_paise, c.optimization_goal, c.created_at, c.updated_at);
    }

    // ============================================
    // AD SETS
    // ============================================
    const adSets = [
      // Campaign 1 ad sets
      {
        id: '23847654401',
        campaign_id: '23847654321',
        name: 'Broad - Skincare Interests',
        targeting: JSON.stringify({
          geo_locations: { countries: ['IN'], location_types: ['home'] },
          age_min: 21,
          age_max: 40,
          genders: [1, 2],
          interests: [{ id: '6003139266461', name: 'Skin care' }],
        }),
        daily_budget_paise: 50000,
        optimization_goal: 'PURCHASES',
        pacing_type: JSON.stringify(['standard']),
        status: 'ACTIVE',
        created_at: now - 30 * 86400000,
        updated_at: now - 86400000,
      },
      {
        id: '23847654402',
        campaign_id: '23847654321',
        name: 'LAL 1% - Purchasers 180d',
        targeting: JSON.stringify({
          geo_locations: { countries: ['IN'], location_types: ['home'] },
          age_min: 21,
          age_max: 40,
          genders: [1, 2],
          custom_audiences: [{ id: 'LAL_PURCHASERS_1PCT_180D' }],
        }),
        daily_budget_paise: 50000,
        optimization_goal: 'PURCHASES',
        pacing_type: JSON.stringify(['standard']),
        status: 'ACTIVE',
        created_at: now - 30 * 86400000,
        updated_at: now - 86400000,
      },
      // Campaign 2 ad sets
      {
        id: '23847654403',
        campaign_id: '23847654322',
        name: 'Website Visitors 30d (excl. purchasers)',
        targeting: JSON.stringify({
          geo_locations: { countries: ['IN'], location_types: ['home'] },
          age_min: 21,
          age_max: 40,
          genders: [1, 2],
          custom_audiences: [{ id: 'WEB_VISITORS_30D' }],
          excluded_custom_audiences: [{ id: 'PURCHASERS_180D' }],
        }),
        daily_budget_paise: 30000,
        optimization_goal: 'PURCHASES',
        pacing_type: JSON.stringify(['standard']),
        status: 'ACTIVE',
        created_at: now - 30 * 86400000,
        updated_at: now - 86400000,
      },
      {
        id: '23847654404',
        campaign_id: '23847654322',
        name: 'High Intent - Add to Cart 7d',
        targeting: JSON.stringify({
          geo_locations: { countries: ['IN'], location_types: ['home'] },
          age_min: 21,
          age_max: 40,
          genders: [1, 2],
          custom_audiences: [{ id: 'ADD_TO_CART_7D' }, { id: 'INITIATE_CHECKOUT_7D' }],
          excluded_custom_audiences: [{ id: 'PURCHASERS_180D' }],
        }),
        daily_budget_paise: 20000,
        optimization_goal: 'PURCHASES',
        pacing_type: JSON.stringify(['standard']),
        status: 'ACTIVE',
        created_at: now - 30 * 86400000,
        updated_at: now - 86400000,
      },
      // Campaign 3 ad sets
      {
        id: '23847654405',
        campaign_id: '23847654323',
        name: 'LAL 1% - High Value Purchasers',
        targeting: JSON.stringify({
          geo_locations: { countries: ['IN'], location_types: ['home'] },
          age_min: 21,
          age_max: 40,
          genders: [1, 2],
          custom_audiences: [{ id: 'LAL_HIGH_VALUE_PURCHASERS_1PCT' }],
        }),
        daily_budget_paise: 50000,
        optimization_goal: 'PURCHASES',
        pacing_type: JSON.stringify(['standard']),
        status: 'ACTIVE',
        created_at: now - 14 * 86400000,
        updated_at: now - 86400000,
      },
    ];

    for (const a of adSets) {
      await db.run(`
        INSERT OR REPLACE INTO ad_sets (id, campaign_id, account_id, name, targeting_spec,
          daily_budget_paise, optimization_goal, pacing_type, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `, a.id, a.campaign_id, accountId, a.name, a.targeting,
        a.daily_budget_paise, a.optimization_goal, a.pacing_type, a.status, a.created_at, a.updated_at);
    }

    // ============================================
    // ADS
    // ============================================
    const ads = [
      // Ad Set 1 ads
      { id: '23847654501', ad_set_id: '23847654401', campaign_id: '23847654321', name: 'Video - Ingredient Story', creative_id: 'cre_001', status: 'ACTIVE', hook: 'ingredient-story', format: 'video', offer: 'none', tone: 'educational', angle: 'science-backed' },
      { id: '23847654502', ad_set_id: '23847654401', campaign_id: '23847654321', name: 'Carousel - Problem/Solution', creative_id: 'cre_002', status: 'ACTIVE', hook: 'problem-agitation', format: 'carousel', offer: 'none', tone: 'emotional', angle: 'problem-solution' },
      { id: '23847654503', ad_set_id: '23847654401', campaign_id: '23847654321', name: 'Static - Before/After', creative_id: 'cre_003', status: 'ACTIVE', hook: 'before-after', format: 'image', offer: 'none', tone: 'emotional', angle: 'results-focused' },
      // Ad Set 2 ads
      { id: '23847654504', ad_set_id: '23847654402', campaign_id: '23847654321', name: 'Video - Social Proof', creative_id: 'cre_004', status: 'ACTIVE', hook: 'social-proof', format: 'video', offer: 'none', tone: 'trust-building', angle: 'results-focused' },
      { id: '23847654505', ad_set_id: '23847654402', campaign_id: '23847654321', name: 'Static - Bundle Offer', creative_id: 'cre_005', status: 'ACTIVE', hook: 'urgency-scarcity', format: 'image', offer: 'bundle-savings', tone: 'playful', angle: 'value-bundle' },
      // Ad Set 3 ads
      { id: '23847654506', ad_set_id: '23847654403', campaign_id: '23847654322', name: 'Carousel - Product Benefits', creative_id: 'cre_006', status: 'ACTIVE', hook: 'education-value', format: 'carousel', offer: 'none', tone: 'educational', angle: 'ingredient-focused' },
      { id: '23847654507', ad_set_id: '23847654403', campaign_id: '23847654322', name: 'Static - Limited Offer', creative_id: 'cre_007', status: 'ACTIVE', hook: 'urgency-scarcity', format: 'image', offer: 'percentage-discount', tone: 'urgent', angle: 'value-bundle' },
      // Ad Set 4 ads
      { id: '23847654508', ad_set_id: '23847654404', campaign_id: '23847654322', name: 'Static - Free Shipping', creative_id: 'cre_008', status: 'ACTIVE', hook: 'urgency-scarcity', format: 'image', offer: 'free-shipping', tone: 'playful', angle: 'value-bundle' },
      { id: '23847654509', ad_set_id: '23847654404', campaign_id: '23847654322', name: 'Video - Founder Story', creative_id: 'cre_009', status: 'ACTIVE', hook: 'founder-story', format: 'video', offer: 'none', tone: 'emotional', angle: 'founder-story' },
      // Ad Set 5 ads
      { id: '23847654510', ad_set_id: '23847654405', campaign_id: '23847654323', name: 'Reel - Clean Beauty', creative_id: 'cre_010', status: 'ACTIVE', hook: 'curiosity-gap', format: 'reel', offer: 'none', tone: 'trust-building', angle: 'clean-beauty' },
      { id: '23847654511', ad_set_id: '23847654405', campaign_id: '23847654323', name: 'Static - Dermatologist Rec', creative_id: 'cre_011', status: 'ACTIVE', hook: 'authority-expert', format: 'image', offer: 'none', tone: 'trust-building', angle: 'dermatologist-recommended' },
    ];

    for (const ad of ads) {
      const { hook, format, offer, tone, angle, ...adData } = ad;
      await db.run(`
        INSERT OR REPLACE INTO ads (id, ad_set_id, campaign_id, account_id, name, creative_id, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `, adData.id, adData.ad_set_id, adData.campaign_id, accountId, adData.name, adData.creative_id, adData.status, now - 30 * 86400000, now - 86400000);

      // Creative DNA
      await db.run(`
        INSERT OR REPLACE INTO creative_dna (ad_id, hook, format, offer, tone, angle, headline, primary_text, description, call_to_action, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
        adData.id, hook, format, offer, tone, angle,
        `Headline for ${adData.name}`,
        `Primary text for ${adData.name}`,
        `Description for ${adData.name}`,
        'SHOP_NOW',
        now - 30 * 86400000
      );
    }

    // ============================================
    // DAILY METRICS (Last 30 days)
    // ============================================
    logger.info('Generating daily metrics...');

    const allEntities = [
      // Campaigns
      ...campaigns.map(c => ({ type: 'campaign', id: c.id, name: c.name, baseSpend: c.daily_budget_paise, baseCPA: c.target_cpa_paise })),
      // Ad Sets
      ...adSets.map(a => ({ type: 'ad_set', id: a.id, name: a.name, baseSpend: a.daily_budget_paise || 0, baseCPA: 50000 })),
      // Ads
      ...ads.map(a => ({ type: 'ad', id: a.id, name: a.name, baseSpend: 10000, baseCPA: 50000 })),
    ];

    for (let day = 29; day >= 0; day--) {
      const date = toAccountDate(subDays(new Date(), day));

      for (const entity of allEntities) {
        // Simulate realistic metrics with some variance
        const spendVariance = 0.7 + Math.random() * 0.6; // 70%-130%
        const dailySpend = Math.round(entity.baseSpend * spendVariance);

        // Simulate performance trends
        let cpaMultiplier = 1;
        if (entity.type === 'ad') {
          const adIndex = ads.findIndex(ad => ad.id === entity.id);
          if (adIndex === 0) cpaMultiplier = 0.7; // Best performer
          else if (adIndex === 2) cpaMultiplier = 1.5; // Fatigued
          else if (adIndex === 10) cpaMultiplier = 0.8; // New creative
        }

        const cpa = Math.round(entity.baseCPA * cpaMultiplier * (0.9 + Math.random() * 0.2));
        const purchases = cpa > 0 ? Math.round(dailySpend / cpa) : 0;
        const revenue = Math.round(purchases * cpa * (1.5 + Math.random())); // ROAS 1.5-2.5x
        const impressions = Math.round(dailySpend / 50000 * 10000 * (0.8 + Math.random() * 0.4)); // CPM ~₹500
        const clicks = Math.round(impressions * (0.005 + Math.random() * 0.015)); // CTR 0.5-2%
        const reach = Math.round(impressions / (1.2 + Math.random() * 0.8));
        const frequency = impressions / reach;

        const ctr = clicks / impressions;
        const cpc = clicks > 0 ? Math.round(dailySpend / clicks) : 0;
        const cpm = impressions > 0 ? Math.round(dailySpend / impressions * 1000) : 0;
        const cvr = clicks > 0 ? purchases / clicks : 0;
        const roas = dailySpend > 0 ? revenue / dailySpend : 0;

        await db.run(`
          INSERT OR REPLACE INTO daily_metrics (entity_type, entity_id, account_id, date,
            spend_paise, impressions, clicks, reach, frequency, purchases, revenue_paise,
            cpa_paise, roas, ctr, cpc_paise, cpm_paise, cvr, data_source, fetched_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'MOCK', ?)
        `,
          entity.type, entity.id, accountId, date,
          dailySpend, impressions, clicks, reach, frequency, purchases, revenue,
          cpa, roas, ctr, cpc, cpm, cvr, now
        );
      }
    }

    // ============================================
    // HYPOTHESIS LOG
    // ============================================
    const hypotheses = [
      {
        hypothesis: 'Video hooks beat static images for cold audience acquisition',
        test_type: 'CREATIVE',
        variant_a_id: '23847654501', // Video - Ingredient Story
        variant_b_id: '23847654503', // Static - Before/After
        metric: 'CPA',
        result: 'A_WON',
        confidence: 0.85,
        lesson: 'Video format with ingredient storytelling reduces CPA by 30% vs static for cold traffic',
        spend_a_paise: 1500000,
        spend_b_paise: 1200000,
        conversions_a: 35,
        conversions_b: 20,
        status: 'CONCLUDED',
        created_at: now - 20 * 86400000,
        concluded_at: now - 5 * 86400000,
      },
      {
        hypothesis: 'Bundle offer increases AOV and improves ROAS despite higher CPA',
        test_type: 'OFFER',
        variant_a_id: '23847654505', // Static - Bundle Offer
        variant_b_id: '23847654504', // Video - Social Proof (no offer)
        metric: 'ROAS',
        result: 'A_WON',
        confidence: 0.75,
        lesson: '2-bottle bundle at 25% off increases AOV from ₹1,200 to ₹1,800, net ROAS +0.3x',
        spend_a_paise: 800000,
        spend_b_paise: 800000,
        conversions_a: 18,
        conversions_b: 22,
        status: 'CONCLUDED',
        created_at: now - 15 * 86400000,
        concluded_at: now - 3 * 86400000,
      },
      {
        hypothesis: 'Problem-agitation hook outperforms social proof for pain-aware audience',
        test_type: 'CREATIVE',
        variant_a_id: '23847654502', // Carousel - Problem/Solution
        variant_b_id: '23847654504', // Video - Social Proof
        metric: 'CTR',
        result: null,
        confidence: null,
        lesson: null,
        spend_a_paise: 400000,
        spend_b_paise: 400000,
        conversions_a: 8,
        conversions_b: 6,
        status: 'RUNNING',
        created_at: now - 5 * 86400000,
      },
    ];

    for (const h of hypotheses) {
      await db.run(`
        INSERT OR REPLACE INTO hypothesis_log (hypothesis, test_type, variant_a_id, variant_b_id, metric, result, confidence, lesson, spend_a_paise, spend_b_paise, conversions_a, conversions_b, status, created_at, concluded_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `, h.hypothesis, h.test_type, h.variant_a_id, h.variant_b_id, h.metric,
        h.result, h.confidence, h.lesson, h.spend_a_paise, h.spend_b_paise,
        h.conversions_a, h.conversions_b, h.status, h.created_at, h.concluded_at || null);
    }

    // ============================================
    // SPEND CAPS (Current period)
    // ============================================
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const todayStart = today.getTime();
    const todayEnd = todayStart + 86400000;
    const monthStart = new Date(today.getFullYear(), today.getMonth(), 1).getTime();
    const monthEnd = new Date(today.getFullYear(), today.getMonth() + 1, 1).getTime();

    // Calculate current spend from metrics
    const todaySpend = await db.get('SELECT SUM(spend_paise) as total FROM daily_metrics WHERE entity_type = "campaign" AND date = ?', toAccountDate(new Date())) as { total: number } || { total: 0 };
    const monthSpend = await db.get('SELECT SUM(spend_paise) as total FROM daily_metrics WHERE entity_type = "campaign" AND date >= ? AND date <= ?',
      toAccountDate(new Date(monthStart)), toAccountDate(new Date())
    ) as { total: number } || { total: 0 };

    await db.run(`
      INSERT OR REPLACE INTO spend_caps (scope, entity_id, limit_paise, current_spend_paise, period_start, period_end, is_active, alert_threshold_pct, hard_stop, created_at, updated_at)
      VALUES ('daily', NULL, ?, ?, ?, ?, 1, 80, 1, ?, ?)
    `, config.safety.dailySpendCapPaise, todaySpend.total || 0, todayStart, todayEnd, now, now);

    await db.run(`
      INSERT OR REPLACE INTO spend_caps (scope, entity_id, limit_paise, current_spend_paise, period_start, period_end, is_active, alert_threshold_pct, hard_stop, created_at, updated_at)
      VALUES ('monthly', NULL, ?, ?, ?, ?, 1, 80, 1, ?, ?)
    `, config.safety.monthlySpendCapPaise, monthSpend.total || 0, monthStart, monthEnd, now, now);

    logger.info('Mock data seeding complete!');
    logger.info({ campaigns: campaigns.length, adSets: adSets.length, ads: ads.length, hypotheses: hypotheses.length }, 'Summary');

    await closeDatabase();
  } catch (error) {
    logger.error({ error: (error as Error).message, stack: (error as Error).stack }, 'Mock data seeding failed');
    await closeDatabase();
    process.exit(1);
  }
}

seedMockData();