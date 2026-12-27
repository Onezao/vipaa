/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError } from '@topeetop/shared-core';

export const BEIJING_TIMEZONE = 'Asia/Shanghai';

const DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const BEIJING_UTC_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const beijingDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: BEIJING_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const beijingHourFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: BEIJING_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  hourCycle: 'h23',
});

function parseDateKeyToUtcMidnightMs(dateKey: string): number {
  if (!DATE_KEY_PATTERN.test(dateKey)) {
    throw new ApiError('Invalid date key format', 400, 'INVALID_DATE_KEY');
  }
  const [yearStr, monthStr, dayStr] = dateKey.split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);
  const utcMs = Date.UTC(year, month - 1, day);
  const check = new Date(utcMs);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    throw new ApiError('Invalid date key format', 400, 'INVALID_DATE_KEY');
  }
  return utcMs;
}

export function getBeijingDate(now: Date = new Date()): string {
  const parts = beijingDateFormatter.formatToParts(now);
  const year = parts.find((part) => part.type === 'year')?.value;
  const month = parts.find((part) => part.type === 'month')?.value;
  const day = parts.find((part) => part.type === 'day')?.value;
  return `${year}-${month}-${day}`;
}

export function getBeijingHourKey(now: Date = new Date()): string {
  const parts = beijingHourFormatter.formatToParts(now);
  const year = parts.find((part) => part.type === 'year')?.value;
  const month = parts.find((part) => part.type === 'month')?.value;
  const day = parts.find((part) => part.type === 'day')?.value;
  const hour = parts.find((part) => part.type === 'hour')?.value;
  return `${year}-${month}-${day}T${hour}`;
}

export function addDaysToDateKey(dateKey: string, days: number): string {
  const baseMs = parseDateKeyToUtcMidnightMs(dateKey);
  const target = new Date(baseMs + days * DAY_MS);
  const year = String(target.getUTCFullYear()).padStart(4, '0');
  const month = String(target.getUTCMonth() + 1).padStart(2, '0');
  const day = String(target.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function getBeijingDateUtcRange(dateKey: string): {
  startUtc: string;
  endUtc: string;
} {
  const beijingMidnightAsUtcMs = parseDateKeyToUtcMidnightMs(dateKey);
  const startUtcMs = beijingMidnightAsUtcMs - BEIJING_UTC_OFFSET_MS;
  const endUtcMs = startUtcMs + DAY_MS;
  return {
    startUtc: new Date(startUtcMs).toISOString(),
    endUtc: new Date(endUtcMs).toISOString(),
  };
}
