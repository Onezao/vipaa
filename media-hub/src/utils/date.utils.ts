/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError } from '@topeetop/shared-core';

export const BEIJING_TIMEZONE = 'Asia/Shanghai';

const beijingDateFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: BEIJING_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/**
 * Formats a Date into a YYYY-MM-DD natural calendar date string in Asia/Shanghai (UTC+8).
 */
export function getBeijingDate(now: Date = new Date()): string {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw new ApiError('Invalid Date instance for Beijing date conversion', 400, 'INVALID_DATE');
  }

  const parts = beijingDateFormatter.formatToParts(now);
  const year = parts.find((part) => part.type === 'year')?.value;
  const month = parts.find((part) => part.type === 'month')?.value;
  const day = parts.find((part) => part.type === 'day')?.value;

  if (!year || !month || !day) {
    throw new ApiError('Failed to format Beijing calendar date', 500, 'BEIJING_DATE_FORMAT_ERROR');
  }

  return `${year}-${month}-${day}`;
}
