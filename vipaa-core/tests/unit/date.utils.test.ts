/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError } from '@topeetop/shared-core';
import {
  BEIJING_TIMEZONE,
  addDaysToDateKey,
  getBeijingDate,
  getBeijingDateUtcRange,
  getBeijingHourKey,
} from '../../src/modules/shared/date.utils.js';

describe('dateUtils', () => {
  it('uses Asia/Shanghai as the fixed Beijing timezone', () => {
    expect(BEIJING_TIMEZONE).toBe('Asia/Shanghai');
  });

  describe('getBeijingDate', () => {
    it('returns previous day right before UTC+8 midnight', () => {
      expect(getBeijingDate(new Date('2026-12-26T15:59:59.999Z'))).toBe('2026-12-26');
    });

    it('rolls over to next day exactly at UTC+8 midnight', () => {
      expect(getBeijingDate(new Date('2026-12-26T16:00:00.000Z'))).toBe('2026-12-27');
    });
  });

  describe('getBeijingHourKey', () => {
    it('formats YYYY-MM-DDTHH strictly in Asia/Shanghai', () => {
      expect(getBeijingHourKey(new Date('2026-12-26T15:59:59.000Z'))).toBe('2026-12-26T23');
      expect(getBeijingHourKey(new Date('2026-12-26T16:00:00.000Z'))).toBe('2026-12-27T00');
      expect(getBeijingHourKey(new Date('2026-12-27T01:30:00.000Z'))).toBe('2026-12-27T09');
    });
  });

  describe('addDaysToDateKey', () => {
    it('handles year boundary forward and backward', () => {
      expect(addDaysToDateKey('2026-12-31', 1)).toBe('2027-01-01');
      expect(addDaysToDateKey('2027-01-01', -1)).toBe('2026-12-31');
    });

    it('handles leap year February 29', () => {
      expect(addDaysToDateKey('2024-02-28', 1)).toBe('2024-02-29');
      expect(addDaysToDateKey('2024-02-29', 1)).toBe('2024-03-01');
      expect(addDaysToDateKey('2026-02-28', 1)).toBe('2026-03-01');
    });

    it('throws INVALID_DATE_KEY for malformed or impossible date keys', () => {
      expect(() => addDaysToDateKey('2026/12/27', 1)).toThrow(ApiError);
      expect(() => addDaysToDateKey('2026-02-30', 1)).toThrow(ApiError);
      try {
        addDaysToDateKey('invalid', 1);
      } catch (error) {
        expect(ApiError.isApiError(error)).toBe(true);
        expect((error as ApiError).errorCode).toBe('INVALID_DATE_KEY');
        expect((error as ApiError).statusCode).toBe(400);
      }
    });
  });

  describe('getBeijingDateUtcRange', () => {
    it('converts Beijing date key to exact UTC half-open range', () => {
      expect(getBeijingDateUtcRange('2026-12-27')).toEqual({
        startUtc: '2026-12-26T16:00:00.000Z',
        endUtc: '2026-12-27T16:00:00.000Z',
      });
    });

    it('throws INVALID_DATE_KEY for invalid input', () => {
      expect(() => getBeijingDateUtcRange('2026-13-01')).toThrow(ApiError);
      try {
        getBeijingDateUtcRange('2026-1-1');
      } catch (error) {
        expect(ApiError.isApiError(error)).toBe(true);
        expect((error as ApiError).errorCode).toBe('INVALID_DATE_KEY');
      }
    });
  });
});
