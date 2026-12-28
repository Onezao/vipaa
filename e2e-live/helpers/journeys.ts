/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { beijingDateKey } from '../fixtures/dataFactory';

export interface ErrorEnvelope {
  error?: {
    code?: string;
    message?: string;
    details?: unknown;
  };
}

/**
 * Advance result returned by `TaskProgressService.advance`, exposed in grading
 * responses under `progress.progressOutcome`.
 */
export interface ProgressAdvanceResult {
  outcome?: string;
  nextDueDate?: string | null;
  nextIntervalDays?: number | null;
  countsTowardPlan?: boolean;
  planBucket?: string | null;
  canRestartReview?: boolean;
  progress?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface GradingAttemptBody extends ErrorEnvelope {
  attemptId?: string;
  status?: string;
  score?: number;
  passed?: boolean;
  hasMistakes?: boolean;
  wrongItems?: Array<Record<string, unknown>>;
  rawResult?: Record<string, unknown>;
  consumptionAmount?: number;
  progress?: {
    progressOutcome?: ProgressAdvanceResult;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface ManualOverrideBody extends ErrorEnvelope {
  attemptId?: string;
  status?: string;
  manualOverride?: boolean;
}

export interface HeartbeatBody extends ErrorEnvelope {
  applied?: boolean;
  duplicated?: boolean;
  studyDate?: string;
  effectiveStudySec?: number;
  heatmapLevel?: number;
  clampedDeltaSec?: number;
}

export function requireString(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`${label}: expected non-empty string, got ${JSON.stringify(value)}`);
  }
  return value;
}

export function requireNumber(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`${label}: expected finite number, got ${JSON.stringify(value)}`);
  }
  return value;
}

export function requireProgressAdvance(
  body: GradingAttemptBody,
  label: string,
): ProgressAdvanceResult {
  const advance = body.progress?.progressOutcome;
  if (!advance) {
    throw new Error(
      `${label}: missing progress.progressOutcome in response body: ${JSON.stringify(body)}`,
    );
  }
  return advance;
}

/** Normalize a PostgreSQL DATE value (string or Date) to `YYYY-MM-DD` (Beijing). */
export function toDateKey(value: unknown): string {
  if (typeof value === 'string') {
    return value.slice(0, 10);
  }
  if (value instanceof Date) {
    return beijingDateKey(value);
  }
  throw new Error(`Expected DATE value, got ${JSON.stringify(value)}`);
}
