export { upsertDailyMetrics } from '../../src/db/migrate.js';
import type { Database } from 'sqlite';

const columns = {
  campaigns: 'id account_id name objective status bid_strategy daily_budget_paise target_cpa_paise optimization_goal created_at updated_at deleted_at',
  ads: 'id ad_set_id campaign_id account_id name creative_id status created_at updated_at deleted_at',
  creative_dna: 'ad_id hook format offer tone angle headline primary_text description call_to_action image_hash video_id created_at',
  daily_metrics: 'entity_type entity_id account_id date spend_paise impressions clicks reach frequency purchases revenue_paise cpa_paise roas ctr cpc_paise cpm_paise cvr ctr_link_clicks outbound_clicks landing_page_views video_plays video_p25_watched video_p50_watched video_p75_watched video_p100_watched thruplays cost_per_thruplay_paise',
};

export async function insertFixture(db: Database, table: keyof typeof columns, ...values: unknown[]) {
  let names = columns[table].split(' ');
  if (table === 'ads') {
    const [, adSet, campaign, account] = values;
    await db.run("INSERT OR IGNORE INTO campaigns(id,account_id,name,objective,status,daily_budget_paise,created_at,updated_at) VALUES(?,?,'Fixture','SALES','ACTIVE',100000,1,1)", campaign, account);
    await db.run("INSERT OR IGNORE INTO ad_sets(id,campaign_id,account_id,name,targeting_spec,status,created_at,updated_at) VALUES(?,?,?,'Fixture','{}','ACTIVE',1,1)", adSet,campaign,account);
  }
  if (table === 'daily_metrics') {
    const source = values.at(-2);
    const fetched = values.at(-1);
    values = [...values.slice(0, -2).slice(0, names.length), source, fetched];
    names = [...names.slice(0, values.length - 2), 'data_source', 'fetched_at'];
  }
  await db.run(`INSERT OR REPLACE INTO ${table}(${names.join(',')}) VALUES(${names.map(() => '?').join(',')})`, ...values);
}
