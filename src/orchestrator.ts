// ============================================
// MAIN ENTRY POINT
// Runs the orchestrator agent on a schedule
// ============================================

import cron from 'node-cron';
import { OrchestratorAgent } from './agents/orchestrator.js';
import { getConfig } from './config/index.js';
import { logger } from './utils/logging.js';
import { sendDailyBrief } from './reporting/notifications.js';
import { generateHtmlBrief } from './reporting/daily_brief.js';
import { closeDatabase } from './db/migrate.js';

let isRunning = false;

async function runDailyJob(): Promise<void> {
  if (isRunning) {
    logger.warn('Previous run still in progress, skipping');
    return;
  }

  isRunning = true;
  const startTime = Date.now();

  try {
    const orchestrator = new OrchestratorAgent();
    const context = {
      runId: `run_${Date.now()}`,
      timestamp: Date.now(),
      trigger: 'SCHEDULED' as const,
    };

    const result = await orchestrator.execute(context);

    if (result.success && result.data) {
      // Send daily brief
      const brief = result.data.dailyBrief;
      const escaped = brief.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
      await sendDailyBrief(brief, '<pre>' + escaped + '</pre>');
    } else {
      throw new Error(result.error || 'Daily run failed');
    }
  } catch (error) {
    logger.error({ error: (error as Error).message, stack: (error as Error).stack }, 'Daily job crashed');
    throw error;
  } finally {
    isRunning = false;
    const duration = Date.now() - startTime;
    logger.info({ durationMs: duration }, 'Daily job completed');
  }
}

async function runOnce(): Promise<void> {
  logger.info('Running once (manual trigger)');
  await runDailyJob();
}

async function startScheduler(): Promise<void> {
  const config = getConfig();

  // Run daily at 9 AM account timezone
  // Note: cron runs in system timezone, adjust if needed
  const cronTime = '0 9 * * *'; // 9 AM daily

  logger.info({ cronTime, timezone: config.meta.accountTimezone }, 'Starting scheduler');

  // Run once on startup (for testing)
  await runDailyJob();

  // Schedule daily runs
  cron.schedule(cronTime, async () => {
    await runDailyJob();
  }, {
    timezone: config.meta.accountTimezone,
  });

  logger.info('Scheduler started. Press Ctrl+C to stop.');

  // Keep process alive
  process.on('SIGINT', async () => {
    logger.info('Shutting down...');
    closeDatabase();
    process.exit(0);
  });
}

// CLI entry point
const args = process.argv.slice(2);

if (args.includes('--once') || args.includes('-o')) {
  runOnce().then(async () => {
    await closeDatabase();
  }).catch(async err => {
    logger.error({ error: err.message }, 'Run failed');
    await closeDatabase();
    process.exitCode = 1;
  });
} else if (args.includes('--help') || args.includes('-h')) {
  console.log(`
Meta Ads Automator

Usage:
  npm start           Start scheduler (runs daily at 9 AM)
  npm start --once    Run once immediately
  npm start --help    Show this help

Environment:
  Copy .env.example to .env and configure your Meta API credentials
  `);
  process.exit(0);
} else {
  startScheduler().catch(err => {
    logger.error({ error: err.message }, 'Scheduler failed to start');
    process.exit(1);
  });
}