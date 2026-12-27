-- Vipaa Core & Infrastructure Schema Migration v002
-- Idempotent creation of all 15 `vipaa.` tables (12 business + 3 infrastructure)
-- and default `vipaa.system_configs` seed entries.

CREATE SCHEMA IF NOT EXISTS vipaa;

-- 1. User Profiles (account_id maps to @topeetop/auth-core; no passwords stored here)
CREATE TABLE IF NOT EXISTS vipaa.user_profiles (
  account_id VARCHAR(12) PRIMARY KEY,
  account_status VARCHAR(16) NOT NULL DEFAULT 'ACTIVE'
    CHECK (account_status IN ('ACTIVE', 'BANNED', 'DELETING', 'DELETED')),
  nickname VARCHAR(30),
  avatar_key VARCHAR(255),
  bio TEXT,
  gender VARCHAR(16),
  locale VARCHAR(10) NOT NULL DEFAULT 'zh-CN'
    CHECK (locale IN ('zh-CN', 'en-US')),
  daily_new_limit SMALLINT NOT NULL DEFAULT 2,
  daily_review_limit SMALLINT NOT NULL DEFAULT 5,
  fuzzy_pinyin_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  is_creator_whitelisted BOOLEAN NOT NULL DEFAULT FALSE,
  is_permanent_root_admin BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Compliance Audit Logs (append-only, backend internal use only)
CREATE TABLE IF NOT EXISTS vipaa.compliance_audit_logs (
  id VARCHAR(12) PRIMARY KEY,
  account_id VARCHAR(12) NOT NULL,
  actor_id VARCHAR(12),
  event_type VARCHAR(48) NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_compliance_audit_logs_account_created
  ON vipaa.compliance_audit_logs (account_id, created_at DESC);

-- 3. Task Groups
CREATE TABLE IF NOT EXISTS vipaa.task_groups (
  id VARCHAR(12) PRIMARY KEY,
  creator_account_id VARCHAR(12) NOT NULL,
  title VARCHAR(80) NOT NULL,
  category VARCHAR(24) NOT NULL
    CHECK (category IN ('SPACED_REPETITION', 'ONE_TIME')),
  sub_category VARCHAR(32),
  subject VARCHAR(32),
  group_type VARCHAR(32),
  visibility VARCHAR(16) NOT NULL DEFAULT 'PRIVATE'
    CHECK (visibility IN ('PRIVATE', 'PUBLIC')),
  min_review_rounds SMALLINT NOT NULL DEFAULT 5,
  step_template_key VARCHAR(32) NOT NULL DEFAULT 'SINGLE_STEP',
  status VARCHAR(16) NOT NULL DEFAULT 'DRAFT'
    CHECK (status IN ('DRAFT', 'PUBLISHED', 'TAKEDOWN')),
  takedown_reason VARCHAR(24)
    CHECK (takedown_reason IS NULL OR takedown_reason IN ('CREATOR', 'ADMIN_VIOLATION', 'ACCOUNT_DELETED')),
  subscriber_count INT NOT NULL DEFAULT 0,
  active_task_count INT NOT NULL DEFAULT 0,
  is_official_starter BOOLEAN NOT NULL DEFAULT FALSE,
  latest_task_added_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_task_groups_creator_status
  ON vipaa.task_groups (creator_account_id, status);

-- 4. Tasks
CREATE TABLE IF NOT EXISTS vipaa.tasks (
  id VARCHAR(12) PRIMARY KEY,
  task_group_id VARCHAR(12) NOT NULL REFERENCES vipaa.task_groups (id),
  sort_order INT NOT NULL DEFAULT 0,
  title VARCHAR(120) NOT NULL,
  estimated_duration_sec INT,
  status VARCHAR(16) NOT NULL DEFAULT 'ACTIVE'
    CHECK (status IN ('ACTIVE', 'REMOVED')),
  content_dedupe_hash CHAR(64),
  removed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_tasks_group_status_order
  ON vipaa.tasks (task_group_id, status, sort_order);

CREATE INDEX IF NOT EXISTS idx_tasks_group_dedupe_active
  ON vipaa.tasks (task_group_id, content_dedupe_hash)
  WHERE status = 'ACTIVE';

-- 5. Task Steps
CREATE TABLE IF NOT EXISTS vipaa.task_steps (
  id VARCHAR(12) PRIMARY KEY,
  task_id VARCHAR(12) NOT NULL REFERENCES vipaa.tasks (id),
  step_order SMALLINT NOT NULL DEFAULT 1,
  step_role VARCHAR(16) NOT NULL DEFAULT 'LEARN'
    CHECK (step_role IN ('LEARN', 'PREVIEW', 'EXAM', 'REVIEW')),
  capability_key VARCHAR(32) NOT NULL
    CHECK (capability_key IN ('voice_recite', 'vision_dictation', 'vision_blanks')),
  payload JSONB NOT NULL,
  tts_audio_key VARCHAR(255),
  tts_text_hash CHAR(16),
  tts_status VARCHAR(24) NOT NULL DEFAULT 'DRAFT_ON_DEMAND'
    CHECK (tts_status IN ('DRAFT_ON_DEMAND', 'PENDING', 'READY', 'FAILED', 'DEFERRED_TOMORROW')),
  tts_retry_hour VARCHAR(13),
  tts_retry_count SMALLINT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_task_steps_task_order UNIQUE (task_id, step_order)
);

-- 6. Subscription Codes
CREATE TABLE IF NOT EXISTS vipaa.subscription_codes (
  id VARCHAR(12) PRIMARY KEY,
  task_group_id VARCHAR(12) NOT NULL REFERENCES vipaa.task_groups (id),
  creator_account_id VARCHAR(12) NOT NULL,
  code VARCHAR(8) NOT NULL UNIQUE,
  code_type VARCHAR(24) NOT NULL
    CHECK (code_type IN ('SINGLE_USE', 'LIMITED_SHARED')),
  max_uses INT,
  used_count INT NOT NULL DEFAULT 0,
  status VARCHAR(16) NOT NULL DEFAULT 'ACTIVE'
    CHECK (status IN ('ACTIVE', 'EXHAUSTED', 'EXPIRED', 'REVOKED')),
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_subscription_codes_group_status
  ON vipaa.subscription_codes (task_group_id, status);

-- 7. Subscriptions
CREATE TABLE IF NOT EXISTS vipaa.subscriptions (
  id VARCHAR(12) PRIMARY KEY,
  account_id VARCHAR(12) NOT NULL,
  task_group_id VARCHAR(12) NOT NULL REFERENCES vipaa.task_groups (id),
  source_code_id VARCHAR(12),
  status VARCHAR(16) NOT NULL DEFAULT 'SUBSCRIBED'
    CHECK (status IN ('SUBSCRIBED', 'UNSUBSCRIBED')),
  is_pinned BOOLEAN NOT NULL DEFAULT FALSE,
  pinned_at TIMESTAMPTZ,
  last_viewed_new_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_subscriptions_account_group UNIQUE (account_id, task_group_id)
);

CREATE INDEX IF NOT EXISTS idx_subscriptions_account_status_pinned
  ON vipaa.subscriptions (account_id, status, is_pinned);

-- 8. Task Progress
CREATE TABLE IF NOT EXISTS vipaa.task_progress (
  id VARCHAR(12) PRIMARY KEY,
  account_id VARCHAR(12) NOT NULL,
  task_group_id VARCHAR(12) NOT NULL REFERENCES vipaa.task_groups (id),
  task_id VARCHAR(12) NOT NULL REFERENCES vipaa.tasks (id),
  current_step_order SMALLINT NOT NULL DEFAULT 1,
  status VARCHAR(16) NOT NULL DEFAULT 'UNSTARTED'
    CHECK (status IN ('UNSTARTED', 'LEARNING', 'MASTERED', 'PAUSED')),
  completed_review_rounds SMALLINT NOT NULL DEFAULT 0,
  next_due_date DATE,
  first_failed_date DATE,
  deferred_to_tail_date DATE,
  deferred_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_task_progress_account_task UNIQUE (account_id, task_id)
);

CREATE INDEX IF NOT EXISTS idx_task_progress_account_status_due
  ON vipaa.task_progress (account_id, status, next_due_date);

-- 9. Attempt Records (ai_score, ai_passed, ai_raw_result are immutable once written)
CREATE TABLE IF NOT EXISTS vipaa.attempt_records (
  id VARCHAR(12) PRIMARY KEY,
  account_id VARCHAR(12) NOT NULL,
  task_group_id VARCHAR(12) NOT NULL,
  task_id VARCHAR(12) NOT NULL,
  step_id VARCHAR(12) NOT NULL,
  capability_key VARCHAR(32) NOT NULL,
  practice_mode VARCHAR(16) NOT NULL
    CHECK (practice_mode IN ('PLANNED', 'FREE')),
  status VARCHAR(24) NOT NULL
    CHECK (status IN ('PASSED', 'FAILED', 'MANUAL_PASSED', 'SELF_CHECKED')),
  ai_score SMALLINT,
  ai_passed BOOLEAN,
  has_mistakes BOOLEAN NOT NULL DEFAULT FALSE,
  ai_raw_result JSONB,
  task_content_snapshot JSONB NOT NULL,
  audio_duration_sec INT,
  photo_count SMALLINT,
  quota_source VARCHAR(16) NOT NULL DEFAULT 'NONE'
    CHECK (quota_source IN ('DAILY_FREE', 'EXTRA_QUOTA', 'NONE')),
  manual_override BOOLEAN NOT NULL DEFAULT FALSE,
  manual_override_reason VARCHAR(32),
  manual_override_at TIMESTAMPTZ,
  idempotency_key VARCHAR(64) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_attempt_records_account_idempotency UNIQUE (account_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_attempt_records_account_created
  ON vipaa.attempt_records (account_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_attempt_records_account_task_created
  ON vipaa.attempt_records (account_id, task_id, created_at DESC);

-- 10. Attempt Media (presigned placeholders start PENDING with NULL attempt_id)
CREATE TABLE IF NOT EXISTS vipaa.attempt_media (
  id VARCHAR(12) PRIMARY KEY,
  attempt_id VARCHAR(12) NULL,
  account_id VARCHAR(12) NOT NULL,
  binding_status VARCHAR(16) NOT NULL DEFAULT 'PENDING'
    CHECK (binding_status IN ('PENDING', 'BOUND')),
  media_type VARCHAR(16) NOT NULL
    CHECK (media_type IN ('AUDIO', 'IMAGE')),
  media_key VARCHAR(255) NOT NULL UNIQUE,
  sort_order SMALLINT NOT NULL DEFAULT 1,
  size_bytes INT,
  expires_at TIMESTAMPTZ NOT NULL,
  cleaned_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_attempt_media_expires_uncleaned
  ON vipaa.attempt_media (expires_at)
  WHERE cleaned_at IS NULL;

-- 11. Daily AI Quotas (Beijing business date)
CREATE TABLE IF NOT EXISTS vipaa.daily_ai_quotas (
  id VARCHAR(12) PRIMARY KEY,
  account_id VARCHAR(12) NOT NULL,
  quota_date DATE NOT NULL,
  voice_used_sec INT NOT NULL DEFAULT 0,
  photo_used_count INT NOT NULL DEFAULT 0,
  blurry_free_retry_count INT NOT NULL DEFAULT 0,
  tts_generated_count INT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_daily_ai_quotas_account_date UNIQUE (account_id, quota_date)
);

-- 12. Daily Study Stats (Beijing business date)
CREATE TABLE IF NOT EXISTS vipaa.daily_study_stats (
  id VARCHAR(12) PRIMARY KEY,
  account_id VARCHAR(12) NOT NULL,
  study_date DATE NOT NULL,
  effective_study_sec INT NOT NULL DEFAULT 0,
  recent_heartbeat_batches JSONB NOT NULL DEFAULT '[]'::jsonb,
  attempt_count INT NOT NULL DEFAULT 0,
  planned_completed_count INT NOT NULL DEFAULT 0,
  planned_review_completed_count SMALLINT NOT NULL DEFAULT 0,
  planned_new_completed_count SMALLINT NOT NULL DEFAULT 0,
  extra_review_slots SMALLINT NOT NULL DEFAULT 0,
  extra_new_slots SMALLINT NOT NULL DEFAULT 0,
  all_planned_cleared BOOLEAN NOT NULL DEFAULT FALSE,
  heatmap_level SMALLINT NOT NULL DEFAULT 0
    CHECK (heatmap_level BETWEEN 0 AND 3),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_daily_study_stats_account_date UNIQUE (account_id, study_date)
);

-- 13. System Configs (runtime feature flags & thresholds)
CREATE TABLE IF NOT EXISTS vipaa.system_configs (
  config_key VARCHAR(64) PRIMARY KEY,
  config_value JSONB NOT NULL,
  updated_by VARCHAR(12),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 14. Daily Global AI Costs (integer fen avoids float drift)
CREATE TABLE IF NOT EXISTS vipaa.daily_global_ai_costs (
  cost_date DATE PRIMARY KEY,
  asr_used_sec INT NOT NULL DEFAULT 0,
  vlm_used_images INT NOT NULL DEFAULT 0,
  tts_used_chars INT NOT NULL DEFAULT 0,
  estimated_cost_fen INT NOT NULL DEFAULT 0,
  warning_sent_at TIMESTAMPTZ,
  auto_tripped_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 15. Grading Idempotency Records (pure-PG max_in_flight = 1 & terminal replay)
CREATE TABLE IF NOT EXISTS vipaa.grading_idempotency_records (
  id VARCHAR(12) PRIMARY KEY,
  account_id VARCHAR(12) NOT NULL,
  idempotency_key VARCHAR(64) NOT NULL,
  state VARCHAR(24) NOT NULL
    CHECK (state IN ('IN_FLIGHT', 'SUCCEEDED', 'REJECTED_BLURRY', 'FAILED_RETRYABLE')),
  http_status SMALLINT,
  response_snapshot JSONB,
  lock_expires_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_grading_idempotency_account_key UNIQUE (account_id, idempotency_key)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_grading_idempotency_in_flight
  ON vipaa.grading_idempotency_records (account_id)
  WHERE state = 'IN_FLIGHT';

-- Idempotent Default Seeds for vipaa.system_configs
INSERT INTO vipaa.system_configs (config_key, config_value)
VALUES
  ('registration_enabled', 'true'::jsonb),
  ('global_ai_circuit_breaker_manual', 'false'::jsonb),
  ('global_daily_ai_cost_limit_fen', '5000'::jsonb),
  ('global_daily_ai_cost_warn_ratio', '0.7'::jsonb),
  ('learner_daily_voice_sec_limit', '300'::jsonb),
  ('learner_daily_photo_count_limit', '12'::jsonb),
  ('learner_daily_blurry_free_limit', '5'::jsonb),
  ('creator_daily_tts_limit', '50'::jsonb)
ON CONFLICT (config_key) DO NOTHING;
