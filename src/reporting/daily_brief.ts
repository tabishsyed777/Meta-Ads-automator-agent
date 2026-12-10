// ============================================
// DAILY BRIEF GENERATION
// Plain-language summary of what changed, why, and what needs approval
// ============================================

import { getConfig } from '../config/index.js';
import { logger } from '../utils/logging.js';

export interface DailyBriefData {
  date: string;
  accountSummary: {
    spend: number;
    revenue: number;
    purchases: number;
    cpa: number | null;
    roas: number | null;
    activeCampaigns: number;
    activeAdSets: number;
    activeAds: number;
  };
  keyChanges: Array<{
    type: 'BUDGET_CHANGE' | 'PAUSE' | 'ACTIVATE' | 'NEW_CREATIVE' | 'NEW_AUDIENCE';
    entity: string;
    details: string;
    impact: 'POSITIVE' | 'NEGATIVE' | 'NEUTRAL';
  }>;
  alerts: Array<{
    level: 'INFO' | 'WARNING' | 'CRITICAL';
    message: string;
    entity?: string;
  }>;
  pendingApprovals: Array<{
    id: number;
    action: string;
    entity: string;
    reason: string;
    risk: string;
    confidence: number;
  }>;
  hypothesisUpdates: Array<{
    hypothesis: string;
    status: 'RUNNING' | 'CONCLUDED';
    result?: string;
    lesson?: string;
  }>;
  nextSteps: string[];
}

export function generatePlainLanguageBrief(data: DailyBriefData): string {
  const lines: string[] = [];

  // Header
  lines.push('═'.repeat(70));
  lines.push(`  DAILY META ADS BRIEF  •  ${data.date}`);
  lines.push('═'.repeat(70));
  lines.push('');

  // Account Health
  lines.push('📈 ACCOUNT HEALTH');
  lines.push(`   Yesterday you spent ${formatCurrency(data.accountSummary.spend)} and made ${formatCurrency(data.accountSummary.revenue)} in revenue.`);
  lines.push(`   That's ${data.accountSummary.purchases} orders at a CPA of ${data.accountSummary.cpa ? formatCurrency(data.accountSummary.cpa) : 'not yet calculable'} (target: ${formatCurrency(getConfig().campaign.targetCpaPaise)}).`);
  lines.push(`   ROAS is ${data.accountSummary.roas ? data.accountSummary.roas.toFixed(2) + 'x' : 'not yet calculable'}.`);
  lines.push(`   Currently running: ${data.accountSummary.activeCampaigns} campaigns, ${data.accountSummary.activeAdSets} ad sets, ${data.accountSummary.activeAds} ads.`);
  lines.push('');

  // Key Changes
  if (data.keyChanges.length > 0) {
    lines.push('🔄 WHAT CHANGED YESTERDAY');
    for (const change of data.keyChanges) {
      const icon = change.impact === 'POSITIVE' ? '✅' : change.impact === 'NEGATIVE' ? '⚠️' : 'ℹ️';
      lines.push(`   ${icon} ${change.type}: ${change.entity} — ${change.details}`);
    }
    lines.push('');
  }

  // Alerts
  if (data.alerts.length > 0) {
    lines.push('🚨 ALERTS');
    for (const alert of data.alerts) {
      const icon = alert.level === 'CRITICAL' ? '🔴' : alert.level === 'WARNING' ? '🟡' : '🔵';
      lines.push(`   ${icon} ${alert.message}${alert.entity ? ` (${alert.entity})` : ''}`);
    }
    lines.push('');
  }

  // Pending Approvals
  if (data.pendingApprovals.length > 0) {
    lines.push('⏳ NEEDS YOUR APPROVAL');
    for (const approval of data.pendingApprovals) {
      const riskIcon = approval.risk === 'CRITICAL' ? '🔴' : approval.risk === 'HIGH' ? '🟠' : approval.risk === 'MEDIUM' ? '🟡' : '🟢';
      lines.push(`   ${riskIcon} [${approval.id}] ${approval.action} on ${approval.entity}`);
      lines.push(`      Reason: ${approval.reason}`);
      lines.push(`      Confidence: ${Math.round(approval.confidence * 100)}%`);
    }
    lines.push('');
    lines.push('   → Reply with approval IDs to approve, or "reject <id>" to decline');
  } else {
    lines.push('✅ No approvals needed today');
  }
  lines.push('');

  // Hypothesis Updates
  if (data.hypothesisUpdates.length > 0) {
    lines.push('🧪 EXPERIMENT UPDATES');
    for (const hyp of data.hypothesisUpdates) {
      if (hyp.status === 'CONCLUDED') {
        lines.push(`   ✅ "${hyp.hypothesis}" — ${hyp.result}`);
        if (hyp.lesson) lines.push(`      Lesson: ${hyp.lesson}`);
      } else {
        lines.push(`   🔬 "${hyp.hypothesis}" — Still running`);
      }
    }
    lines.push('');
  }

  // Next Steps
  if (data.nextSteps.length > 0) {
    lines.push('🎯 TOMORROW\'S FOCUS');
    for (const step of data.nextSteps) {
      lines.push(`   • ${step}`);
    }
    lines.push('');
  }

  // Footer
  lines.push('─'.repeat(70));
  lines.push(`Mode: ${getConfig().operation.mode}  •  Generated ${new Date().toLocaleTimeString()}`);
  lines.push('═'.repeat(70));

  return lines.join('\n');
}

function formatCurrency(paise: number): string {
  const rupees = paise / 100;
  if (rupees >= 10000000) return `₹${(rupees / 10000000).toFixed(1)}Cr`;
  if (rupees >= 100000) return `₹${(rupees / 100000).toFixed(1)}L`;
  if (rupees >= 1000) return `₹${(rupees / 1000).toFixed(1)}K`;
  return `₹${rupees.toLocaleString()}`;
}

export function generateHtmlBrief(data: DailyBriefData): string {
  // HTML version for email
  return `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; line-height: 1.6; color: #333; max-width: 600px; margin: 0 auto; padding: 20px; }
    .header { background: linear-gradient(135deg, #1877F2 0%, #0052CC 100%); color: white; padding: 20px; border-radius: 8px 8px 0 0; }
    .content { background: #f8f9fa; padding: 20px; border-radius: 0 0 8px 8px; border: 1px solid #e1e4e8; border-top: none; }
    .section { margin-bottom: 24px; }
    .section h3 { color: #1877F2; margin-top: 0; border-bottom: 1px solid #e1e4e8; padding-bottom: 8px; }
    .metric { display: inline-block; background: white; padding: 12px 16px; border-radius: 6px; margin: 4px 8px 4px 0; box-shadow: 0 1px 2px rgba(0,0,0,0.05); }
    .metric-label { font-size: 12px; color: #666; text-transform: uppercase; }
    .metric-value { font-size: 18px; font-weight: 600; color: #1877F2; }
    .alert { padding: 12px; border-radius: 6px; margin: 8px 0; }
    .alert-critical { background: #fff5f5; border-left: 4px solid #e03e3e; }
    .alert-warning { background: #fffaf0; border-left: 4px solid #ed8936; }
    .alert-info { background: #ebf8ff; border-left: 4px solid #4299e1; }
    .approval { background: white; border: 1px solid #e1e4e8; border-radius: 6px; padding: 16px; margin: 8px 0; }
    .risk-critical { border-left: 4px solid #e03e3e; }
    .risk-high { border-left: 4px solid #ed8936; }
    .risk-medium { border-left: 4px solid #ecc94b; }
    .risk-low { border-left: 4px solid #48bb78; }
    .footer { text-align: center; color: #999; font-size: 12px; margin-top: 24px; }
  </style>
</head>
<body>
  <div class="header">
    <h1 style="margin: 0;">Daily Meta Ads Brief</h1>
    <p style="margin: 8px 0 0; opacity: 0.9;">${data.date}</p>
  </div>
  <div class="content">
    <div class="section">
      <h3>📈 Account Health</h3>
      <div class="metric"><div class="metric-label">Spend</div><div class="metric-value">${formatCurrency(data.accountSummary.spend)}</div></div>
      <div class="metric"><div class="metric-label">Revenue</div><div class="metric-value">${formatCurrency(data.accountSummary.revenue)}</div></div>
      <div class="metric"><div class="metric-label">Orders</div><div class="metric-value">${data.accountSummary.purchases}</div></div>
      <div class="metric"><div class="metric-label">CPA</div><div class="metric-value">${data.accountSummary.cpa ? formatCurrency(data.accountSummary.cpa) : 'N/A'}</div></div>
      <div class="metric"><div class="metric-label">ROAS</div><div class="metric-value">${data.accountSummary.roas ? data.accountSummary.roas.toFixed(2) + 'x' : 'N/A'}</div></div>
    </div>

    ${data.keyChanges.length > 0 ? `
    <div class="section">
      <h3>🔄 What Changed</h3>
      ${data.keyChanges.map(c => `<p><strong>${c.type}:</strong> ${c.entity} — ${c.details}</p>`).join('')}
    </div>
    ` : ''}

    ${data.alerts.length > 0 ? `
    <div class="section">
      <h3>🚨 Alerts</h3>
      ${data.alerts.map(a => `<div class="alert alert-${a.level.toLowerCase()}">${a.message}${a.entity ? ` <em>(${a.entity})</em>` : ''}</div>`).join('')}
    </div>
    ` : ''}

    ${data.pendingApprovals.length > 0 ? `
    <div class="section">
      <h3>⏳ Needs Approval</h3>
      ${data.pendingApprovals.map(a => `
        <div class="approval risk-${a.risk.toLowerCase()}">
          <strong>#${a.id}: ${a.action} on ${a.entity}</strong><br>
          Reason: ${a.reason}<br>
          Confidence: ${Math.round(a.confidence * 100)}%
        </div>
      `).join('')}
    </div>
    ` : '<div class="section"><h3>✅ No Approvals Needed</h3><p>All systems running smoothly.</p></div>'}

    ${data.hypothesisUpdates.length > 0 ? `
    <div class="section">
      <h3>🧪 Experiment Updates</h3>
      ${data.hypothesisUpdates.map(h => `<p><strong>${h.status === 'CONCLUDED' ? '✅' : '🔬'} ${h.hypothesis}</strong>${h.result ? ` — ${h.result}` : ' — Still running'}${h.lesson ? `<br><em>Lesson: ${h.lesson}</em>` : ''}</p>`).join('')}
    </div>
    ` : ''}

    ${data.nextSteps.length > 0 ? `
    <div class="section">
      <h3>🎯 Tomorrow's Focus</h3>
      <ul>${data.nextSteps.map(s => `<li>${s}</li>`).join('')}</ul>
    </div>
    ` : ''}

    <div class="footer">
      Mode: ${getConfig().operation.mode} • Generated at ${new Date().toLocaleTimeString()}
    </div>
  </div>
</body>
</html>
  `.trim();
}