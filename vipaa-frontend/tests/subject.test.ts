/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import {
  COMMON_SUBJECT_CODES,
  DEFAULT_SUBJECT_CODE,
  MORE_SUBJECT_CODES,
  SUBJECT_CODES,
  isValidSubjectCode,
  normalizeSubjectCode,
} from '@/utils/subject';

describe('subject catalog utils', () => {
  it('exposes the 11 controlled subject codes in order', () => {
    expect(SUBJECT_CODES).toEqual([
      'CHINESE',
      'ENGLISH',
      'MATH',
      'HISTORY',
      'GEOGRAPHY',
      'CHEMISTRY',
      'PHYSICS',
      'MORALITY_AND_LAW',
      'BIOLOGY',
      'POLITICS',
      'OTHER',
    ]);
    expect(COMMON_SUBJECT_CODES).toEqual(['CHINESE', 'ENGLISH']);
    expect(MORE_SUBJECT_CODES).toEqual([
      'MATH',
      'HISTORY',
      'GEOGRAPHY',
      'CHEMISTRY',
      'PHYSICS',
      'MORALITY_AND_LAW',
      'BIOLOGY',
      'POLITICS',
      'OTHER',
    ]);
  });

  it('validates catalog codes and rejects legacy or unknown values', () => {
    expect(isValidSubjectCode('CHINESE')).toBe(true);
    expect(isValidSubjectCode('OTHER')).toBe(true);
    expect(isValidSubjectCode('chinese')).toBe(false);
    expect(isValidSubjectCode('literature')).toBe(false);
    expect(isValidSubjectCode(null)).toBe(false);
    expect(isValidSubjectCode(undefined)).toBe(false);
  });

  it('normalizes missing or out-of-catalog values to OTHER', () => {
    expect(normalizeSubjectCode('MATH')).toBe('MATH');
    expect(normalizeSubjectCode('literature')).toBe(DEFAULT_SUBJECT_CODE);
    expect(normalizeSubjectCode('Piano')).toBe('OTHER');
    expect(normalizeSubjectCode(null)).toBe('OTHER');
    expect(normalizeSubjectCode(undefined)).toBe('OTHER');
  });
});
