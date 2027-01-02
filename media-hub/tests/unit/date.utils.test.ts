/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError } from '@topeetop/shared-core';
import { BEIJING_TIMEZONE, getBeijingDate } from '../../src/utils/date.utils.js';

describe('date.utils', () => {
  it('uses Asia/Shanghai as the fixed Beijing timezone', () => {
    expect(BEIJING_TIMEZONE).toBe('Asia/Shanghai');
  });

  it('converts UTC timestamps across the Beijing midnight boundary accurately', () => {
    // 2027-01-02 15:59:59 UTC == 2027-01-02 23:59:59 UTC+8
    expect(getBeijingDate(new Date('2027-01-02T15:59:59.000Z'))).toBe('2027-01-02');

    // 2027-01-02 16:00:00 UTC == 2027-01-03 00:00:00 UTC+8
    expect(getBeijingDate(new Date('2027-01-02T16:00:00.000Z'))).toBe('2027-01-03');
  });

  it('handles year boundary rollover in Beijing timezone', () => {
    expect(getBeijingDate(new Date('2026-12-31T16:00:00.000Z'))).toBe('2027-01-01');
  });

  it('throws ApiError on invalid Date input', () => {
    expect(() => getBeijingDate(new Date('invalid-date'))).toThrow(ApiError);
    try {
      getBeijingDate(new Date('invalid-date'));
    } catch (err) {
      expect(ApiError.isApiError(err)).toBe(true);
      if (ApiError.isApiError(err)) {
        expect(err.errorCode).toBe('INVALID_DATE');
      }
    }
  });
});
