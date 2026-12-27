/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import {
  BEIJING_TIMEZONE,
  formatBeijingDate,
  formatBeijingDateTime,
} from '@/utils/beijingTime';

describe('beijingTime utilities', () => {
  it('uses Asia/Shanghai timezone constant', () => {
    expect(BEIJING_TIMEZONE).toBe('Asia/Shanghai');
  });

  it('rolls UTC evening timestamps forward to the next Beijing calendar day', () => {
    expect(formatBeijingDate('2026-12-27T16:30:00.000Z')).toBe('2026-12-28');
    expect(formatBeijingDateTime('2026-12-27T16:30:00.000Z')).toBe('2026-12-28 00:30');
  });

  it('keeps timestamps just before UTC+8 midnight on the same Beijing calendar day', () => {
    expect(formatBeijingDate('2026-12-27T15:59:00.000Z')).toBe('2026-12-27');
    expect(formatBeijingDateTime('2026-12-27T15:59:00.000Z')).toBe('2026-12-27 23:59');
  });

  it('accepts Date objects as input', () => {
    const sampleDate = new Date('2026-01-01T00:05:00.000Z');
    expect(formatBeijingDate(sampleDate)).toBe('2026-01-01');
    expect(formatBeijingDateTime(sampleDate)).toBe('2026-01-01 08:05');
  });

  it('returns empty string for invalid inputs', () => {
    expect(formatBeijingDate('not-a-date')).toBe('');
    expect(formatBeijingDateTime('not-a-date')).toBe('');
    expect(formatBeijingDate(new Date('invalid'))).toBe('');
  });
});
