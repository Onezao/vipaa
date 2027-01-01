/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

export const SUBJECT_CODES = [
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
] as const;

export type SubjectCode = (typeof SUBJECT_CODES)[number];

export const DEFAULT_SUBJECT_CODE: SubjectCode = 'OTHER';

export const COMMON_SUBJECT_CODES: readonly SubjectCode[] = ['CHINESE', 'ENGLISH'];

export const MORE_SUBJECT_CODES: readonly SubjectCode[] = SUBJECT_CODES.filter(
  (code) => !COMMON_SUBJECT_CODES.includes(code)
) as readonly SubjectCode[];

const SUBJECT_CODE_SET: ReadonlySet<string> = new Set(SUBJECT_CODES);

export function isValidSubjectCode(value: unknown): value is SubjectCode {
  return typeof value === 'string' && SUBJECT_CODE_SET.has(value);
}

/**
 * Maps any stored value (including rows created before the controlled catalog)
 * onto a catalog code; unknown values fall into OTHER.
 */
export function normalizeSubjectCode(value: string | null | undefined): SubjectCode {
  return isValidSubjectCode(value) ? value : DEFAULT_SUBJECT_CODE;
}
