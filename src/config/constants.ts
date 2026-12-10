// ============================================
// HARD-CODED CONSTANTS (NOT CONFIGURABLE)
// These are safety boundaries that should not be changed via env
// ============================================

export const CONSTANTS = {
  // API limits
  META_API_VERSION: 'v20.0',
  META_RATE_LIMIT_CALLS_PER_HOUR: 200,
  META_RATE_LIMIT_CALLS_PER_SECOND: 50,

  // Currency
  PAISE_PER_RUPEE: 100,

  // Entity statuses
  CAMPAIGN_STATUS: ['ACTIVE', 'PAUSED', 'DELETED', 'ARCHIVED'] as const,
  AD_SET_STATUS: ['ACTIVE', 'PAUSED', 'DELETED', 'ARCHIVED'] as const,
  AD_STATUS: ['ACTIVE', 'PAUSED', 'DELETED', 'ARCHIVED'] as const,

  // Objectives
  CAMPAIGN_OBJECTIVES: ['SALES', 'LEADS', 'TRAFFIC', 'AWARENESS', 'ENGAGEMENT', 'APP_PROMOTES'] as const,

  // Optimization goals
  OPTIMIZATION_GOALS: ['PURCHASES', 'LEADS', 'LINK_CLICKS', 'IMPRESSIONS', 'REACH', 'VIDEO_VIEWS', 'CONVERSIONS'] as const,

  // Bid strategies
  BID_STRATEGIES: ['LOWEST_COST_WITHOUT_CAP', 'LOWEST_COST_WITH_BID_CAP', 'COST_CAP', 'ROAS_GOAL'] as const,

  // Creative DNA taxonomies (fixed for consistent analysis)
  CREATIVE_HOOKS: [
    'problem-agitation',
    'social-proof',
    'authority-expert',
    'curiosity-gap',
    'before-after',
    'ingredient-story',
    'founder-story',
    'urgency-scarcity',
    'education-value',
    'lifestyle-aspiration',
  ] as const,

  CREATIVE_FORMATS: [
    'image',
    'video',
    'carousel',
    'collection',
    'reel',
    'story',
  ] as const,

  CREATIVE_OFFERS: [
    'none',
    'percentage-discount',
    'fixed-discount',
    'buy-one-get-one',
    'free-shipping',
    'free-gift',
    'bundle-savings',
    'subscription-save',
    'first-order-discount',
  ] as const,

  CREATIVE_TONES: [
    'educational',
    'emotional',
    'urgent',
    'playful',
    'minimalist',
    'bold',
    'trust-building',
    'aspirational',
  ] as const,

  CREATIVE_ANGLES: [
    'ingredient-focused',
    'results-focused',
    'lifestyle',
    'problem-solution',
    'routine-integration',
    'science-backed',
    'clean-beauty',
    'sensitive-skin-safe',
    'dermatologist-recommended',
    'value-bundle',
  ] as const,

  // Risk levels
  RISK_LEVELS: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as const,

  // Action types
  ACTION_TYPES: [
    'CREATE_CAMPAIGN',
    'UPDATE_CAMPAIGN',
    'PAUSE_CAMPAIGN',
    'DELETE_CAMPAIGN',
    'CREATE_AD_SET',
    'UPDATE_AD_SET',
    'PAUSE_AD_SET',
    'DELETE_AD_SET',
    'CREATE_AD',
    'UPDATE_AD',
    'PAUSE_AD',
    'DELETE_AD',
    'UPDATE_BUDGET',
    'UPDATE_BID',
    'UPDATE_TARGETING',
    'ACTIVATE_ENTITY',
  ] as const,

  // Approval statuses
  APPROVAL_STATUSES: ['PENDING', 'APPROVED', 'REJECTED', 'EXECUTED', 'ROLLED_BACK'] as const,

  // Minimum data requirements (absolute floors)
  ABSOLUTE_MIN_SPEND_PAISE: 50000,      // ₹500
  ABSOLUTE_MIN_CONVERSIONS: 1,
  ABSOLUTE_MIN_DAYS: 1,

  // Maximum lookback windows
  MAX_LOOKBACK_DAYS: 90,
  DEFAULT_LOOKBACK_DAYS: 7,
  FATIGUE_LOOKBACK_DAYS: 14,

  // Retry configuration
  MAX_RETRIES: 3,
  BASE_RETRY_DELAY_MS: 1000,
  MAX_RETRY_DELAY_MS: 30000,

  // Pagination
  DEFAULT_PAGE_SIZE: 100,
  MAX_PAGE_SIZE: 500,

  // Time
  MS_PER_DAY: 86400000,
  MS_PER_HOUR: 3600000,

  // Database
  DB_PRAGMAS: {
    journal_mode: 'WAL',
    synchronous: 'NORMAL',
    foreign_keys: 'ON',
    busy_timeout: 5000,
  },
} as const;

// Type exports for use in other files
export type CampaignStatus = typeof CONSTANTS.CAMPAIGN_STATUS[number];
export type AdSetStatus = typeof CONSTANTS.AD_SET_STATUS[number];
export type AdStatus = typeof CONSTANTS.AD_STATUS[number];
export type CampaignObjective = typeof CONSTANTS.CAMPAIGN_OBJECTIVES[number];
export type OptimizationGoal = typeof CONSTANTS.OPTIMIZATION_GOALS[number];
export type BidStrategy = typeof CONSTANTS.BID_STRATEGIES[number];
export type CreativeHook = typeof CONSTANTS.CREATIVE_HOOKS[number];
export type CreativeFormat = typeof CONSTANTS.CREATIVE_FORMATS[number];
export type CreativeOffer = typeof CONSTANTS.CREATIVE_OFFERS[number];
export type CreativeTone = typeof CONSTANTS.CREATIVE_TONES[number];
export type CreativeAngle = typeof CONSTANTS.CREATIVE_ANGLES[number];
export type RiskLevel = typeof CONSTANTS.RISK_LEVELS[number];
export type ActionType = typeof CONSTANTS.ACTION_TYPES[number];
export type ApprovalStatus = typeof CONSTANTS.APPROVAL_STATUSES[number];