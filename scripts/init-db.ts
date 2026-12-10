// ============================================
// DATABASE INITIALIZATION SCRIPT
// Run: npx tsx scripts/init-db.ts
// ============================================

import { getDatabase, closeDatabase } from '../src/db/migrate.js';
import { getConfig } from '../src/config/index.js';
import { logger } from '../src/utils/logging.js';

async function initDatabase(): Promise<void> {
  try {
    const config = getConfig();
    logger.info({ dbPath: config.database.path }, 'Initializing database');

    // This will trigger migrations via getDatabase()
    const db = await getDatabase();

    // Verify tables exist
    const tables = await db.all(`
      SELECT name FROM sqlite_master
      WHERE type='table' AND name NOT LIKE 'sqlite_%'
      ORDER BY name
    `) as Array<{ name: string }>;

    logger.info({ tables: tables.map(t => t.name) }, 'Database tables created');

    // Create default spend caps
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const todayStart = today.getTime();
    const todayEnd = todayStart + 86400000;

    const monthStart = new Date(today.getFullYear(), today.getMonth(), 1).getTime();
    const monthEnd = new Date(today.getFullYear(), today.getMonth() + 1, 1).getTime();

    await db.run(`
      INSERT OR IGNORE INTO spend_caps (scope, entity_id, limit_paise, current_spend_paise, period_start, period_end, is_active, alert_threshold_pct, hard_stop, created_at, updated_at)
      VALUES ('daily', NULL, ?, 0, ?, ?, 1, 80, 1, ?, ?)
    `, config.safety.dailySpendCapPaise, todayStart, todayEnd, Date.now(), Date.now());

    await db.run(`
      INSERT OR IGNORE INTO spend_caps (scope, entity_id, limit_paise, current_spend_paise, period_start, period_end, is_active, alert_threshold_pct, hard_stop, created_at, updated_at)
      VALUES ('monthly', NULL, ?, 0, ?, ?, 1, 80, 1, ?, ?)
    `, config.safety.monthlySpendCapPaise, monthStart, monthEnd, Date.now(), Date.now());

    logger.info('Default spend caps created');

    await closeDatabase();
    logger.info('Database initialization complete');
  } catch (error) {
    logger.error({ error: (error as Error).message, stack: (error as Error).stack }, 'Database initialization failed');
    await closeDatabase();
    process.exit(1);
  }
}

initDatabase();