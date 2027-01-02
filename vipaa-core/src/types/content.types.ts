/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

export type TaskGroupCategory = 'SPACED_REPETITION' | 'ONE_TIME';
export type TaskGroupVisibility = 'PRIVATE' | 'PUBLIC';
export type TaskGroupStatus = 'DRAFT' | 'PUBLISHED' | 'TAKEDOWN';
export type TakedownReason = 'CREATOR' | 'ADMIN_VIOLATION' | 'ACCOUNT_DELETED';
export type TaskStatus = 'ACTIVE' | 'REMOVED';
export type StepRole = 'LEARN' | 'PREVIEW' | 'EXAM' | 'REVIEW';
export type CapabilityKey = 'voice_recite' | 'vision_dictation' | 'vision_blanks';
export type CanonicalTtsStatus = 'NONE' | 'GENERATING' | 'READY' | 'FAILED';
export type LegacyTtsStatus = 'DRAFT_ON_DEMAND' | 'PENDING' | 'DEFERRED_TOMORROW';
export type TtsStatus = CanonicalTtsStatus | LegacyTtsStatus;
export type SubscriptionCodeType = 'SINGLE_USE' | 'LIMITED_SHARED';
export type SubscriptionCodeStatus = 'ACTIVE' | 'EXHAUSTED' | 'EXPIRED' | 'REVOKED';
export type SubscriptionStatus = 'SUBSCRIBED' | 'UNSUBSCRIBED';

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
  tts_audio_asset_id: string | null;
  tts_pending_job_id: string | null;
  tts_audio_stale: boolean;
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
