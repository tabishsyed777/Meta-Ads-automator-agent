// ============================================
// META API - HIGH-LEVEL WRAPPERS
// Combines client.ts with business logic
// ============================================

export * from './client.js';
export * from './types.js';

import {
  fetchCampaigns as _fetchCampaigns,
  fetchCampaignById as _fetchCampaignById,
  createCampaign as _createCampaign,
  updateCampaign as _updateCampaign,
  fetchAdSets as _fetchAdSets,
  fetchAdSetById as _fetchAdSetById,
  createAdSet as _createAdSet,
  fetchAds as _fetchAds,
  fetchAdById as _fetchAdById,
  createAd as _createAd,
  fetchCreatives as _fetchCreatives,
  createCreative as _createCreative,
  fetchInsights as _fetchInsights,
  fetchAccountInfo as _fetchAccountInfo,
  parseInsightPurchases,
  parseInsightLeads,
  getInsightCPA,
  getInsightROAS,
  MetaCampaign,
  MetaAdSet,
  MetaAd,
  MetaCreative,
  MetaInsightParams,
  MetaInsightRow,
  MetaAccountInfo,
  CreateCampaignParams,
  CreateAdSetParams,
  CreateAdParams,
  CreateCreativeParams,
} from './client.js';

import { getConfig } from '../config/index.js';
import { logger } from '../utils/logging.js';
import { CONSTANTS } from '../config/constants.js';
import { upsertDailyMetrics } from '../db/migrate.js';

// ============================================
// SYNC OPERATIONS (Read from Meta, write to local DB)
// ============================================

export interface SyncResult {
  campaigns: number;
  ad_sets: number;
  ads: number;
  creatives: number;
  errors: string[];
}

async function saveEntity(db: import('sqlite').Database, table: 'campaigns' | 'ad_sets' | 'ads', row: Record<string, unknown>) {
  const columns = Object.keys(row);
  const updates = columns.filter(key => key !== 'id').map(key => key + '=excluded.' + key);
  await db.run(`INSERT INTO ${table} (${columns.join(',')}) VALUES (${columns.map(() => '?').join(',')}) ON CONFLICT(id) DO UPDATE SET ${updates.join(',')}`, ...Object.values(row));
}

export async function syncAccountToLocal(): Promise<SyncResult> {
  const config = getConfig();
  const db = await import('../db/index.js').then(m => m.getDatabase());
  const statements = await import('../db/migrate.js').then(m => m.getPreparedStatements(db));

  const info = await _fetchAccountInfo();
  if (info.currency !== 'INR' || config.campaign.currency !== 'INR') throw new Error('This automator requires an INR ad account');
  const result: SyncResult = {
    campaigns: 0,
    ad_sets: 0,
    ads: 0,
    creatives: 0,
    errors: [],
  };

  try {
    // Sync campaigns
    const campaigns = await _fetchCampaigns();
    for (const c of campaigns) {
      try {
        await saveEntity(db, "campaigns", {
          id: c.id,
          account_id: config.meta.adAccountId,
          name: c.name,
          objective: c.objective,
          status: c.status,
          bid_strategy: c.bid_strategy,
          daily_budget_paise: c.daily_budget ? Number(c.daily_budget) : 0,
          lifetime_budget_paise: c.lifetime_budget ? Number(c.lifetime_budget) : null,
          target_cpa_paise: c.target_cpa ? Number(c.target_cpa) : null,
          target_roas: c.target_roas,
          optimization_goal: c.optimization_goal,
          special_ad_categories: JSON.stringify(c.special_ad_categories),
          created_at: new Date(c.created_time).getTime(),
          updated_at: new Date(c.updated_time).getTime(),
        });
        result.campaigns++;
      } catch (e) {
        result.errors.push(`Campaign ${c.id}: ${(e as Error).message}`);
      }
    }

    // Sync ad sets for each campaign
    for (const c of campaigns) {
      try {
        const adSets = await _fetchAdSets(c.id);
        for (const a of adSets) {
          try {
            await saveEntity(db, "ad_sets", {
              id: a.id,
              campaign_id: a.campaign_id,
              account_id: config.meta.adAccountId,
              name: a.name,
              targeting_spec: JSON.stringify(a.targeting),
              daily_budget_paise: a.daily_budget ? Number(a.daily_budget) : null,
              lifetime_budget_paise: a.lifetime_budget ? Number(a.lifetime_budget) : null,
              bid_amount_paise: a.bid_amount ? Number(a.bid_amount) : null,
              billing_event: a.billing_event,
              optimization_goal: a.optimization_goal,
              pacing_type: JSON.stringify(a.pacing_type),
              start_time: a.start_time ? new Date(a.start_time).getTime() : null,
              end_time: a.end_time ? new Date(a.end_time).getTime() : null,
              status: a.status,
              created_at: new Date(a.created_time).getTime(),
              updated_at: new Date(a.updated_time).getTime(),
            });
            result.ad_sets++;
          } catch (e) {
            result.errors.push(`AdSet ${a.id}: ${(e as Error).message}`);
          }
        }
      } catch (e) {
        result.errors.push(`AdSets for campaign ${c.id}: ${(e as Error).message}`);
      }
    }

    // Sync ads for each ad set
    const allAdSets = await _fetchAdSets();
    for (const a of allAdSets) {
      try {
        const ads = await _fetchAds(a.id);
        for (const ad of ads) {
          try {
            await saveEntity(db, "ads", {
              id: ad.id,
              ad_set_id: ad.adset_id,
              campaign_id: ad.campaign_id,
              account_id: config.meta.adAccountId,
              name: ad.name,
              creative_id: ad.creative?.id || null,
              creative_spec: null, // Would need separate fetch
              status: ad.status,
              created_at: new Date(ad.created_time).getTime(),
              updated_at: new Date(ad.updated_time).getTime(),
            });
            result.ads++;
          } catch (e) {
            result.errors.push(`Ad ${ad.id}: ${(e as Error).message}`);
          }
        }
      } catch (e) {
        result.errors.push(`Ads for ad set ${a.id}: ${(e as Error).message}`);
      }
    }

    // Sync creatives
    try {
      const creatives = await _fetchCreatives();
      // Creatives stored separately if needed
      result.creatives = creatives.length;
    } catch (e) {
      result.errors.push(`Creatives: ${(e as Error).message}`);
    }

    logger.info(result, 'Account sync completed');
    return result;
  } catch (error) {
    logger.error({ error: (error as Error).message }, 'Account sync failed');
    throw error;
  }
}

// ============================================
// METRICS SYNC
// ============================================

export interface MetricsSyncOptions {
  since?: string;       // YYYY-MM-DD
  until?: string;       // YYYY-MM-DD
  datePreset?: 'last_7d' | 'last_14d' | 'last_30d' | 'maximum';
  level?: 'campaign' | 'adset' | 'ad';
}

export async function syncMetrics(options: MetricsSyncOptions = {}): Promise<number> {
  const config = getConfig();
  const db = await import('../db/index.js').then(m => m.getDatabase());
  const statements = await import('../db/migrate.js').then(m => m.getPreparedStatements(db));

  const { since, until, datePreset = 'last_7d', level = 'ad' } = options;

  // Determine date range
  let timeRange: { since: string; until: string } | undefined;
  if (since && until) {
    timeRange = { since, until };
  }

  const fields = [
    'campaign_id', 'campaign_name', 'adset_id', 'adset_name', 'ad_id', 'ad_name',
    'date_start', 'date_stop', 'spend', 'impressions', 'clicks', 'reach',
    'frequency', 'actions', 'action_values', 'ctr', 'cpc', 'cpm',
    'cost_per_action_type', 'cost_per_thruplay',
    'video_play_actions', 'video_p25_watched_actions',
    'video_p50_watched_actions', 'video_p75_watched_actions',
    'video_p100_watched_actions', 'outbound_clicks',
    'unique_outbound_clicks',
    'cost_per_outbound_click', 'video_thruplay_watched_actions'
  ];

  const insights = await _fetchInsights({
    level,
    fields,
    time_range: timeRange,
    date_preset: datePreset,
    limit: CONSTANTS.MAX_PAGE_SIZE,
  });

  let synced = 0;
  const fetchedAt = Date.now();

  for (const insight of insights) {
    const entityId = insight.ad_id || insight.adset_id || insight.campaign_id;
    const entityType = insight.ad_id ? 'ad' : insight.adset_id ? 'ad_set' : 'campaign';

    if (!entityId) continue;

    const { purchases, revenue_paise } = parseInsightPurchases(insight);
    const leads = parseInsightLeads(insight);
    const cpa_paise = getInsightCPA(insight);
    const roas = getInsightROAS(insight);

    // Calculate additional metrics
    const impressions = parseInt(insight.impressions) || 0;
    const clicks = parseInt(insight.clicks) || 0;
    const spend = Number(insight.spend) * 100;
    if (!insight.spend || !Number.isFinite(spend) || spend < 0) throw new Error("Missing or invalid insights spend"); // paise
    const ctr = impressions > 0 ? clicks / impressions : 0;
    const cpc_paise = clicks > 0 ? Math.round(spend / clicks) : null;
    const cpm_paise = impressions > 0 ? Math.round((spend / impressions) * 1000) : null;
    const cvr = clicks > 0 && purchases > 0 ? purchases / clicks : null;

    try {
      await upsertDailyMetrics(db, {
        entity_type: entityType,
        entity_id: entityId,
        account_id: config.meta.adAccountId,
        date: insight.date_start,
        spend_paise: Math.round(spend),
        impressions,
        clicks,
        reach: parseInt(insight.reach) || 0,
        frequency: parseFloat(insight.frequency) || 0,
        purchases,
        revenue_paise,
        leads,
        add_to_carts: 0, // Would need separate parsing
        initiates_checkout: 0,
        cpa_paise,
        roas,
        ctr,
        cpc_paise,
        cpm_paise,
        cvr,
        ctr_link_clicks: null,
        outbound_clicks: parseInt(insight.outbound_clicks) || 0,
        landing_page_views: parseInt(insight.landing_page_views) || 0,
        video_plays: insight.video_play_actions?.[0] ? parseInt(insight.video_play_actions[0].value) : 0,
        video_p25_watched: insight.video_p25_watched_actions?.[0] ? parseInt(insight.video_p25_watched_actions[0].value) : 0,
        video_p50_watched: insight.video_p50_watched_actions?.[0] ? parseInt(insight.video_p50_watched_actions[0].value) : 0,
        video_p75_watched: insight.video_p75_watched_actions?.[0] ? parseInt(insight.video_p75_watched_actions[0].value) : 0,
        video_p100_watched: insight.video_p100_watched_actions?.[0] ? parseInt(insight.video_p100_watched_actions[0].value) : 0,
        thruplays: parseInt(insight.thruplay) || 0,
        cost_per_thruplay_paise: insight.cost_per_thruplay ? Math.round(parseFloat(insight.cost_per_thruplay) * 100) : null,
        data_source: 'API',
        fetched_at: fetchedAt,
      });
      synced++;
    } catch (e) {
      throw e;
    }
  }

  logger.info({ synced, level, datePreset }, 'Metrics sync completed');
  return synced;
}

// ============================================
// HIGH-LEVEL BUSINESS OPERATIONS
// ============================================

export interface LaunchCampaignParams {
  name: string;
  dailyBudgetPaise: number;
  targetCpaPaise: number;
  adSets: Array<{
    name: string;
    targeting: Record<string, unknown>;
    dailyBudgetPaise?: number;
    ads: Array<{
      name: string;
      creativeSpec: CreateCreativeParams;
      dna: {
        hook: string;
        format: string;
        offer: string;
        tone: string;
        angle: string;
      };
    }>;
  }>;
}

export async function launchFullCampaign(params: LaunchCampaignParams): Promise<{
  campaign: MetaCampaign;
  adSets: MetaAdSet[];
  ads: MetaAd[];
}> {
  const config = getConfig();

  // 1. Create campaign (PAUSED)
  const campaign = await _createCampaign({
    name: params.name,
    objective: config.campaign.objective,
    status: 'PAUSED',
    daily_budget: params.dailyBudgetPaise,
    target_cpa: params.targetCpaPaise,
    optimization_goal: config.campaign.optimizationGoal,
  });

  logger.info({ campaignId: campaign.id }, 'Campaign created');

  const adSets: MetaAdSet[] = [];
  const ads: MetaAd[] = [];

  // 2. Create ad sets and ads
  for (const adSetParam of params.adSets) {
    const adSet = await _createAdSet({
      campaign_id: campaign.id,
      name: adSetParam.name,
      targeting: adSetParam.targeting,
      daily_budget: params.dailyBudgetPaise ? undefined : adSetParam.dailyBudgetPaise,
      optimization_goal: config.campaign.optimizationGoal,
      status: 'PAUSED',
    });

    adSets.push(adSet);
    logger.info({ adSetId: adSet.id }, 'Ad set created');

    for (const adParam of adSetParam.ads) {
      // Create creative
      const creative = await _createCreative(adParam.creativeSpec);

      // Create ad
      const ad = await _createAd({
        adset_id: adSet.id,
        name: adParam.name,
        creative_id: creative.id,
        status: 'PAUSED',
      });

      ads.push(ad);
      logger.info({ adId: ad.id }, 'Ad created');

      // Store creative DNA
      const db = await import('../db/index.js').then(m => m.getDatabase());
      const statements = await import('../db/migrate.js').then(m => m.getPreparedStatements(db));
      await statements.creative_dna.upsert?.run({
        ad_id: ad.id,
        hook: adParam.dna.hook,
        format: adParam.dna.format,
        offer: adParam.dna.offer,
        tone: adParam.dna.tone,
        angle: adParam.dna.angle,
        headline: adParam.creativeSpec.title,
        primary_text: adParam.creativeSpec.body,
        call_to_action: adParam.creativeSpec.call_to_action_type,
        created_at: Date.now(),
      });
    }
  }

  return { campaign, adSets, ads };
}

// ============================================
// PAUSE / ACTIVATE HELPERS
// ============================================

export async function pauseEntity(entityType: 'campaign' | 'adset' | 'ad', entityId: string): Promise<void> {
  const updateMap = {
    campaign: () => _updateCampaign(entityId, { status: 'PAUSED' }),
    adset: () => updateAdSet(entityId, { status: 'PAUSED' }),
    ad: () => updateAd(entityId, { status: 'PAUSED' }),
  };

  await updateMap[entityType]();
  logger.info({ entityType, entityId }, 'Entity paused');
}

export async function activateEntity(entityType: 'campaign' | 'adset' | 'ad', entityId: string): Promise<void> {
  const updateMap = {
    campaign: () => _updateCampaign(entityId, { status: 'ACTIVE' }),
    adset: () => updateAdSet(entityId, { status: 'ACTIVE' }),
    ad: () => updateAd(entityId, { status: 'ACTIVE' }),
  };

  await updateMap[entityType]();
  logger.info({ entityType, entityId }, 'Entity activated');
}

// Need to add these to client.ts exports
export async function updateAdSet(adSetId: string, params: { status?: string; daily_budget?: number }): Promise<MetaAdSet> {
  return withRetry(async () => {
    const adSet = new (await import('facebook-nodejs-business-sdk')).AdSet(adSetId);
    await adSet.update([], {
      status: params.status,
      daily_budget: params.daily_budget ? String(params.daily_budget) : undefined,
    });
    const updated = await _fetchAdSetById(adSetId);
    if (!updated) throw new Error('Failed to read back updated ad set');
    return updated;
  }, `updateAdSet(${adSetId})`);
}

export async function updateAd(adId: string, params: { status?: string }): Promise<MetaAd> {
  return withRetry(async () => {
    const ad = new (await import('facebook-nodejs-business-sdk')).Ad(adId);
    await ad.update([], {
      status: params.status,
    });
    const updated = await _fetchAdById(adId);
    if (!updated) throw new Error('Failed to read back updated ad');
    return updated;
  }, `updateAd(${adId})`);
}

// Re-export withRetry for use above
import { withRetry } from './client.js';