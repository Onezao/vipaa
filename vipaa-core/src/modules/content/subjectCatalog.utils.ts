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

const SUBJECT_CODE_SET: ReadonlySet<string> = new Set(SUBJECT_CODES);

export function isValidSubjectCode(value: unknown): value is SubjectCode {
  return typeof value === 'string' && SUBJECT_CODE_SET.has(value);
}

/**
 * Read-time compatibility for rows written before the controlled subject
 * catalog existed: anything outside the catalog surfaces as OTHER.
 */
export function normalizeSubjectCode(value: string | null | undefined): SubjectCode {
  return isValidSubjectCode(value) ? value : DEFAULT_SUBJECT_CODE;
}
