// ============================================
// LOCAL TYPES MIRRORING META API RESPONSES
// Used for type safety without importing SDK types
// ============================================

export interface MetaApiError {
  error: {
    message: string;
    type: string;
    code: number;
    error_subcode?: number;
    error_user_msg?: string;
    error_user_title?: string;
    fbtrace_id: string;
  };
}

export interface MetaPagingCursor {
  before?: string;
  after?: string;
}

export interface MetaPaging {
  cursors: MetaPagingCursor;
  next?: string;
  previous?: string;
}

export interface MetaApiResponse<T> {
  data: T[];
  paging?: MetaPaging;
}

export interface MetaCampaignCreateResponse {
  id: string;
  success: boolean;
}

export interface MetaAdSetCreateResponse {
  id: string;
  success: boolean;
}

export interface MetaAdCreateResponse {
  id: string;
  success: boolean;
}

export interface MetaCreativeCreateResponse {
  id: string;
  success: boolean;
}

// ============================================
// TARGETING SPEC TYPES
// ============================================

export interface MetaTargetingSpec {
  geo_locations?: {
    countries?: string[];
    regions?: Array<{ key: string; name: string }>;
    cities?: Array<{ key: string; name: string; radius?: number; distance_unit?: 'mile' | 'kilometer' }>;
    country_groups?: string[];
    location_types?: ('home' | 'recent' | 'travel_in')[];
  };
  age_min?: number;
  age_max?: number;
  genders?: number[]; // 1 = male, 2 = female
  interests?: Array<{ id: string; name: string }>;
  behaviors?: Array<{ id: string; name: string }>;
  life_events?: Array<{ id: string; name: string }>;
  custom_audiences?: Array<{ id: string }>;
  excluded_custom_audiences?: Array<{ id: string }>;
  flexible_spec?: Array<Record<string, unknown>>;
  friends_of_connections?: Array<{ id: string }>;
  // ... many more fields available
}

export interface IndiaTargetingSpec extends MetaTargetingSpec {
  geo_locations: {
    countries: ['IN'];
    location_types: ['home'];
  };
  age_min: 21;
  age_max: 40;
  genders: [1, 2]; // Both
}

// ============================================
// CREATIVE SPEC TYPES
// ============================================

export interface MetaCreativeSpec {
  title?: string;
  body?: string;
  call_to_action_type?: string;
  link_url?: string;
  image_hash?: string;
  video_id?: string;
  object_story_spec?: {
    page_id: string;
    link_data?: {
      link: string;
      message: string;
      name: string;
      description?: string;
      call_to_action?: { type: string; value?: { link: string } };
      picture?: string;
    };
    video_data?: {
      video_id: string;
      message: string;
      title?: string;
      call_to_action?: { type: string; value?: { link: string } };
    };
  };
  asset_feed_spec?: {
    images?: Array<{ hash: string; url?: string }>;
    videos?: Array<{ video_id: string; url?: string }>;
    titles?: Array<{ text: string }>;
    bodies?: Array<{ text: string }>;
    descriptions?: Array<{ text: string }>;
    call_to_action_types?: string[];
    link_urls?: Array<{ website_url: string }>;
  };
}

export type CallToActionType =
  | 'LEARN_MORE'
  | 'SHOP_NOW'
  | 'SIGN_UP'
  | 'BOOK_TRAVEL'
  | 'DOWNLOAD'
  | 'CONTACT_US'
  | 'APPLY_NOW'
  | 'GET_QUOTE'
  | 'GET_OFFER'
  | 'GET_SHOWTIMES'
  | 'LISTEN_MUSIC'
  | 'MESSAGE_PAGE'
  | 'NO_BUTTON'
  | 'OPEN_LINK'
  | 'PLAY_GAME'
  | 'SUBSCRIBE'
  | 'USE_APP'
  | 'WATCH_MORE'
  | 'WATCH_VIDEO'
  | 'DONATE_NOW'
  | 'BUY_NOW'
  | 'INSTALL_APP'
  | 'INSTALL_MOBILE_APP'
  | 'USE_MOBILE_APP'
  | 'SHOP_ON_FACEBOOK'
  | 'SEND_MESSAGE'
  | 'SEND_UPDATES'
  | 'UPDATE_APP'
  | 'GET_DIRECTIONS'
  | 'FIND_A_GROUP'
  | 'BUY_TICKETS'
  | 'LISTEN_NOW'
  | 'REQUEST_TIME'
  | 'SAY_THANKS'
  | 'SELL_NOW'
  | 'DONATE'
  | 'VOTE_NOW'
  | 'REGISTER_NOW'
  | 'VIEW_MORE'
  | 'ADD_TO_CART'
  | 'GET_DISCOUNT'
  | 'ORDER_NOW'
  | 'PRE_ORDER'
  | 'RESERVE_NOW'
  | 'SAVE'
  | 'SEE_MENU'
  | 'START_ORDER'
  | 'BOOK_APPOINTMENT';

// ============================================
// INSIGHTS BREAKDOWNS
// ============================================

export type InsightsBreakdown =
  | 'age'
  | 'gender'
  | 'country'
  | 'region'
  | 'city'
  | 'device_platform'
  | 'platform_position'
  | 'impression_device'
  | 'publisher_platform'
  | 'placement'
  | 'product_id'
  | 'ad_format_asset'
  | 'hourly_stats_aggregated_by_advertiser_time_zone'
  | 'hourly_stats_aggregated_by_audience_time_zone';

// ============================================
// ACTION TYPES (common ones)
// ============================================

export type MetaActionType =
  | 'purchase'
  | 'offsite_conversion.fb_pixel_purchase'
  | 'lead'
  | 'offsite_conversion.fb_pixel_lead'
  | 'onsite_conversion.lead_grouped'
  | 'add_to_cart'
  | 'offsite_conversion.fb_pixel_add_to_cart'
  | 'initiate_checkout'
  | 'offsite_conversion.fb_pixel_initiate_checkout'
  | 'view_content'
  | 'offsite_conversion.fb_pixel_view_content'
  | 'search'
  | 'offsite_conversion.fb_pixel_search'
  | 'add_payment_info'
  | 'offsite_conversion.fb_pixel_add_payment_info'
  | 'complete_registration'
  | 'offsite_conversion.fb_pixel_complete_registration'
  | 'subscribe'
  | 'offsite_conversion.fb_pixel_subscribe'
  | 'link_click'
  | 'outbound_click'
  | 'landing_page_view'
  | 'video_play'
  | 'video_view'
  | 'thruplay'
  | 'post_engagement'
  | 'page_engagement'
  | 'comment'
  | 'like'
  | 'post_reaction'
  | 'share'
  | 'save'
  | 'rsvp'
  | 'event_response';

// ============================================
// CAMPAIGN OBJECTIVES (v20.0)
// ============================================

export type CampaignObjectiveV20 =
  | 'OUTCOME_AWARENESS'
  | 'OUTCOME_TRAFFIC'
  | 'OUTCOME_ENGAGEMENT'
  | 'OUTCOME_LEADS'
  | 'OUTCOME_APP_PROMOTION'
  | 'OUTCOME_SALES';

// Legacy objectives (deprecated but still used)
export type CampaignObjectiveLegacy =
  | 'BRAND_AWARENESS'
  | 'REACH'
  | 'TRAFFIC'
  | 'ENGAGEMENT'
  | 'APP_INSTALLS'
  | 'VIDEO_VIEWS'
  | 'LEAD_GENERATION'
  | 'MESSAGES'
  | 'CONVERSIONS'
  | 'CATALOG_SALES'
  | 'STORE_TRAFFIC';

export type CampaignObjective = CampaignObjectiveV20 | CampaignObjectiveLegacy;

// ============================================
// OPTIMIZATION GOALS
// ============================================

export type OptimizationGoal =
  | 'NONE'
  | 'APP_INSTALLS'
  | 'APP_EVENTS'
  | 'AD_RECALL_LIFT'
  | 'CLICKS'
  | 'ENGAGED_USERS'
  | 'EVENT_RESPONSES'
  | 'IMPRESSIONS'
  | 'LEADS'
  | 'LINK_CLICKS'
  | 'OFFSITE_CONVERSIONS'
  | 'PAGE_LIKES'
  | 'POST_ENGAGEMENT'
  | 'REACH'
  | 'SOCIAL_IMPRESSIONS'
  | 'VIDEO_VIEWS'
  | 'APP_DOWNLOADS'
  | 'LANDING_PAGE_VIEWS'
  | 'MESSAGES'
  | 'OFFSITE_CONVERSIONS_CUSTOM'
  | 'VALUE'
  | 'OMNI_APP_INSTALL'
  | 'OMNI_PURCHASE'
  | 'OMNI_ADD_TO_CART'
  | 'OMNI_INITIATE_CHECKOUT'
  | 'THRUPLAY'
  | 'DERIVED_EVENTS'
  | 'REPLIES'
  | 'CONVERSION_LEADS'
  | 'PURCHASES';

// ============================================
// BID STRATEGIES
// ============================================

export type BidStrategy =
  | 'LOWEST_COST_WITHOUT_CAP'
  | 'LOWEST_COST_WITH_BID_CAP'
  | 'COST_CAP'
  | 'ROAS_GOAL'
  | 'BID_CAP'
  | 'TARGET_COST'
  | 'MIN_ROAS'
  | 'COST_PER_RESULT_GOAL';

// ============================================
// BILLING EVENTS
// ============================================

export type BillingEvent =
  | 'IMPRESSIONS'
  | 'LINK_CLICKS'
  | 'ACTIONS'
  | 'APP_INSTALLS'
  | 'THRUPLAY'
  | 'LANDING_PAGE_VIEWS';

// ============================================
// PACING TYPES
// ============================================

export type PacingType = 'standard' | 'day_parting';

// ============================================
// AD STATUS
// ============================================

export type EntityStatus = 'ACTIVE' | 'PAUSED' | 'DELETED' | 'ARCHIVED' | 'PENDING_REVIEW' | 'DISAPPROVED' | 'PREAPPROVED' | 'PENDING_BILLING_INFO' | 'CAMPAIGN_PAUSED' | 'ADSET_PAUSED' | 'IN_PROCESS' | 'WITH_ISSUES';

// ============================================
// SPECIAL AD CATEGORIES
// ============================================

export type SpecialAdCategory =
  | 'HOUSING'
  | 'CREDIT'
  | 'EMPLOYMENT'
  | 'SOCIAL_ISSUES'
  | 'POLITICAL'
  | 'NONE';

// ============================================
// DATE PRESETS
// ============================================

export type DatePreset =
  | 'today'
  | 'yesterday'
  | 'this_month'
  | 'last_month'
  | 'this_quarter'
  | 'last_quarter'
  | 'this_year'
  | 'last_year'
  | 'last_3d'
  | 'last_7d'
  | 'last_14d'
  | 'last_28d'
  | 'last_30d'
  | 'last_90d'
  | 'last_week_mon_sun'
  | 'last_week_sun_sat'
  | 'this_week_mon_today'
  | 'this_week_sun_today'
  | 'maximum';

// ============================================
// FILTER OPERATORS
// ============================================

export type FilterOperator =
  | 'EQUAL'
  | 'NOT_EQUAL'
  | 'GREATER_THAN'
  | 'GREATER_THAN_OR_EQUAL'
  | 'LESS_THAN'
  | 'LESS_THAN_OR_EQUAL'
  | 'IN_RANGE'
  | 'NOT_IN_RANGE'
  | 'CONTAIN'
  | 'NOT_CONTAIN'
  | 'IN'
  | 'NOT_IN'
  | 'STARTS_WITH'
  | 'ENDS_WITH'
  | 'ANY'
  | 'ALL'
  | 'NONE';

// ============================================
// HELPER FUNCTIONS
// ============================================

export function isLegacyObjective(obj: string): obj is CampaignObjectiveLegacy {
  const legacy: CampaignObjectiveLegacy[] = [
    'BRAND_AWARENESS', 'REACH', 'TRAFFIC', 'ENGAGEMENT',
    'APP_INSTALLS', 'VIDEO_VIEWS', 'LEAD_GENERATION',
    'MESSAGES', 'CONVERSIONS', 'CATALOG_SALES', 'STORE_TRAFFIC'
  ];
  return legacy.includes(obj as CampaignObjectiveLegacy);
}

export function isV20Objective(obj: string): obj is CampaignObjectiveV20 {
  const v20: CampaignObjectiveV20[] = [
    'OUTCOME_AWARENESS', 'OUTCOME_TRAFFIC', 'OUTCOME_ENGAGEMENT',
    'OUTCOME_LEADS', 'OUTCOME_APP_PROMOTION', 'OUTCOME_SALES'
  ];
  return v20.includes(obj as CampaignObjectiveV20);
}

export function mapLegacyToV20(obj: CampaignObjectiveLegacy): CampaignObjectiveV20 {
  const map: Record<CampaignObjectiveLegacy, CampaignObjectiveV20> = {
    'BRAND_AWARENESS': 'OUTCOME_AWARENESS',
    'REACH': 'OUTCOME_AWARENESS',
    'TRAFFIC': 'OUTCOME_TRAFFIC',
    'ENGAGEMENT': 'OUTCOME_ENGAGEMENT',
    'APP_INSTALLS': 'OUTCOME_APP_PROMOTION',
    'VIDEO_VIEWS': 'OUTCOME_AWARENESS',
    'LEAD_GENERATION': 'OUTCOME_LEADS',
    'MESSAGES': 'OUTCOME_LEADS',
    'CONVERSIONS': 'OUTCOME_SALES',
    'CATALOG_SALES': 'OUTCOME_SALES',
    'STORE_TRAFFIC': 'OUTCOME_SALES',
  };
  return map[obj] || 'OUTCOME_SALES';
}