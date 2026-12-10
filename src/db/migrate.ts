// ============================================
// DATABASE MIGRATION & CONNECTION (sqlite3)
// ============================================

import sqlite3 from 'sqlite3';
import { open, Database } from 'sqlite';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { fileURLToPath } from 'url';
import { getConfig } from '../config/index.js';
import { CONSTANTS } from '../config/constants.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = __filename.substring(0, __filename.lastIndexOf('/'));

let dbInstance: Database | null = null;

export async function getDatabase(): Promise<Database> {
  if (!dbInstance) {
    const config = getConfig();
    const useTestDb = config.testing?.useTestDatabase === true;
    const dbPath = useTestDb ? config.database.testPath : config.database.path;

    // Ensure directory exists
    const fs = await import('fs');
    fs.mkdirSync(resolve(dbPath, '..'), { recursive: true });

    dbInstance = await open({
      filename: dbPath,
      driver: sqlite3.Database,
    });

    // Enable foreign keys and WAL mode - run outside transaction
    await dbInstance.exec('PRAGMA foreign_keys = ON;');
    await dbInstance.exec('PRAGMA journal_mode = WAL;');
    // synchronous can't be changed inside transaction, do it before
    await dbInstance.exec('PRAGMA synchronous = NORMAL;');
    await dbInstance.exec('PRAGMA busy_timeout = 5000;');

    // Run migrations
    await runMigrations(dbInstance);
  }
  return dbInstance;
}

async function runMigrations(db: Database): Promise<void> {
  const schemaPath = resolve(__dirname, 'schema.sql');
  const schema = readFileSync(schemaPath, 'utf-8');

  // Remove triggers from schema and create them separately
  const { schemaWithoutTriggers, triggers } = extractTriggers(schema);

  // Execute main schema (tables, indexes, views)
  try {
    await db.exec(schemaWithoutTriggers);
    console.log('Main schema executed successfully');
  } catch (error) {
    if (error instanceof Error && !error.message.includes('already exists')) {
      console.warn(`Main schema warning: ${error.message}`);
    }
  }

  // Create triggers separately
  for (const trigger of triggers) {
    try {
      await db.exec(trigger);
    } catch (error) {
      if (error instanceof Error && !error.message.includes('already exists')) {
        console.warn(`Trigger warning: ${error.message}`);
      }
    }
  }

  console.log('Database migrations completed');
}

function extractTriggers(sql: string): { schemaWithoutTriggers: string; triggers: string[] } {
  const triggers: string[] = [];
  let result = '';
  let i = 0;

  while (i < sql.length) {
    // Check for CREATE TRIGGER
    if (sql.substring(i, i + 14).toUpperCase() === 'CREATE TRIGGER') {
      // Find the end of this trigger (END;)
      let triggerText = '';
      let parenDepth = 0;
      let inTrigger = true;

      for (; i < sql.length; i++) {
        const char = sql[i];
        triggerText += char;

        if (char === '(') parenDepth++;
        else if (char === ')') parenDepth--;

        if (char === ';' && parenDepth <= 0) {
          const recent = triggerText.trim().toUpperCase();
          if (recent.endsWith('END;') || recent.endsWith('END ;')) {
            triggers.push(triggerText.trim());
            inTrigger = false;
            break;
          }
        }
      }
    } else {
      result += sql[i];
      i++;
    }
  }

  return { schemaWithoutTriggers: result, triggers };
}

export async function closeDatabase(): Promise<void> {
  if (dbInstance) {
    if (preparedStatements) {
      for (const group of Object.values(preparedStatements)) {
        for (const statement of Object.values(group)) {
          await (statement as Awaited<ReturnType<Database['prepare']>>).finalize();
        }
      }
      preparedStatements = null;
    }
    await dbInstance.close();
    dbInstance = null;
  }
}

export async function resetDatabase(): Promise<void> {
  const config = getConfig();
  if (!config.testing?.useTestDatabase || resolve(config.database.testPath) === resolve(config.database.path)) {
    throw new Error('Reset requires a separate test database');
  }
  await closeDatabase();
  const fs = await import('fs');
  const dbPath = config.database.testPath;
  if (fs.existsSync(dbPath)) {
    fs.unlinkSync(dbPath);
  }
  // Also delete WAL and SHM files
  if (fs.existsSync(dbPath + '-wal')) {
    fs.unlinkSync(dbPath + '-wal');
  }
  if (fs.existsSync(dbPath + '-shm')) {
    fs.unlinkSync(dbPath + '-shm');
  }
  preparedStatements = null;
}

/**
 * Upsert daily metrics using INSERT then UPDATE on conflict.
 * This avoids ON CONFLICT issues with prepared statements.
 */
export async function upsertDailyMetrics(
  db: Database,
  input: {
    entity_type: string;
    entity_id: string;
    account_id: string;
    date: string;
    spend_paise: number;
    impressions: number;
    clicks: number;
    reach: number;
    frequency: number;
    purchases: number;
    revenue_paise: number;
    leads: number;
    add_to_carts: number;
    initiates_checkout: number;
    cpa_paise: number | null;
    roas: number | null;
    ctr: number | null;
    cpc_paise: number | null;
    cpm_paise: number | null;
    cvr: number | null;
    ctr_link_clicks: number | null;
    outbound_clicks: number;
    landing_page_views: number;
    video_plays: number;
    video_p25_watched: number;
    video_p50_watched: number;
    video_p75_watched: number;
    video_p100_watched: number;
    thruplays: number;
    cost_per_thruplay_paise: number | null;
    data_source: string;
    fetched_at: number;
  }
): Promise<void> {
  const statements = await getPreparedStatements(db);
  
  // Try INSERT first
  try {
    await statements.daily_metrics.insert?.run(
      input.entity_type,
      input.entity_id,
      input.account_id,
      input.date,
      input.spend_paise,
      input.impressions,
      input.clicks,
      input.reach,
      input.frequency,
      input.purchases,
      input.revenue_paise,
      input.leads,
      input.add_to_carts,
      input.initiates_checkout,
      input.cpa_paise,
      input.roas,
      input.ctr,
      input.cpc_paise,
      input.cpm_paise,
      input.cvr,
      input.ctr_link_clicks,
      input.outbound_clicks,
      input.landing_page_views,
      input.video_plays,
      input.video_p25_watched,
      input.video_p50_watched,
      input.video_p75_watched,
      input.video_p100_watched,
      input.thruplays,
      input.cost_per_thruplay_paise,
      input.data_source,
      input.fetched_at
    );
    return;
  } catch (error: any) {
    // If UNIQUE constraint violation, try UPDATE
    if (error.code === 'SQLITE_CONSTRAINT' && error.message.includes('UNIQUE constraint failed')) {
      await statements.daily_metrics.update?.run(
        input.spend_paise,
        input.impressions,
        input.clicks,
        input.reach,
        input.frequency,
        input.purchases,
        input.revenue_paise,
        input.leads,
        input.add_to_carts,
        input.initiates_checkout,
        input.cpa_paise,
        input.roas,
        input.ctr,
        input.cpc_paise,
        input.cpm_paise,
        input.cvr,
        input.ctr_link_clicks,
        input.outbound_clicks,
        input.landing_page_views,
        input.video_plays,
        input.video_p25_watched,
        input.video_p50_watched,
        input.video_p75_watched,
        input.video_p100_watched,
        input.thruplays,
        input.cost_per_thruplay_paise,
        input.data_source,
        input.fetched_at,
        input.entity_type,
        input.entity_id,
        input.date
      );
      return;
    }
    throw error;
  }
}

/**
 * Upsert spend caps using INSERT then UPDATE on conflict.
 * This avoids ON CONFLICT issues with prepared statements.
 */
export async function upsertSpendCaps(
  db: Database,
  input: {
    scope: string;
    entity_id: string | null;
    limit_paise: number;
    current_spend_paise: number;
    period_start: number;
    period_end: number;
    is_active: number;
    alert_threshold_pct: number;
    hard_stop: number;
    created_at: number;
    updated_at: number;
  }
): Promise<void> {
  const statements = await getPreparedStatements(db);
  
  // Try INSERT first
  try {
    await statements.spend_caps.insert?.run(
      input.scope,
      input.entity_id,
      input.limit_paise,
      input.current_spend_paise,
      input.period_start,
      input.period_end,
      input.is_active,
      input.alert_threshold_pct,
      input.hard_stop,
      input.created_at,
      input.updated_at
    );
    return;
  } catch (error: any) {
    // If UNIQUE constraint violation, try UPDATE
    if (error.code === 'SQLITE_CONSTRAINT' && error.message.includes('UNIQUE constraint failed')) {
      await statements.spend_caps.update?.run(
        input.limit_paise,
        input.current_spend_paise,
        input.is_active,
        input.alert_threshold_pct,
        input.hard_stop,
        input.updated_at,
        input.scope,
        input.entity_id,
        input.period_start
      );
      return;
    }
    throw error;
  }
}

// ============================================
// TYPED QUERY HELPERS
// ============================================

export type CampaignRow = {
  id: string;
  account_id: string;
  name: string;
  objective: string;
  status: string;
  bid_strategy: string | null;
  daily_budget_paise: number;
  lifetime_budget_paise: number | null;
  target_cpa_paise: number | null;
  target_roas: number | null;
  optimization_goal: string | null;
  special_ad_categories: string | null;
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
};

export type AdSetRow = {
  id: string;
  campaign_id: string;
  account_id: string;
  name: string;
  targeting_spec: string;
  daily_budget_paise: number | null;
  lifetime_budget_paise: number | null;
  bid_amount_paise: number | null;
  billing_event: string | null;
  optimization_goal: string | null;
  pacing_type: string | null;
  start_time: number | null;
  end_time: number | null;
  status: string;
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
};

export type AdRow = {
  id: string;
  ad_set_id: string;
  campaign_id: string;
  account_id: string;
  name: string;
  creative_id: string | null;
  creative_spec: string | null;
  status: string;
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
};

export type CreativeDnaRow = {
  id: number;
  ad_id: string;
  hook: string | null;
  format: string | null;
  offer: string | null;
  tone: string | null;
  angle: string | null;
  headline: string | null;
  primary_text: string | null;
  description: string | null;
  call_to_action: string | null;
  image_hash: string | null;
  video_id: string | null;
  created_at: number;
};

export type HypothesisRow = {
  id: number;
  hypothesis: string;
  test_type: string;
  variant_a_id: string | null;
  variant_b_id: string | null;
  variant_a_dna: string | null;
  variant_b_dna: string | null;
  metric: string;
  result: string | null;
  confidence: number | null;
  p_value: number | null;
  spend_a_paise: number | null;
  spend_b_paise: number | null;
  conversions_a: number | null;
  conversions_b: number | null;
  lesson: string | null;
  tags: string | null;
  status: string;
  created_at: number;
  concluded_at: number | null;
};

export type DailyMetricsRow = {
  id: number;
  entity_type: string;
  entity_id: string;
  account_id: string;
  date: string;
  spend_paise: number;
  impressions: number;
  clicks: number;
  reach: number;
  frequency: number;
  purchases: number;
  revenue_paise: number;
  leads: number;
  add_to_carts: number;
  initiates_checkout: number;
  cpa_paise: number | null;
  roas: number | null;
  ctr: number | null;
  cpc_paise: number | null;
  cpm_paise: number | null;
  cvr: number | null;
  ctr_link_clicks: number | null;
  outbound_clicks: number;
  landing_page_views: number;
  video_plays: number;
  video_p25_watched: number;
  video_p50_watched: number;
  video_p75_watched: number;
  video_p100_watched: number;
  thruplays: number;
  cost_per_thruplay_paise: number | null;
  data_source: string;
  fetched_at: number;
};

export type SpendCapRow = {
  id: number;
  scope: string;
  entity_id: string | null;
  limit_paise: number;
  current_spend_paise: number;
  period_start: number;
  period_end: number;
  is_active: number;
  alert_threshold_pct: number;
  hard_stop: number;
  created_at: number;
  updated_at: number;
};

export type ApprovalQueueRow = {
  id: number;
  action_type: string;
  entity_type: string | null;
  entity_id: string | null;
  payload: string;
  risk_level: string;
  reason: string;
  data_summary: string;
  confidence: number;
  recommending_agent: string;
  skeptic_notes: string | null;
  status: string;
  requested_by: string;
  approved_by: string | null;
  created_at: number;
  decided_at: number | null;
  executed_at: number | null;
  rollback_payload: string | null;
  execution_error: string | null;
  idempotency_key: string;
};

export type DecisionLogRow = {
  id: number;
  agent: string;
  action: string;
  input_summary: string | null;
  output_summary: string | null;
  reasoning: string | null;
  confidence: number | null;
  risk_level: string | null;
  metadata: string | null;
  timestamp: number;
};

export type IdempotencyKeyRow = {
  key: string;
  action_type: string;
  result: string | null;
  status: string;
  created_at: number;
  expires_at: number;
};

export type AgentRunRow = {
  id: number;
  agent: string;
  run_type: string;
  status: string;
  input_summary: string | null;
  output_summary: string | null;
  error: string | null;
  duration_ms: number | null;
  started_at: number;
  completed_at: number | null;
};

// ============================================
// PREPARED STATEMENT HELPERS (using db.prepare)
// ============================================

interface PreparedStatements {
  campaigns: {
    insert: Awaited<ReturnType<Database['prepare']>>;
    update: Awaited<ReturnType<Database['prepare']>>;
    getById: Awaited<ReturnType<Database['prepare']>>;
    getByAccount: Awaited<ReturnType<Database['prepare']>>;
    getActive: Awaited<ReturnType<Database['prepare']>>;
  };
  ad_sets: {
    insert: Awaited<ReturnType<Database['prepare']>>;
    update: Awaited<ReturnType<Database['prepare']>>;
    getByCampaign: Awaited<ReturnType<Database['prepare']>>;
    getById: Awaited<ReturnType<Database['prepare']>>;
  };
  ads: {
    insert: Awaited<ReturnType<Database['prepare']>>;
    update: Awaited<ReturnType<Database['prepare']>>;
    getByAdSet: Awaited<ReturnType<Database['prepare']>>;
    getById: Awaited<ReturnType<Database['prepare']>>;
  };
  creative_dna: {
    upsert: Awaited<ReturnType<Database['prepare']>>;
    getByAdId: Awaited<ReturnType<Database['prepare']>>;
  };
  hypothesis: {
    insert: Awaited<ReturnType<Database['prepare']>>;
    update: Awaited<ReturnType<Database['prepare']>>;
    getRunning: Awaited<ReturnType<Database['prepare']>>;
    getByType: Awaited<ReturnType<Database['prepare']>>;
  };
  daily_metrics: {
    insert: Awaited<ReturnType<Database['prepare']>>;
    update: Awaited<ReturnType<Database['prepare']>>;
    getByEntity: Awaited<ReturnType<Database['prepare']>>;
    getAccountDaily: Awaited<ReturnType<Database['prepare']>>;
  };
  spend_caps: {
    insert: Awaited<ReturnType<Database['prepare']>>;
    update: Awaited<ReturnType<Database['prepare']>>;
    getActive: Awaited<ReturnType<Database['prepare']>>;
    getByScope: Awaited<ReturnType<Database['prepare']>>;
  },
  approval: {
    insert: Awaited<ReturnType<Database['prepare']>>;
    updateStatus: Awaited<ReturnType<Database['prepare']>>;
    getPending: Awaited<ReturnType<Database['prepare']>>;
    getByIdempotency: Awaited<ReturnType<Database['prepare']>>;
  };
  decision_log: {
    insert: Awaited<ReturnType<Database['prepare']>>;
  };
  idempotency: {
    insert: Awaited<ReturnType<Database['prepare']>>;
    get: Awaited<ReturnType<Database['prepare']>>;
    cleanup: Awaited<ReturnType<Database['prepare']>>;
  };
  agent_runs: {
    insert: Awaited<ReturnType<Database['prepare']>>;
    update: Awaited<ReturnType<Database['prepare']>>;
  };
  scheduler: {
    get: Awaited<ReturnType<Database['prepare']>>;
    set: Awaited<ReturnType<Database['prepare']>>;
  };
}

let preparedStatements: PreparedStatements | null = null;

export async function getPreparedStatements(db: Database): Promise<PreparedStatements> {
  if (!preparedStatements) {
    preparedStatements = {
      campaigns: {
        insert: await db.prepare(`
          INSERT INTO campaigns (id, account_id, name, objective, status, bid_strategy,
            daily_budget_paise, lifetime_budget_paise, target_cpa_paise, target_roas,
            optimization_goal, special_ad_categories, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `),
        update: await db.prepare(`
          UPDATE campaigns SET
            name = ?, objective = ?, status = ?,
            bid_strategy = ?, daily_budget_paise = ?,
            lifetime_budget_paise = ?, target_cpa_paise = ?,
            target_roas = ?, optimization_goal = ?,
            special_ad_categories = ?, updated_at = ?
          WHERE id = ?
        `),
        getById: await db.prepare('SELECT * FROM campaigns WHERE id = ? AND deleted_at IS NULL'),
        getByAccount: await db.prepare('SELECT * FROM campaigns WHERE account_id = ? AND deleted_at IS NULL ORDER BY created_at DESC'),
        getActive: await db.prepare('SELECT * FROM campaigns WHERE account_id = ? AND status = "ACTIVE" AND deleted_at IS NULL'),
      },
      ad_sets: {
        insert: await db.prepare(`
          INSERT INTO ad_sets (id, campaign_id, account_id, name, targeting_spec,
            daily_budget_paise, lifetime_budget_paise, bid_amount_paise, billing_event,
            optimization_goal, pacing_type, start_time, end_time, status, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `),
        update: await db.prepare(`
          UPDATE ad_sets SET
            name = ?, targeting_spec = ?,
            daily_budget_paise = ?, lifetime_budget_paise = ?,
            bid_amount_paise = ?, billing_event = ?,
            optimization_goal = ?, pacing_type = ?,
            start_time = ?, end_time = ?, status = ?, updated_at = ?
          WHERE id = ?
        `),
        getByCampaign: await db.prepare('SELECT * FROM ad_sets WHERE campaign_id = ? AND deleted_at IS NULL ORDER BY created_at DESC'),
        getById: await db.prepare('SELECT * FROM ad_sets WHERE id = ? AND deleted_at IS NULL'),
      },
      ads: {
        insert: await db.prepare(`
          INSERT INTO ads (id, ad_set_id, campaign_id, account_id, name, creative_id,
            creative_spec, status, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `),
        update: await db.prepare(`
          UPDATE ads SET
            name = ?, creative_id = ?, creative_spec = ?,
            status = ?, updated_at = ?
          WHERE id = ?
        `),
        getByAdSet: await db.prepare('SELECT * FROM ads WHERE ad_set_id = ? AND deleted_at IS NULL ORDER BY created_at DESC'),
        getById: await db.prepare('SELECT * FROM ads WHERE id = ? AND deleted_at IS NULL'),
      },
      creative_dna: {
        upsert: await db.prepare(`
          INSERT INTO creative_dna (ad_id, hook, format, offer, tone, angle,
            headline, primary_text, description, call_to_action, image_hash, video_id, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(ad_id) DO UPDATE SET
            hook = ?, format = ?, offer = ?, tone = ?, angle = ?,
            headline = ?, primary_text = ?, description = ?,
            call_to_action = ?, image_hash = ?, video_id = ?
        `),
        getByAdId: await db.prepare('SELECT * FROM creative_dna WHERE ad_id = ?'),
      },
      hypothesis: {
        insert: await db.prepare(`
          INSERT INTO hypothesis_log (hypothesis, test_type, variant_a_id, variant_b_id,
            variant_a_dna, variant_b_dna, metric, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `),
        update: await db.prepare(`
          UPDATE hypothesis_log SET
            result = ?, confidence = ?, p_value = ?,
            spend_a_paise = ?, spend_b_paise = ?,
            conversions_a = ?, conversions_b = ?,
            lesson = ?, tags = ?, status = ?, concluded_at = ?
          WHERE id = ?
        `),
        getRunning: await db.prepare('SELECT * FROM hypothesis_log WHERE status = "RUNNING" ORDER BY created_at DESC'),
        getByType: await db.prepare('SELECT * FROM hypothesis_log WHERE test_type = ? ORDER BY created_at DESC LIMIT 50'),
      },
      daily_metrics: {
        // Use separate INSERT and UPDATE statements to avoid ON CONFLICT issues
        insert: await db.prepare(`
          INSERT INTO daily_metrics (entity_type, entity_id, account_id, date,
            spend_paise, impressions, clicks, reach, frequency, purchases, revenue_paise,
            leads, add_to_carts, initiates_checkout, cpa_paise, roas, ctr, cpc_paise,
            cpm_paise, cvr, ctr_link_clicks, outbound_clicks, landing_page_views,
            video_plays, video_p25_watched, video_p50_watched, video_p75_watched,
            video_p100_watched, thruplays, cost_per_thruplay_paise, data_source, fetched_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `),
        update: await db.prepare(`
          UPDATE daily_metrics SET
            spend_paise = ?, impressions = ?, clicks = ?,
            reach = ?, frequency = ?, purchases = ?,
            revenue_paise = ?, leads = ?, add_to_carts = ?,
            initiates_checkout = ?, cpa_paise = ?, roas = ?,
            ctr = ?, cpc_paise = ?, cpm_paise = ?, cvr = ?,
            ctr_link_clicks = ?, outbound_clicks = ?,
            landing_page_views = ?, video_plays = ?,
            video_p25_watched = ?, video_p50_watched = ?,
            video_p75_watched = ?, video_p100_watched = ?,
            thruplays = ?, cost_per_thruplay_paise = ?,
            data_source = ?, fetched_at = ?
          WHERE entity_type = ? AND entity_id = ? AND date = ?
        `),
        getByEntity: await db.prepare(`
          SELECT * FROM daily_metrics
          WHERE entity_type = ? AND entity_id = ? AND date >= ? AND date <= ?
          ORDER BY date DESC
        `),
        getAccountDaily: await db.prepare(`
          SELECT * FROM daily_metrics
          WHERE entity_type = 'campaign' AND account_id = ? AND date >= ? AND date <= ?
          ORDER BY date DESC
        `),
      },
      spend_caps: {
        insert: await db.prepare(`
          INSERT INTO spend_caps (scope, entity_id, limit_paise, current_spend_paise,
            period_start, period_end, is_active, alert_threshold_pct, hard_stop, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `),
        update: await db.prepare(`
          UPDATE spend_caps SET
            limit_paise = ?, current_spend_paise = ?,
            is_active = ?, alert_threshold_pct = ?,
            hard_stop = ?, updated_at = ?
          WHERE scope = ? AND entity_id = ? AND period_start = ?
        `),
        getActive: await db.prepare('SELECT * FROM spend_caps WHERE is_active = 1 AND period_end > ?'),
        getByScope: await db.prepare('SELECT * FROM spend_caps WHERE scope = ? AND entity_id = ? AND is_active = 1 ORDER BY period_start DESC LIMIT 1'),
      },
      approval: {
        insert: await db.prepare(`
          INSERT INTO approval_queue (action_type, entity_type, entity_id, payload,
            risk_level, reason, data_summary, confidence, recommending_agent,
            skeptic_notes, status, requested_by, created_at, idempotency_key)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `),
        updateStatus: await db.prepare(`
          UPDATE approval_queue SET
            status = ?, decided_at = ?, approved_by = ?,
            executed_at = ?, rollback_payload = ?,
            execution_error = ?
          WHERE id = ?
        `),
        getPending: await db.prepare('SELECT * FROM approval_queue WHERE status = "PENDING" ORDER BY risk_level DESC, created_at ASC'),
        getByIdempotency: await db.prepare('SELECT * FROM approval_queue WHERE idempotency_key = ?'),
      },
      decision_log: {
        insert: await db.prepare(`
          INSERT INTO decision_log (agent, action, input_summary, output_summary,
            reasoning, confidence, risk_level, metadata, timestamp)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `),
      },
      idempotency: {
        insert: await db.prepare(`
          INSERT INTO idempotency_keys (key, action_type, result, status, created_at, expires_at)
          VALUES (?, ?, ?, ?, ?, ?)
        `),
        get: await db.prepare('SELECT * FROM idempotency_keys WHERE key = ?'),
        cleanup: await db.prepare('DELETE FROM idempotency_keys WHERE expires_at < ?'),
      },
      agent_runs: {
        insert: await db.prepare(`
          INSERT INTO agent_runs (agent, run_type, status, input_summary, output_summary,
            error, duration_ms, started_at, completed_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `),
        update: await db.prepare(`
          UPDATE agent_runs SET
            status = ?, output_summary = ?, error = ?,
            duration_ms = ?, completed_at = ?
          WHERE id = ?
        `),
      },
      scheduler: {
        get: await db.prepare('SELECT value FROM scheduler_state WHERE key = ?'),
        set: await db.prepare(`
          INSERT INTO scheduler_state (key, value, updated_at)
          VALUES (?, ?, ?)
          ON CONFLICT(key) DO UPDATE SET value = ?, updated_at = ?
        `),
      },
    };
  }
  return preparedStatements;
}