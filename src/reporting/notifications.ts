// ============================================
// NOTIFICATIONS - Email, Slack, Console
// ============================================

import { getConfig } from '../config/index.js';
import { logger } from '../utils/logging.js';
import { generateHtmlBrief } from './daily_brief.js';

export async function sendDailyBrief(briefText: string, briefHtml: string): Promise<void> {
  const config = getConfig();

  // Always log to console
  console.log(briefText);

  // Send email if configured
  if (config.notifications.email && config.notifications.smtpHost) {
    await sendEmail({
      to: config.notifications.email,
      subject: `Daily Meta Ads Brief - ${new Date().toLocaleDateString()}`,
      text: briefText,
      html: briefHtml,
    });
  }

  // Send Slack if configured
  if (config.notifications.slackWebhookUrl) {
    await sendSlack(briefText);
  }
}

async function sendEmail(params: { to: string; subject: string; text: string; html: string }): Promise<void> {
  try {
    const config = getConfig();
    // In production, use nodemailer or similar
    // This is a placeholder implementation
    logger.info({ to: params.to }, 'Email would be sent (placeholder)');
  } catch (error) {
    logger.error({ error: (error as Error).message }, 'Failed to send email');
  }
}

async function sendSlack(text: string): Promise<void> {
  try {
    const config = getConfig();
    const response = await fetch(config.notifications.slackWebhookUrl!, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: text.substring(0, 3000), // Slack limit
        mrkdwn: true,
      }),
    });

    if (!response.ok) {
      throw new Error(`Slack webhook failed: ${response.status}`);
    }
  } catch (error) {
    logger.error({ error: (error as Error).message }, 'Failed to send Slack notification');
  }
}

export async function sendAlert(message: string, level: 'INFO' | 'WARNING' | 'CRITICAL' = 'INFO'): Promise<void> {
  const config = getConfig();

  const prefix = level === 'CRITICAL' ? '🔴 CRITICAL' : level === 'WARNING' ? '🟡 WARNING' : '🔵 INFO';
  const fullMessage = `${prefix}: ${message}`;

  console.log(fullMessage);

  if (config.notifications.slackWebhookUrl) {
    await fetch(config.notifications.slackWebhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: fullMessage,
        mrkdwn: true,
      }),
    }).catch(e => logger.error({ error: e.message }, 'Slack alert failed'));
  }

  if (config.notifications.email && level === 'CRITICAL') {
    await sendEmail({
      to: config.notifications.email,
      subject: `[CRITICAL] Meta Ads Alert: ${message}`,
      text: fullMessage,
      html: `<p>${fullMessage}</p>`,
    }).catch(e => logger.error({ error: e.message }, 'Email alert failed'));
  }
}

export async function sendKillSwitchNotification(reason: string): Promise<void> {
  await sendAlert(`Kill switch engaged: ${reason}`, 'CRITICAL');
}

export async function sendSpendCapAlert(pctUsed: number, scope: 'daily' | 'monthly'): Promise<void> {
  const level = pctUsed >= 100 ? 'CRITICAL' : pctUsed >= 90 ? 'WARNING' : 'INFO';
  await sendAlert(`Spend cap ${scope} at ${pctUsed.toFixed(0)}%`, level);
}