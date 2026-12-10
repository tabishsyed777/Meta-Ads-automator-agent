-- ============================================
-- META ADS AUTOMATOR - SQLITE SCHEMA
-- ============================================
-- Run via: better-sqlite3 migration
-- All monetary values stored in PAISE (1/100 of base currency)
-- All timestamps stored as Unix milliseconds (UTC)
-- ============================================

-- Enable foreign keys and WAL mode
PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA busy_timeout = 5000;

-- ============================================
-- CORE ENTITIES
-- ============================================

CREATE TABLE IF NOT EXISTS campaigns (
  id TEXT PRIMARY KEY,                          -- Meta campaign ID (e.g., '23847654321')
  account_id TEXT NOT NULL,                     -- Ad account ID (e.g., 'act_123456789')
  name TEXT NOT NULL,
  objective TEXT NOT NULL,                      -- 'SALES', 'LEADS', etc.
  status TEXT NOT NULL,                         -- 'ACTIVE', 'PAUSED', 'DELETED', 'ARCHIVED'
  bid_strategy TEXT,                            -- 'LOWEST_COST_WITH_BID_CAP', etc.
  daily_budget_paise INTEGER NOT NULL,          -- Daily budget in paise
  lifetime_budget_paise INTEGER,                -- Lifetime budget (optional)
  target_cpa_paise INTEGER,                     -- Target CPA in paise
  target_roas REAL,                             -- Target ROAS (e.g., 3.0)
  optimization_goal TEXT,                       -- 'PURCHASES', 'LEADS', etc.
  special_ad_categories TEXT,                   -- JSON array of special categories
  created_at INTEGER NOT NULL,                  -- Unix ms
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER                            -- Soft delete timestamp
);

CREATE INDEX IF NOT EXISTS idx_campaigns_account ON campaigns(account_id);
CREATE INDEX IF NOT EXISTS idx_campaigns_status ON campaigns(status);
CREATE INDEX IF NOT EXISTS idx_campaigns_created ON campaigns(created_at);

CREATE TABLE IF NOT EXISTS ad_sets (
  id TEXT PRIMARY KEY,                          -- Meta ad set ID
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  account_id TEXT NOT NULL,
  name TEXT NOT NULL,
  targeting_spec TEXT NOT NULL,                 -- Full targeting JSON as TEXT
  daily_budget_paise INTEGER,                   -- Null = uses campaign budget
  lifetime_budget_paise INTEGER,
  bid_amount_paise INTEGER,                     -- Bid cap/amount in paise
  billing_event TEXT,                           -- 'IMPRESSIONS', 'LINK_CLICKS', etc.
  optimization_goal TEXT,
  pacing_type TEXT,                             -- 'standard', 'day_parting'
  start_time INTEGER,                           -- Unix ms
  end_time INTEGER,                             -- Unix ms (0 = no end)
  status TEXT NOT NULL,                         -- 'ACTIVE', 'PAUSED', 'DELETED', 'ARCHIVED'
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_ad_sets_campaign ON ad_sets(campaign_id);
CREATE INDEX IF NOT EXISTS idx_ad_sets_account ON ad_sets(account_id);
CREATE INDEX IF NOT EXISTS idx_ad_sets_status ON ad_sets(status);

CREATE TABLE IF NOT EXISTS ads (
  id TEXT PRIMARY KEY,                          -- Meta ad ID
  ad_set_id TEXT NOT NULL REFERENCES ad_sets(id) ON DELETE CASCADE,
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  account_id TEXT NOT NULL,
  name TEXT NOT NULL,
  creative_id TEXT,                             -- Creative ID
  creative_spec TEXT,                           -- Full creative spec JSON
  status TEXT NOT NULL,                         -- 'ACTIVE', 'PAUSED', 'DELETED', 'ARCHIVED'
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_ads_ad_set ON ads(ad_set_id);
CREATE INDEX IF NOT EXISTS idx_ads_campaign ON ads(campaign_id);
CREATE INDEX IF NOT EXISTS idx_ads_account ON ads(account_id);
CREATE INDEX IF NOT EXISTS idx_ads_status ON ads(status);

-- ============================================
-- CREATIVE DNA & HYPOTHESIS MEMORY
-- ============================================

CREATE TABLE IF NOT EXISTS creative_dna (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ad_id TEXT NOT NULL REFERENCES ads(id) ON DELETE CASCADE,
  hook TEXT,                                    -- From CREATIVE_HOOKS taxonomy
  format TEXT,                                  -- From CREATIVE_FORMATS taxonomy
  offer TEXT,                                   -- From CREATIVE_OFFERS taxonomy
  tone TEXT,                                    -- From CREATIVE_TONES taxonomy
  angle TEXT,                                   -- From CREATIVE_ANGLES taxonomy
  headline TEXT,                                -- Ad headline
  primary_text TEXT,                            -- Primary ad text
  description TEXT,                             -- Description
  call_to_action TEXT,                          -- CTA type
  image_hash TEXT,                              -- Perceptual hash for dedup
  video_id TEXT,                                -- Video ID if applicable
  created_at INTEGER NOT NULL,
  UNIQUE(ad_id)
);

CREATE INDEX IF NOT EXISTS idx_creative_dna_ad ON creative_dna(ad_id);
CREATE INDEX IF NOT EXISTS idx_creative_dna_hook ON creative_dna(hook);
CREATE INDEX IF NOT EXISTS idx_creative_dna_format ON creative_dna(format);
CREATE INDEX IF NOT EXISTS idx_creative_dna_offer ON creative_dna(offer);

CREATE TABLE IF NOT EXISTS hypothesis_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  hypothesis TEXT NOT NULL,                     -- Human-readable hypothesis
  test_type TEXT NOT NULL,                      -- 'CREATIVE', 'AUDIENCE', 'OFFER', 'PLACEMENT', 'BUDGET'
  variant_a_id TEXT,                            -- Entity ID for variant A
  variant_b_id TEXT,                            -- Entity ID for variant B
  variant_a_dna JSON,                           -- Creative DNA for A
  variant_b_dna JSON,                           -- Creative DNA for B
  metric TEXT NOT NULL,                         -- 'CPA', 'ROAS', 'CTR', 'CVR', 'CPC'
  result TEXT,                                  -- 'A_WON', 'B_WON', 'INCONCLUSIVE'
  confidence REAL,                              -- 0-1 statistical confidence
  p_value REAL,                                 -- P-value if calculated
  spend_a_paise INTEGER,                        -- Spend on variant A
  spend_b_paise INTEGER,                        -- Spend on variant B
  conversions_a INTEGER,                        -- Conversions on A
  conversions_b INTEGER,                        -- Conversions on B
  lesson TEXT,                                  -- What we learned
  tags TEXT,                                    -- JSON array of tags
  status TEXT DEFAULT 'RUNNING',                -- 'RUNNING', 'CONCLUDED', 'CANCELLED'
  created_at INTEGER NOT NULL,
  concluded_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_hypothesis_status ON hypothesis_log(status);
CREATE INDEX IF NOT EXISTS idx_hypothesis_type ON hypothesis_log(test_type);
CREATE INDEX IF NOT EXISTS idx_hypothesis_created ON hypothesis_log(created_at);

-- ============================================
-- PERFORMANCE METRICS (DAILY SNAPSHOTS)
-- ============================================

CREATE TABLE IF NOT EXISTS daily_metrics (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entity_type TEXT NOT NULL,                    -- 'campaign', 'ad_set', 'ad'
  entity_id TEXT NOT NULL,
  account_id TEXT NOT NULL,
  date TEXT NOT NULL,                           -- YYYY-MM-DD in account timezone
  spend_paise INTEGER NOT NULL DEFAULT 0,
  impressions INTEGER NOT NULL DEFAULT 0,
  clicks INTEGER NOT NULL DEFAULT 0,
  reach INTEGER NOT NULL DEFAULT 0,
  frequency REAL NOT NULL DEFAULT 0,
  purchases INTEGER NOT NULL DEFAULT 0,
  revenue_paise INTEGER NOT NULL DEFAULT 0,
  leads INTEGER NOT NULL DEFAULT 0,
  add_to_carts INTEGER NOT NULL DEFAULT 0,
  initiates_checkout INTEGER NOT NULL DEFAULT 0,
  cpa_paise INTEGER,                            -- spend_paise / purchases
  roas REAL,                                    -- revenue_paise / spend_paise
  ctr REAL,                                     -- clicks / impressions
  cpc_paise INTEGER,                            -- spend_paise / clicks
  cpm_paise INTEGER,                            -- spend_paise / impressions * 1000
  cvr REAL,                                     -- purchases / clicks
  ctr_link_clicks REAL,                         -- link_clicks / impressions
  outbound_clicks INTEGER DEFAULT 0,
  landing_page_views INTEGER DEFAULT 0,
  video_plays INTEGER DEFAULT 0,
  video_p25_watched INTEGER DEFAULT 0,
  video_p50_watched INTEGER DEFAULT 0,
  video_p75_watched INTEGER DEFAULT 0,
  video_p100_watched INTEGER DEFAULT 0,
  thruplays INTEGER DEFAULT 0,
  cost_per_thruplay_paise INTEGER,
  data_source TEXT DEFAULT 'API',               -- 'API', 'MOCK', 'MANUAL'
  fetched_at INTEGER NOT NULL,                  -- When this snapshot was fetched
  UNIQUE(entity_type, entity_id, date)
);

CREATE INDEX IF NOT EXISTS idx_daily_metrics_entity ON daily_metrics(entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_daily_metrics_date ON daily_metrics(date);
CREATE INDEX IF NOT EXISTS idx_daily_metrics_account ON daily_metrics(account_id);

-- ============================================
-- SAFETY & AUDIT
-- ============================================

CREATE TABLE IF NOT EXISTS spend_caps (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scope TEXT NOT NULL,                          -- 'daily', 'monthly', 'campaign', 'ad_set'
  entity_id TEXT NOT NULL DEFAULT '',           -- Empty string for account-level caps
  limit_paise INTEGER NOT NULL,
  current_spend_paise INTEGER NOT NULL DEFAULT 0,
  period_start INTEGER NOT NULL,                -- Unix ms (start of day/month)
  period_end INTEGER NOT NULL,                  -- Unix ms (end of day/month)
  is_active INTEGER NOT NULL DEFAULT 1,
  alert_threshold_pct INTEGER DEFAULT 80,       -- Alert at 80% of cap
  hard_stop BOOLEAN DEFAULT 1,                  -- Block further spend at 100%
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(scope, entity_id, period_start)
);

CREATE INDEX IF NOT EXISTS idx_spend_caps_scope ON spend_caps(scope, entity_id);
CREATE INDEX IF NOT EXISTS idx_spend_caps_period ON spend_caps(period_start, period_end);

CREATE TABLE IF NOT EXISTS approval_queue (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  action_type TEXT NOT NULL,                    -- From ACTION_TYPES
  entity_type TEXT,                             -- 'campaign', 'ad_set', 'ad'
  entity_id TEXT,                               -- Existing entity ID (for updates)
  payload TEXT NOT NULL,                        -- Full action data as JSON
  risk_level TEXT NOT NULL,                     -- 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL'
  reason TEXT NOT NULL,                         -- Human-readable reason
  data_summary TEXT NOT NULL,                   -- Key metrics as JSON
  confidence REAL NOT NULL,                     -- 0-1
  recommending_agent TEXT NOT NULL,             -- Agent that proposed this
  skeptic_notes TEXT,                           -- Skeptic agent challenges
  status TEXT NOT NULL DEFAULT 'PENDING',       -- 'PENDING', 'APPROVED', 'REJECTED', 'EXECUTED', 'ROLLED_BACK'
  requested_by TEXT DEFAULT 'AUTOMATED',        -- 'AUTOMATED', 'MANUAL'
  approved_by TEXT,                             -- User who approved
  created_at INTEGER NOT NULL,
  decided_at INTEGER,
  executed_at INTEGER,
  rollback_payload TEXT,                        -- Data to undo this action
  execution_error TEXT,                         -- Error if execution failed
  idempotency_key TEXT NOT NULL,                -- Hash to prevent duplicates
  UNIQUE(idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_approval_status ON approval_queue(status);
CREATE INDEX IF NOT EXISTS idx_approval_created ON approval_queue(created_at);
CREATE INDEX IF NOT EXISTS idx_approval_idempotency ON approval_queue(idempotency_key);

CREATE TABLE IF NOT EXISTS decision_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  agent TEXT NOT NULL,                          -- Agent name
  action TEXT NOT NULL,                         -- What the agent did
  input_summary TEXT,                           -- JSON summary of inputs
  output_summary TEXT,                          -- JSON summary of outputs
  reasoning TEXT,                               -- Agent's reasoning
  confidence REAL,                              -- 0-1
  risk_level TEXT,                              -- 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL'
  metadata TEXT,                                -- Additional context as JSON
  timestamp INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_decision_agent ON decision_log(agent);
CREATE INDEX IF NOT EXISTS idx_decision_timestamp ON decision_log(timestamp);

CREATE TABLE IF NOT EXISTS idempotency_keys (
  key TEXT PRIMARY KEY,                         -- SHA256 hash of (action_type + payload + date)
  action_type TEXT NOT NULL,
  result TEXT,                                  -- JSON result of execution
  status TEXT NOT NULL,                         -- 'SUCCESS', 'FAILED', 'PENDING'
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_idempotency_expires ON idempotency_keys(expires_at);

-- ============================================
-- AGENT STATE & SCHEDULING
-- ============================================

CREATE TABLE IF NOT EXISTS agent_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  agent TEXT NOT NULL,
  run_type TEXT NOT NULL,                       -- 'SCHEDULED', 'MANUAL', 'TRIGGERED'
  status TEXT NOT NULL,                         -- 'STARTED', 'COMPLETED', 'FAILED', 'SKIPPED'
  input_summary TEXT,
  output_summary TEXT,
  error TEXT,
  duration_ms INTEGER,
  started_at INTEGER NOT NULL,
  completed_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_agent_runs_agent ON agent_runs(agent);
CREATE INDEX IF NOT EXISTS idx_agent_runs_started ON agent_runs(started_at);

CREATE TABLE IF NOT EXISTS scheduler_state (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

-- ============================================
-- VIEWS FOR COMMON QUERIES
-- ============================================

-- Campaign performance with rolling 7-day metrics
CREATE VIEW IF NOT EXISTS v_campaign_performance_7d AS
SELECT
  c.id,
  c.name,
  c.status,
  c.daily_budget_paise,
  c.target_cpa_paise,
  SUM(m.spend_paise) as spend_7d,
  SUM(m.impressions) as impressions_7d,
  SUM(m.clicks) as clicks_7d,
  SUM(m.purchases) as purchases_7d,
  SUM(m.revenue_paise) as revenue_7d,
  CASE WHEN SUM(m.purchases) > 0 THEN SUM(m.spend_paise) * 1.0 / SUM(m.purchases) END as cpa_7d,
  CASE WHEN SUM(m.spend_paise) > 0 THEN SUM(m.revenue_paise) * 1.0 / SUM(m.spend_paise) END as roas_7d,
  CASE WHEN SUM(m.impressions) > 0 THEN SUM(m.clicks) * 1.0 / SUM(m.impressions) END as ctr_7d,
  AVG(m.frequency) as avg_frequency_7d,
  COUNT(DISTINCT m.date) as days_with_data
FROM campaigns c
LEFT JOIN daily_metrics m ON m.entity_type = 'campaign' AND m.entity_id = c.id
  AND m.date >= date('now', '-7 days')
  AND m.date <= date('now', '-1 day')
WHERE c.deleted_at IS NULL
GROUP BY c.id;

-- Ad performance with creative DNA
CREATE VIEW IF NOT EXISTS v_ad_performance_with_dna AS
SELECT
  a.id,
  a.ad_set_id,
  a.campaign_id,
  a.name,
  a.status,
  d.hook,
  d.format,
  d.offer,
  d.tone,
  d.angle,
  SUM(m.spend_paise) as spend_7d,
  SUM(m.impressions) as impressions_7d,
  SUM(m.clicks) as clicks_7d,
  SUM(m.purchases) as purchases_7d,
  SUM(m.revenue_paise) as revenue_7d,
  CASE WHEN SUM(m.purchases) > 0 THEN SUM(m.spend_paise) * 1.0 / SUM(m.purchases) END as cpa_7d,
  CASE WHEN SUM(m.spend_paise) > 0 THEN SUM(m.revenue_paise) * 1.0 / SUM(m.spend_paise) END as roas_7d,
  CASE WHEN SUM(m.impressions) > 0 THEN SUM(m.clicks) * 1.0 / SUM(m.impressions) END as ctr_7d,
  AVG(m.frequency) as avg_frequency_7d,
  COUNT(DISTINCT m.date) as days_with_data
FROM ads a
LEFT JOIN creative_dna d ON d.ad_id = a.id
LEFT JOIN daily_metrics m ON m.entity_type = 'ad' AND m.entity_id = a.id
  AND m.date >= date('now', '-7 days')
  AND m.date <= date('now', '-1 day')
WHERE a.deleted_at IS NULL
GROUP BY a.id;

-- Daily account spend
CREATE VIEW IF NOT EXISTS v_daily_account_spend AS
SELECT
  date,
  SUM(spend_paise) as total_spend_paise,
  SUM(impressions) as total_impressions,
  SUM(clicks) as total_clicks,
  SUM(purchases) as total_purchases,
  SUM(revenue_paise) as total_revenue_paise
FROM daily_metrics
WHERE entity_type = 'campaign'
GROUP BY date
ORDER BY date DESC;

-- ============================================
-- TRIGGERS FOR AUTOMATIC UPDATES
-- ============================================

-- Update spend_caps current_spend when daily_metrics inserted
CREATE TRIGGER IF NOT EXISTS trg_update_daily_spend_cap
AFTER INSERT ON daily_metrics
WHEN NEW.entity_type = 'campaign' AND NEW.spend_paise > 0
BEGIN
  UPDATE spend_caps
  SET current_spend_paise = current_spend_paise + NEW.spend_paise,
      updated_at = strftime('%s', 'now') * 1000
  WHERE scope = 'daily'
    AND entity_id IS NULL
    AND NEW.date = date(period_start / 1000, 'unixepoch')
    AND is_active = 1;
END;

CREATE TRIGGER IF NOT EXISTS trg_update_monthly_spend_cap
AFTER INSERT ON daily_metrics
WHEN NEW.entity_type = 'campaign' AND NEW.spend_paise > 0
BEGIN
  UPDATE spend_caps
  SET current_spend_paise = current_spend_paise + NEW.spend_paise,
      updated_at = strftime('%s', 'now') * 1000
  WHERE scope = 'monthly'
    AND entity_id IS NULL
    AND NEW.date >= date(period_start / 1000, 'unixepoch')
    AND NEW.date <= date(period_end / 1000, 'unixepoch')
    AND is_active = 1;
END;

-- Auto-update updated_at timestamps
CREATE TRIGGER IF NOT EXISTS trg_campaigns_updated
AFTER UPDATE ON campaigns
BEGIN
  UPDATE campaigns SET updated_at = strftime('%s', 'now') * 1000 WHERE id = NEW.id;
END;

CREATE TRIGGER IF NOT EXISTS trg_ad_sets_updated
AFTER UPDATE ON ad_sets
BEGIN
  UPDATE ad_sets SET updated_at = strftime('%s', 'now') * 1000 WHERE id = NEW.id;
END;

CREATE TRIGGER IF NOT EXISTS trg_ads_updated
AFTER UPDATE ON ads
BEGIN
  UPDATE ads SET updated_at = strftime('%s', 'now') * 1000 WHERE id = NEW.id;
END;