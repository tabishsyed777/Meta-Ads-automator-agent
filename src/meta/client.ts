import { FacebookAdsApi, AdAccount, Campaign, AdSet, Ad, AdCreative } from 'facebook-nodejs-business-sdk';
import { getConfig } from '../config/index.js';
import { assertKillSwitchInactive, canWrite } from '../safety/guards.js';
import { CONSTANTS } from '../config/constants.js';
import { logger } from '../utils/logging.js';

// Initialize the SDK
let apiInstance: FacebookAdsApi | null = null;

export function getMetaApi(): FacebookAdsApi {
  if (!apiInstance) {
    const config = getConfig();
    apiInstance = FacebookAdsApi.init(config.meta.accessToken);
    logger.info({ version: config.meta.apiVersion }, 'Meta API initialized');
  }
  return apiInstance;
}

export function getAdAccount(): AdAccount {
  const config = getConfig();
  getMetaApi();
  return new AdAccount(config.meta.adAccountId);
}

// ============================================
// TYPED WRAPPERS FOR MARKETING API
// ============================================

export interface MetaCampaign {
  id: string;
  account_id: string;
  name: string;
  objective: string;
  status: string;
  bid_strategy: string | null;
  daily_budget: string | null;        // String from API
  lifetime_budget: string | null;
  target_cpa: string | null;          // String from API
  target_roas: number | null;
  optimization_goal: string | null;
  special_ad_categories: string[];
  created_time: string;               // ISO string
  updated_time: string;
}

export interface MetaAdSet {
  id: string;
  campaign_id: string;
  account_id: string;
  name: string;
  targeting: Record<string, unknown>;
  daily_budget: string | null;
  lifetime_budget: string | null;
  bid_amount: string | null;
  billing_event: string | null;
  optimization_goal: string | null;
  pacing_type: string[];
  start_time: string | null;
  end_time: string | null;
  status: string;
  created_time: string;
  updated_time: string;
}

export interface MetaAd {
  id: string;
  adset_id: string;
  campaign_id: string;
  account_id: string;
  name: string;
  creative: { id: string } | null;
  status: string;
  created_time: string;
  updated_time: string;
}

export interface MetaCreative {
  id: string;
  account_id: string;
  name: string;
  title: string | null;
  body: string | null;
  image_hash: string | null;
  video_id: string | null;
  object_story_spec: Record<string, unknown> | null;
  asset_feed_spec: Record<string, unknown> | null;
  created_time: string;
}

export interface MetaInsightParams {
  level: 'campaign' | 'adset' | 'ad';
  fields: string[];
  breakdowns?: string[];
  time_range?: { since: string; until: string };
  date_preset?: string;
  limit?: number;
  filtering?: Array<{ field: string; operator: string; value: string | string[] }>;
}

export interface MetaInsightRow {
  campaign_id?: string;
  campaign_name?: string;
  adset_id?: string;
  adset_name?: string;
  ad_id?: string;
  ad_name?: string;
  date_start: string;
  date_stop: string;
  spend: string;
  impressions: string;
  clicks: string;
  reach: string;
  frequency: string;
  actions: Array<{ action_type: string; value: string }>;
  action_values: Array<{ action_type: string; value: string }>;
  ctr: string;
  cpc: string;
  cpm: string;
  cost_per_action_type: Array<{ action_type: string; value: string }>;
  cost_per_thruplay: string;
  video_play_actions: Array<{ action_type: string; value: string }>;
  video_p25_watched_actions: Array<{ action_type: string; value: string }>;
  video_p50_watched_actions: Array<{ action_type: string; value: string }>;
  video_p75_watched_actions: Array<{ action_type: string; value: string }>;
  video_p100_watched_actions: Array<{ action_type: string; value: string }>;
  outbound_clicks: string;
  landing_page_views: string;
  unique_outbound_clicks: string;
  cost_per_outbound_click: string;
  thruplay: string;
}

// ============================================
// RATE LIMITING & RETRY
// ============================================

interface RateLimitState {
  callsThisHour: number;
  callsThisSecond: number;
  hourWindowStart: number;
  secondWindowStart: number;
}

export const rateLimitState: RateLimitState = {
  callsThisHour: 0,
  callsThisSecond: 0,
  hourWindowStart: Date.now(),
  secondWindowStart: Date.now(),
};

export async function checkRateLimit(): Promise<void> {
  const now = Date.now();

  // Reset hour window
  if (now - rateLimitState.hourWindowStart >= 3600000) {
    rateLimitState.callsThisHour = 0;
    rateLimitState.hourWindowStart = now;
  }

  // Reset second window
  if (now - rateLimitState.secondWindowStart >= 1000) {
    rateLimitState.callsThisSecond = 0;
    rateLimitState.secondWindowStart = now;
  }

  // Check limits
  if (rateLimitState.callsThisHour >= CONSTANTS.META_RATE_LIMIT_CALLS_PER_HOUR) {
    const waitMs = 3600000 - (now - rateLimitState.hourWindowStart);
    logger.warn({ waitMs }, 'Hourly rate limit reached, waiting');
    await new Promise(resolve => setTimeout(resolve, waitMs));
  }

  if (rateLimitState.callsThisSecond >= CONSTANTS.META_RATE_LIMIT_CALLS_PER_SECOND) {
    const waitMs = 1000 - (now - rateLimitState.secondWindowStart);
    await new Promise(resolve => setTimeout(resolve, waitMs));
  }

  rateLimitState.callsThisHour++;
  rateLimitState.callsThisSecond++;
}

export async function withRetry<T>(
  operation: () => Promise<T>,
  context: string,
  maxRetries: number = CONSTANTS.MAX_RETRIES
): Promise<T> {
  let lastError: Error | null = null;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      if (/^(create|update)/.test(context)) {
        if (!canWrite()) throw new Error('Mode forbids Meta writes');
        assertKillSwitchInactive();
      }
      await checkRateLimit();
      return await operation();
    } catch (error) {
      lastError = error as Error;

      // Check if it's a rate limit error
      const isRateLimit = error instanceof Error &&
        (error.message.includes('rate limit') ||
         error.message.includes('API rate limit') ||
         error.message.includes('Too Many Requests') ||
         (error as any).code === 4 ||
         (error as any).code === 17);

      // Check if it's a token error
      const isTokenError = error instanceof Error &&
        (error.message.includes('access token') ||
         error.message.includes('OAuthException') ||
         (error as any).code === 190 ||
         (error as any).code === 102);

      if (isTokenError) {
        logger.error({ error: error.message }, 'Token error - may need refresh');
        throw error; // Don't retry token errors
      }

      if (attempt < maxRetries && (isRateLimit || attempt < maxRetries - 1)) {
        const delay = Math.min(
          CONSTANTS.BASE_RETRY_DELAY_MS * Math.pow(2, attempt),
          CONSTANTS.MAX_RETRY_DELAY_MS
        );
        logger.warn({ context, attempt: attempt + 1, delay, error: lastError.message }, 'Retrying API call');
        await new Promise(resolve => setTimeout(resolve, delay));
      } else {
        throw error;
      }
    }
  }

  throw lastError;
}

// ============================================
// CAMPAIGN OPERATIONS
// ============================================

async function allPages(cursor: any): Promise<any[]> {
  const rows = [...cursor];
  while (cursor.hasNext()) {
    cursor = await cursor.next();
    rows.push(...cursor);
  }
  return rows;
}

export async function fetchCampaigns(fields?: string[]): Promise<MetaCampaign[]> {
  const defaultFields = [
    'id', 'account_id', 'name', 'objective', 'status', 'bid_strategy',
    'daily_budget', 'lifetime_budget', 'special_ad_categories',
    'created_time', 'updated_time'
  ];

  return withRetry(async () => {
    const account = getAdAccount();
    const campaigns = await account.getCampaigns(
      fields || defaultFields,
      { limit: CONSTANTS.DEFAULT_PAGE_SIZE }
    );

    return (await allPages(campaigns)).map((c: any) => ({
      id: c.id,
      account_id: c.account_id,
      name: c.name,
      objective: c.objective,
      status: c.status,
      bid_strategy: c.bid_strategy,
      daily_budget: c.daily_budget,
      lifetime_budget: c.lifetime_budget,
      target_cpa: c.target_cpa,
      target_roas: c.target_roas ? parseFloat(c.target_roas) : null,
      optimization_goal: c.optimization_goal,
      special_ad_categories: c.special_ad_categories || [],
      created_time: c.created_time,
      updated_time: c.updated_time,
    }));
  }, 'fetchCampaigns');
}

export async function fetchCampaignById(campaignId: string, fields?: string[]): Promise<MetaCampaign | null> {
  const defaultFields = [
    'id', 'account_id', 'name', 'objective', 'status', 'bid_strategy',
    'daily_budget', 'lifetime_budget', 'special_ad_categories',
    'created_time', 'updated_time'
  ];

  return withRetry(async () => {
    const campaign = new Campaign(campaignId);
    const data = await campaign.read(fields || defaultFields);

    return {
      id: data.id,
      account_id: data.account_id,
      name: data.name,
      objective: data.objective,
      status: data.status,
      bid_strategy: data.bid_strategy,
      daily_budget: data.daily_budget,
      lifetime_budget: data.lifetime_budget,
      target_cpa: data.target_cpa,
      target_roas: data.target_roas ? parseFloat(data.target_roas) : null,
      optimization_goal: data.optimization_goal,
      special_ad_categories: data.special_ad_categories || [],
      created_time: data.created_time,
      updated_time: data.updated_time,
    };
  }, `fetchCampaignById(${campaignId})`);
}

export interface CreateCampaignParams {
  name: string;
  objective: string;
  status?: 'ACTIVE' | 'PAUSED';
  daily_budget?: number;        // In paise
  lifetime_budget?: number;     // In paise
  bid_strategy?: string;
  target_cpa?: number;          // In paise
  target_roas?: number;
  optimization_goal?: string;
  special_ad_categories?: string[];
}

export async function createCampaign(params: CreateCampaignParams): Promise<MetaCampaign> {
  return withRetry(async () => {
    const account = getAdAccount();
    const campaign = await account.createCampaign([], {
      name: params.name,
      objective: params.objective && (params.objective.startsWith('OUTCOME_') ? params.objective : 'OUTCOME_' + params.objective),
      status: 'PAUSED', // ALWAYS create as PAUSED
      daily_budget: params.daily_budget ? String(params.daily_budget) : undefined,
      lifetime_budget: params.lifetime_budget ? String(params.lifetime_budget) : undefined,
      bid_strategy: params.bid_strategy,
      special_ad_categories: params.special_ad_categories || [],
    });

    // Read back the created campaign
    const created = await fetchCampaignById(campaign.id);
    if (!created) throw new Error('Failed to read back created campaign');
    return created;
  }, `createCampaign(${params.name})`, 0);
}

export async function updateCampaign(campaignId: string, params: Partial<CreateCampaignParams>): Promise<MetaCampaign> {
  return withRetry(async () => {
    const campaign = new Campaign(campaignId);
    await campaign.update([], {
      name: params.name,
      status: params.status,
      daily_budget: params.daily_budget ? String(params.daily_budget) : undefined,
      lifetime_budget: params.lifetime_budget ? String(params.lifetime_budget) : undefined,
      bid_strategy: params.bid_strategy,
    });

    const updated = await fetchCampaignById(campaignId);
    if (!updated) throw new Error('Failed to read back updated campaign');
    return updated;
  }, `updateCampaign(${campaignId})`);
}

// ============================================
// AD SET OPERATIONS
// ============================================

export async function fetchAdSets(campaignId?: string, fields?: string[]): Promise<MetaAdSet[]> {
  const defaultFields = [
    'id', 'account_id', 'campaign_id', 'name', 'targeting',
    'daily_budget', 'lifetime_budget', 'bid_amount',
    'billing_event', 'optimization_goal', 'pacing_type',
    'start_time', 'end_time', 'status',
    'created_time', 'updated_time'
  ];

  return withRetry(async () => {
    const account = getAdAccount();
    const params: Record<string, unknown> = { limit: CONSTANTS.DEFAULT_PAGE_SIZE };
    

    const adSets = await (campaignId ? new Campaign(campaignId) : account).getAdSets(fields || defaultFields, params);

    return (await allPages(adSets)).map((adSet: any) => ({
      id: adSet.id,
      campaign_id: adSet.campaign_id,
      account_id: adSet.account_id,
      name: adSet.name,
      targeting: adSet.targeting || {},
      daily_budget: adSet.daily_budget,
      lifetime_budget: adSet.lifetime_budget,
      bid_amount: adSet.bid_amount,
      billing_event: adSet.billing_event,
      optimization_goal: adSet.optimization_goal,
      pacing_type: adSet.pacing_type || [],
      start_time: adSet.start_time,
      end_time: adSet.end_time,
      status: adSet.status,
      created_time: adSet.created_time,
      updated_time: adSet.updated_time,
    }));
  }, 'fetchAdSets');
}

export interface CreateAdSetParams {
  campaign_id: string;
  name: string;
  targeting: Record<string, unknown>;
  daily_budget?: number;
  lifetime_budget?: number;
  bid_amount?: number;
  billing_event?: string;
  optimization_goal?: string;
  pacing_type?: string[];
  start_time?: number;  // Unix timestamp
  end_time?: number;
  status?: 'ACTIVE' | 'PAUSED';
}

export async function createAdSet(params: CreateAdSetParams): Promise<MetaAdSet> {
  return withRetry(async () => {
    const account = getAdAccount();
    const adSet = await account.createAdSet([], {
      campaign_id: params.campaign_id,
      name: params.name,
      targeting: params.targeting,
      daily_budget: params.daily_budget ? String(params.daily_budget) : undefined,
      lifetime_budget: params.lifetime_budget ? String(params.lifetime_budget) : undefined,
      bid_amount: params.bid_amount ? String(params.bid_amount) : undefined,
      billing_event: params.billing_event || 'IMPRESSIONS',
      optimization_goal: !params.optimization_goal || params.optimization_goal === 'PURCHASES' ? 'OFFSITE_CONVERSIONS' : params.optimization_goal,
      pacing_type: params.pacing_type || ['standard'],
      start_time: params.start_time ? Math.floor(params.start_time / 1000) : Math.floor(Date.now() / 1000),
      end_time: params.end_time ? Math.floor(params.end_time / 1000) : 0,
      status: 'PAUSED', // ALWAYS create as PAUSED
    });

    const created = await fetchAdSetById(adSet.id);
    if (!created) throw new Error('Failed to read back created ad set');
    return created;
  }, `createAdSet(${params.name})`, 0);
}

export async function fetchAdSetById(adSetId: string): Promise<MetaAdSet | null> {
  return withRetry(async () => {
    const adSet = new AdSet(adSetId);
    const data = await adSet.read([
      'id', 'account_id', 'campaign_id', 'name', 'targeting',
      'daily_budget', 'lifetime_budget', 'bid_amount',
      'billing_event', 'optimization_goal', 'pacing_type',
      'start_time', 'end_time', 'status',
      'created_time', 'updated_time'
    ]);

    return {
      id: data.id,
      campaign_id: data.campaign_id,
      account_id: data.account_id,
      name: data.name,
      targeting: data.targeting || {},
      daily_budget: data.daily_budget,
      lifetime_budget: data.lifetime_budget,
      bid_amount: data.bid_amount,
      billing_event: data.billing_event,
      optimization_goal: data.optimization_goal,
      pacing_type: data.pacing_type || [],
      start_time: data.start_time,
      end_time: data.end_time,
      status: data.status,
      created_time: data.created_time,
      updated_time: data.updated_time,
    };
  }, `fetchAdSetById(${adSetId})`);
}

// ============================================
// AD OPERATIONS
// ============================================

export async function fetchAds(adSetId?: string, fields?: string[]): Promise<MetaAd[]> {
  const defaultFields = [
    'id', 'adset_id', 'campaign_id', 'name', 'creative', 'status',
    'created_time', 'updated_time'
  ];

  return withRetry(async () => {
    const account = getAdAccount();
    const params: Record<string, unknown> = { limit: CONSTANTS.DEFAULT_PAGE_SIZE };
    

    const ads = await (adSetId ? new AdSet(adSetId) : account).getAds(fields || defaultFields, params);

    return (await allPages(ads)).map((ad: any) => ({
      id: ad.id,
      adset_id: ad.adset_id,
      campaign_id: ad.campaign_id,
      account_id: ad.account_id,
      name: ad.name,
      creative: ad.creative ? { id: ad.creative.id } : null,
      status: ad.status,
      created_time: ad.created_time,
      updated_time: ad.updated_time,
    }));
  }, 'fetchAds');
}

export interface CreateAdParams {
  adset_id: string;
  name: string;
  creative_id: string;
  status?: 'ACTIVE' | 'PAUSED';
}

export async function createAd(params: CreateAdParams): Promise<MetaAd> {
  return withRetry(async () => {
    const ad = await getAdAccount().createAd([], {
      adset_id: params.adset_id,
      name: params.name,
      creative: { creative_id: params.creative_id },
      status: 'PAUSED', // ALWAYS create as PAUSED
    });

    const created = await fetchAdById(ad.id);
    if (!created) throw new Error('Failed to read back created ad');
    return created;
  }, `createAd(${params.name})`, 0);
}

export async function fetchAdById(adId: string): Promise<MetaAd | null> {
  return withRetry(async () => {
    const ad = new Ad(adId);
    const data = await ad.read([
      'id', 'adset_id', 'campaign_id', 'name', 'creative', 'status',
      'created_time', 'updated_time'
    ]);

    return {
      id: data.id,
      adset_id: data.adset_id,
      campaign_id: data.campaign_id,
      account_id: data.account_id,
      name: data.name,
      creative: data.creative ? { id: data.creative.id } : null,
      status: data.status,
      created_time: data.created_time,
      updated_time: data.updated_time,
    };
  }, `fetchAdById(${adId})`);
}

// ============================================
// CREATIVE OPERATIONS
// ============================================

export async function fetchCreatives(fields?: string[]): Promise<MetaCreative[]> {
  const defaultFields = [
    'id', 'name', 'title', 'body', 'image_hash',
    'video_id', 'object_story_spec', 'asset_feed_spec',
    'created_time'
  ];

  return withRetry(async () => {
    const account = getAdAccount();
    const creatives = await account.getAdCreatives(fields || defaultFields, { limit: CONSTANTS.DEFAULT_PAGE_SIZE });

    return (await allPages(creatives)).map((c: any) => ({
      id: c.id,
      account_id: c.account_id,
      name: c.name,
      title: c.title,
      body: c.body,
      image_hash: c.image_hash,
      video_id: c.video_id,
      object_story_spec: c.object_story_spec,
      asset_feed_spec: c.asset_feed_spec,
      created_time: c.created_time,
    }));
  }, 'fetchCreatives');
}

export interface CreateCreativeParams {
  call_to_action_type?: string;
  name: string;
  title?: string;
  body?: string;
  image_hash?: string;
  video_id?: string;
  object_story_spec?: Record<string, unknown>;
  asset_feed_spec?: Record<string, unknown>;
}

export async function createCreative(params: CreateCreativeParams): Promise<MetaCreative> {
  return withRetry(async () => {
    const account = getAdAccount();
    const creative = await account.createAdCreative([], {
      name: params.name,
      title: params.title,
      body: params.body,
      image_hash: params.image_hash,
      video_id: params.video_id,
      object_story_spec: params.object_story_spec,
      asset_feed_spec: params.asset_feed_spec,
    });

    return {
      id: creative.id,
      account_id: creative.account_id,
      name: creative.name,
      title: creative.title,
      body: creative.body,
      image_hash: creative.image_hash,
      video_id: creative.video_id,
      object_story_spec: creative.object_story_spec,
      asset_feed_spec: creative.asset_feed_spec,
      created_time: creative.created_time,
    };
  }, `createCreative(${params.name})`, 0);
}

// ============================================
// INSIGHTS / METRICS
// ============================================

export async function fetchInsights(params: MetaInsightParams): Promise<MetaInsightRow[]> {
  return withRetry(async () => {
    const account = getAdAccount();
    const insights = await account.getInsights(params.fields, {
      level: params.level,
      breakdowns: params.breakdowns,
      time_range: params.time_range,
      date_preset: params.date_preset,
      time_increment: 1,
      limit: params.limit || CONSTANTS.MAX_PAGE_SIZE,
      filtering: params.filtering,
    });

    return (await allPages(insights)).map((i: any) => ({
      campaign_id: i.campaign_id,
      campaign_name: i.campaign_name,
      adset_id: i.adset_id,
      adset_name: i.adset_name,
      ad_id: i.ad_id,
      ad_name: i.ad_name,
      date_start: i.date_start,
      date_stop: i.date_stop,
      spend: i.spend,
      impressions: i.impressions,
      clicks: i.clicks,
      reach: i.reach,
      frequency: i.frequency,
      actions: i.actions || [],
      action_values: i.action_values || [],
      ctr: i.ctr,
      cpc: i.cpc,
      cpm: i.cpm,
      cost_per_action_type: i.cost_per_action_type || [],
      cost_per_thruplay: i.cost_per_thruplay?.[0]?.value,
      video_play_actions: i.video_play_actions || [],
      video_p25_watched_actions: i.video_p25_watched_actions || [],
      video_p50_watched_actions: i.video_p50_watched_actions || [],
      video_p75_watched_actions: i.video_p75_watched_actions || [],
      video_p100_watched_actions: i.video_p100_watched_actions || [],
      outbound_clicks: i.outbound_clicks?.[0]?.value,
      landing_page_views: i.actions?.find((a: { action_type: string }) => a.action_type === 'landing_page_view')?.value,
      unique_outbound_clicks: i.unique_outbound_clicks,
      cost_per_outbound_click: i.cost_per_outbound_click,
      thruplay: i.video_thruplay_watched_actions?.[0]?.value,
    }));
  }, `fetchInsights(level=${params.level})`);
}

// ============================================
// UTILITY FUNCTIONS
// ============================================

export function parseInsightPurchases(insight: MetaInsightRow): { purchases: number; revenue_paise: number } {
  let purchases = 0;
  let revenue_paise = 0;

  // Purchases from actions
  const purchaseAction = insight.actions?.find(a => a.action_type === 'purchase' || a.action_type === 'offsite_conversion.fb_pixel_purchase');
  if (purchaseAction) {
    purchases = Math.round(parseFloat(purchaseAction.value));
  }

  // Revenue from action_values
  const revenueAction = insight.action_values?.find(a => a.action_type === 'purchase' || a.action_type === 'offsite_conversion.fb_pixel_purchase');
  if (revenueAction) {
    revenue_paise = Math.round(parseFloat(revenueAction.value) * 100); // Convert to paise
  }

  return { purchases, revenue_paise };
}

export function parseInsightLeads(insight: MetaInsightRow): number {
  const leadAction = insight.actions?.find(a =>
    a.action_type === 'lead' ||
    a.action_type === 'offsite_conversion.fb_pixel_lead' ||
    a.action_type === 'onsite_conversion.lead_grouped'
  );
  return leadAction ? Math.round(parseFloat(leadAction.value)) : 0;
}

export function getInsightCPA(insight: MetaInsightRow): number | null {
  const { purchases } = parseInsightPurchases(insight);
  if (purchases === 0) return null;
  const spend = parseFloat(insight.spend) * 100; // Convert to paise
  return Math.round(spend / purchases);
}

export function getInsightROAS(insight: MetaInsightRow): number | null {
  const { revenue_paise } = parseInsightPurchases(insight);
  const spend = parseFloat(insight.spend) * 100;
  if (spend === 0) return null;
  return revenue_paise / spend;
}

// ============================================
// ACCOUNT INFO
// ============================================

export interface MetaAccountInfo {
  id: string;
  name: string;
  currency: string;
  timezone_name: string;
  timezone_offset_hours_utc: number;
  amount_spent: string;
  balance: string;
  daily_spend_limit: string | null;
}

export async function fetchAccountInfo(): Promise<MetaAccountInfo> {
  return withRetry(async () => {
    const account = getAdAccount();
    const data = await account.read([
      'id', 'name', 'currency', 'timezone_name',
      'timezone_offset_hours_utc', 'amount_spent',
      'balance'
    ]);

    return {
      id: data.id,
      name: data.name,
      currency: data.currency,
      timezone_name: data.timezone_name,
      timezone_offset_hours_utc: data.timezone_offset_hours_utc,
      amount_spent: data.amount_spent,
      balance: data.balance,
      daily_spend_limit: null,
    };
  }, 'fetchAccountInfo');
}