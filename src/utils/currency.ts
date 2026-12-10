// ============================================
// CURRENCY UTILITIES
// All internal calculations in PAISE (1/100 of base currency)
// ============================================

export const PAISE_PER_UNIT = 100;

export function toPaise(amount: number): number {
  return Math.round(amount * PAISE_PER_UNIT);
}

export function fromPaise(paise: number): number {
  return paise / PAISE_PER_UNIT;
}

export function formatPaise(paise: number, currency: string = 'INR', locale: string = 'en-IN'): string {
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(fromPaise(paise));
}

export function formatPaiseCompact(paise: number, currency: string = 'INR'): string {
  const amount = fromPaise(paise);
  if (amount >= 10000000) { // 1 crore
    return `₹${(amount / 10000000).toFixed(1)}Cr`;
  }
  if (amount >= 100000) { // 1 lakh
    return `₹${(amount / 100000).toFixed(1)}L`;
  }
  if (amount >= 1000) {
    return `₹${(amount / 1000).toFixed(1)}K`;
  }
  return `₹${amount.toFixed(0)}`;
}

export function parseCurrencyString(str: string): number {
  // Parse strings like "₹2,000" or "INR 2000" or "2000"
  const cleaned = str.replace(/[₹,\s]/g, '').replace(/INR/gi, '');
  const amount = parseFloat(cleaned);
  return isNaN(amount) ? 0 : toPaise(amount);
}

export function calculateCPA(spendPaise: number, conversions: number): number | null {
  if (conversions <= 0) return null;
  return Math.round(spendPaise / conversions);
}

export function calculateROAS(revenuePaise: number, spendPaise: number): number | null {
  if (spendPaise <= 0) return null;
  return revenuePaise / spendPaise;
}

export function calculateCTR(clicks: number, impressions: number): number {
  if (impressions <= 0) return 0;
  return clicks / impressions;
}

export function calculateCPC(spendPaise: number, clicks: number): number | null {
  if (clicks <= 0) return null;
  return Math.round(spendPaise / clicks);
}

export function calculateCPM(spendPaise: number, impressions: number): number | null {
  if (impressions <= 0) return null;
  return Math.round((spendPaise / impressions) * 1000);
}

export function calculateCVR(conversions: number, clicks: number): number | null {
  if (clicks <= 0) return null;
  return conversions / clicks;
}

export function calculateFrequency(impressions: number, reach: number): number {
  if (reach <= 0) return 0;
  return impressions / reach;
}

export function calculateBudgetUtilization(spentPaise: number, budgetPaise: number): number {
  if (budgetPaise <= 0) return 0;
  return spentPaise / budgetPaise;
}

export function calculateBudgetDelta(currentPaise: number, proposedPaise: number): number {
  if (currentPaise === 0) return 0;
  return (proposedPaise - currentPaise) / currentPaise;
}

export function clampBudgetChange(
  currentPaise: number,
  proposedPaise: number,
  maxChangePct: number
): number {
  const maxIncrease = currentPaise * (1 + maxChangePct / 100);
  const maxDecrease = currentPaise * (1 - maxChangePct / 100);
  return Math.max(maxDecrease, Math.min(maxIncrease, proposedPaise));
}

export function roundToNearest(paise: number, nearest: number = 100): number {
  return Math.round(paise / nearest) * nearest;
}