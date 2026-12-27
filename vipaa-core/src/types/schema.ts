/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

export type AccountStatus = 'ACTIVE' | 'BANNED' | 'DELETING' | 'DELETED';
export type LocaleCode = 'zh-CN' | 'en-US';
export type TaskGroupCategory = 'SPACED_REPETITION' | 'ONE_TIME';
export type TaskGroupVisibility = 'PRIVATE' | 'PUBLIC';
export type TaskGroupStatus = 'DRAFT' | 'PUBLISHED' | 'TAKEDOWN';
export type TakedownReason = 'CREATOR' | 'ADMIN_VIOLATION' | 'ACCOUNT_DELETED';
export type TaskStatus = 'ACTIVE' | 'REMOVED';
export type StepRole = 'LEARN' | 'PREVIEW' | 'EXAM' | 'REVIEW';
export type CapabilityKey = 'voice_recite' | 'vision_dictation' | 'vision_blanks';
export type TtsStatus =
  | 'DRAFT_ON_DEMAND'
  | 'PENDING'
  | 'READY'
  | 'FAILED'
  | 'DEFERRED_TOMORROW';
export type SubscriptionCodeType = 'SINGLE_USE' | 'LIMITED_SHARED';
export type SubscriptionCodeStatus = 'ACTIVE' | 'EXHAUSTED' | 'EXPIRED' | 'REVOKED';
export type SubscriptionStatus = 'SUBSCRIBED' | 'UNSUBSCRIBED';
export type TaskProgressStatus = 'UNSTARTED' | 'LEARNING' | 'MASTERED' | 'PAUSED';
export type PracticeMode = 'PLANNED' | 'FREE';
export type AttemptStatus = 'PASSED' | 'FAILED' | 'MANUAL_PASSED' | 'SELF_CHECKED';
export type QuotaSource = 'DAILY_FREE' | 'EXTRA_QUOTA' | 'NONE';
export type MediaBindingStatus = 'PENDING' | 'BOUND';
export type MediaType = 'AUDIO' | 'IMAGE';
export type HeatmapLevel = 0 | 1 | 2 | 3;
export type GradingIdempotencyState =
  | 'IN_FLIGHT'
  | 'SUCCEEDED'
  | 'REJECTED_BLURRY'
  | 'FAILED_RETRYABLE';

export interface UserProfileRow {
  account_id: string;
  account_status: AccountStatus;
  nickname: string | null;
  avatar_key: string | null;
  bio: string | null;
  gender: string | null;
  locale: LocaleCode;
  daily_new_limit: number;
  daily_review_limit: number;
  fuzzy_pinyin_enabled: boolean;
  is_creator_whitelisted: boolean;
  is_permanent_root_admin: boolean;
  created_at: Date;
  updated_at: Date;
}

export interface ComplianceAuditLogRow {
  id: string;
  account_id: string;
  actor_id: string | null;
  event_type: string;
  payload: Record<string, unknown>;
  created_at: Date;
}

export interface TaskGroupRow {
  id: string;
  creator_account_id: string;
  title: string;
  category: TaskGroupCategory;
  sub_category: string | null;
  subject: string | null;
  group_type: string | null;
  visibility: TaskGroupVisibility;
  min_review_rounds: number;
  step_template_key: string;
  status: TaskGroupStatus;
  takedown_reason: TakedownReason | null;
  subscriber_count: number;
  active_task_count: number;
  is_official_starter: boolean;
  latest_task_added_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

export interface TaskRow {
  id: string;
  task_group_id: string;
  sort_order: number;
  title: string;
  estimated_duration_sec: number | null;
  status: TaskStatus;
  content_dedupe_hash: string | null;
  removed_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

export interface TaskStepRow {
  id: string;
  task_id: string;
  step_order: number;
  step_role: StepRole;
  capability_key: CapabilityKey;
  payload: Record<string, unknown>;
  tts_audio_key: string | null;
  tts_text_hash: string | null;
  tts_status: TtsStatus;
  tts_retry_hour: string | null;
  tts_retry_count: number;
  created_at: Date;
  updated_at: Date;
}

export interface SubscriptionCodeRow {
  id: string;
  task_group_id: string;
  creator_account_id: string;
  code: string;
  code_type: SubscriptionCodeType;
  max_uses: number | null;
  used_count: number;
  status: SubscriptionCodeStatus;
  expires_at: Date | null;
  created_at: Date;
}

export interface SubscriptionRow {
  id: string;
  account_id: string;
  task_group_id: string;
  source_code_id: string | null;
  status: SubscriptionStatus;
  is_pinned: boolean;
  pinned_at: Date | null;
  last_viewed_new_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

export interface TaskProgressRow {
  id: string;
  account_id: string;
  task_group_id: string;
  task_id: string;
  current_step_order: number;
  status: TaskProgressStatus;
  completed_review_rounds: number;
  next_due_date: string | null;
  first_failed_date: string | null;
  deferred_to_tail_date: string | null;
  deferred_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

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

export interface DailyStudyStatRow {
  id: string;
  account_id: string;
  study_date: string;
  effective_study_sec: number;
  recent_heartbeat_batches: string[];
  attempt_count: number;
  planned_completed_count: number;
  planned_review_completed_count: number;
  planned_new_completed_count: number;
  extra_review_slots: number;
  extra_new_slots: number;
  all_planned_cleared: boolean;
  heatmap_level: HeatmapLevel;
  updated_at: Date;
}

export interface SystemConfigRow {
  config_key: string;
  config_value: unknown;
  updated_by: string | null;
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
