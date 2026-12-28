/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PracticeMode } from './study.types.js';

export type AttemptStatus = 'PASSED' | 'FAILED' | 'MANUAL_PASSED' | 'SELF_CHECKED';
export type QuotaSource = 'DAILY_FREE' | 'EXTRA_QUOTA' | 'NONE';
export type MediaBindingStatus = 'PENDING' | 'BOUND';
export type MediaType = 'AUDIO' | 'IMAGE';
export type GradingIdempotencyState =
  | 'IN_FLIGHT'
  | 'SUCCEEDED'
  | 'REJECTED_BLURRY'
  | 'FAILED_RETRYABLE';

export interface AttemptRecordRow {
  id: string;
  account_id: string;
  task_group_id: string;
  task_id: string;
  step_id: string;
  capability_key: string;
  practice_mode: PracticeMode;
  status: AttemptStatus;
  ai_score: number | null;
  ai_passed: boolean | null;
  has_mistakes: boolean;
  ai_raw_result: Record<string, unknown> | null;
  task_content_snapshot: Record<string, unknown>;
  audio_duration_sec: number | null;
  photo_count: number | null;
  quota_source: QuotaSource;
  manual_override: boolean;
  manual_override_reason: string | null;
  manual_override_at: Date | null;
  idempotency_key: string;
  created_at: Date;
}

export interface AttemptMediaRow {
  id: string;
  attempt_id: string | null;
  account_id: string;
  binding_status: MediaBindingStatus;
  media_type: MediaType;
  media_key: string;
  sort_order: number;
  size_bytes: number | null;
  expires_at: Date;
  cleaned_at: Date | null;
  created_at: Date;
}

export interface DailyAiQuotaRow {
  id: string;
  account_id: string;
  quota_date: string;
  voice_used_sec: number;
  photo_used_count: number;
  blurry_free_retry_count: number;
  tts_generated_count: number;
  updated_at: Date;
}

export interface DailyGlobalAiCostRow {
  cost_date: string;
  asr_used_sec: number;
  vlm_used_images: number;
  tts_used_chars: number;
  estimated_cost_fen: number;
  warning_sent_at: Date | null;
  auto_tripped_at: Date | null;
  updated_at: Date;
}

export interface GradingIdempotencyRecordRow {
  id: string;
  account_id: string;
  idempotency_key: string;
  state: GradingIdempotencyState;
  http_status: number | null;
  response_snapshot: Record<string, unknown> | null;
  lock_expires_at: Date;
  expires_at: Date;
  created_at: Date;
  updated_at: Date;
}
