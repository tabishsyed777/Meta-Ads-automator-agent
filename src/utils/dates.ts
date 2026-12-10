// ============================================
// DATE / TIMEZONE UTILITIES
// Meta reports in account timezone; we store UTC ms
// ============================================

import { getConfig } from '../config/index.js';

export function getAccountTimezone(): string {
  const config = getConfig();
  return config.meta.accountTimezone;
}

export function nowInAccountTz(): Date {
  const tz = getAccountTimezone();
  return new Date(new Date().toLocaleString('en-US', { timeZone: tz }));
}

export function toAccountDate(date: Date = new Date()): string {
  const tz = getAccountTimezone();
  return date.toLocaleDateString('en-CA', { timeZone: tz }); // YYYY-MM-DD
}

export function toAccountDateString(date: Date = new Date()): string {
  return toAccountDate(date);
}

export function fromAccountDate(dateStr: string): Date {
  // dateStr is YYYY-MM-DD in account timezone
  const tz = getAccountTimezone();
  // Parse as local date in account TZ, return UTC midnight
  const [year, month, day] = dateStr.split('-').map(Number) as [number, number, number];
  const date = new Date(Date.UTC(year, month - 1, day));
  // Adjust for timezone offset at that date
  const offset = getTimezoneOffsetAt(date);
  return new Date(date.getTime() + offset * 60000);
}

export function getTimezoneOffsetAt(date: Date): number {
  const tz = getAccountTimezone();
  // Get offset in minutes
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    timeZoneName: 'short',
  });
  const parts = formatter.formatToParts(date);
  const tzPart = parts.find(p => p.type === 'timeZoneName');
  // This is a simplification; for production use a proper tz library
  // India is always UTC+5:30 (no DST)
  if (tz === 'Asia/Kolkata') return 330;
  return 0;
}

export function startOfDayInAccountTz(date: Date = new Date()): Date {
  const dateStr = toAccountDate(date);
  return fromAccountDate(dateStr);
}

export function endOfDayInAccountTz(date: Date = new Date()): Date {
  const start = startOfDayInAccountTz(date);
  return new Date(start.getTime() + 86400000 - 1);
}

export function daysAgo(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() - days);
  return toAccountDate(date);
}

export function daysAgoDate(days: number): Date {
  const date = new Date();
  date.setDate(date.getDate() - days);
  return startOfDayInAccountTz(date);
}

export function formatAccountDate(date: Date, options: Intl.DateTimeFormatOptions = {}): string {
  const tz = getAccountTimezone();
  return date.toLocaleDateString('en-IN', { timeZone: tz, ...options });
}

export function formatAccountDateTime(date: Date): string {
  const tz = getAccountTimezone();
  return date.toLocaleString('en-IN', {
    timeZone: tz,
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

export function unixMsToAccountDate(unixMs: number): string {
  return toAccountDate(new Date(unixMs));
}

export function accountDateToUnixMs(dateStr: string): number {
  return fromAccountDate(dateStr).getTime();
}

export function getDateRange(days: number): { since: string; until: string } {
  const until = toAccountDate(new Date());
  const sinceDate = new Date();
  sinceDate.setDate(sinceDate.getDate() - days);
  const since = toAccountDate(sinceDate);
  return { since, until };
}

export function isTodayInAccountTz(date: Date): boolean {
  return toAccountDate(date) === toAccountDate(new Date());
}

export function isYesterdayInAccountTz(date: Date): boolean {
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  return toAccountDate(date) === toAccountDate(yesterday);
}

export function getDaysDiff(date1: Date, date2: Date): number {
  const d1 = startOfDayInAccountTz(date1).getTime();
  const d2 = startOfDayInAccountTz(date2).getTime();
  return Math.round((d2 - d1) / 86400000);
}

export function addDays(date: Date, days: number): Date {
  const result = new Date(date);
  result.setDate(result.getDate() + days);
  return result;
}

export function subDays(date: Date, days: number): Date {
  return addDays(date, -days);
}

export function startOfWeek(date: Date = new Date()): Date {
  const d = startOfDayInAccountTz(date);
  const day = d.getDay(); // 0 = Sunday
  const diff = d.getDate() - day + (day === 0 ? -6 : 1); // Monday as start
  return new Date(d.setDate(diff));
}

export function startOfMonth(date: Date = new Date()): Date {
  const d = startOfDayInAccountTz(date);
  return new Date(d.getFullYear(), d.getMonth(), 1);
}

export function endOfMonth(date: Date = new Date()): Date {
  const d = startOfDayInAccountTz(date);
  return new Date(d.getFullYear(), d.getMonth() + 1, 0, 23, 59, 59, 999);
}