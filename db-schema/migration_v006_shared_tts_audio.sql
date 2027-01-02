-- Vipaa Shared TTS Audio Deduplication Schema Migration v006
-- Idempotent incremental creation of vipaa.tts_audio_assets and vipaa.tts_generation_jobs,
-- incremental FK/status columns on vipaa.task_steps, and rollback-safe CHECK constraint.

-- 1. Shared TTS Audio Assets (content-addressed by SHA-256 of locale + voice_code + normalized_text)
CREATE TABLE IF NOT EXISTS vipaa.tts_audio_assets (
  id VARCHAR(12) PRIMARY KEY,
  content_hash CHAR(64) NOT NULL UNIQUE,
  locale VARCHAR(16) NOT NULL,
  voice_code VARCHAR(48) NOT NULL,
  normalized_text TEXT NOT NULL,
  char_count INT NOT NULL,
  status VARCHAR(16) NOT NULL
    CHECK (status IN ('GENERATING', 'READY', 'FAILED', 'ARCHIVED')),
  audio_key VARCHAR(255),
  audio_duration_ms INT,
  last_error_code VARCHAR(64),
  last_accessed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_tts_audio_assets_status_accessed
  ON vipaa.tts_audio_assets (status, last_accessed_at);

-- 2. TTS Generation Jobs (audit, quota, cache-hit telemetry, lease timeout)
CREATE TABLE IF NOT EXISTS vipaa.tts_generation_jobs (
  id VARCHAR(12) PRIMARY KEY,
  asset_id VARCHAR(12) NOT NULL REFERENCES vipaa.tts_audio_assets (id) ON DELETE RESTRICT,
  content_hash CHAR(64) NOT NULL,
  source_module VARCHAR(32) NOT NULL,
  source_object_id VARCHAR(12) NOT NULL,
  triggered_by_account_id VARCHAR(12) NOT NULL,
  trigger_mode VARCHAR(24) NOT NULL
    CHECK (trigger_mode IN ('AUTO_MATCH', 'MANUAL_GENERATE')),
  outcome_type VARCHAR(24) NOT NULL
    CHECK (outcome_type IN ('CACHE_HIT', 'SYNTHESIZING', 'MERGED_IN_FLIGHT')),
  status VARCHAR(16) NOT NULL
    CHECK (status IN ('CACHE_HIT', 'SYNTHESIZING', 'SUCCEEDED', 'FAILED')),
  locale VARCHAR(16) NOT NULL,
  voice_code VARCHAR(48) NOT NULL,
  char_count INT NOT NULL,
  quota_consumed BOOLEAN NOT NULL DEFAULT FALSE,
  estimated_cost_fen INT NOT NULL DEFAULT 0,
  error_code VARCHAR(64),
  stat_date DATE NOT NULL,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  completed_at TIMESTAMPTZ,
  duration_ms INT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_tts_generation_jobs_stat_outcome_status
  ON vipaa.tts_generation_jobs (stat_date, outcome_type, status);

CREATE INDEX IF NOT EXISTS idx_tts_generation_jobs_source_created
  ON vipaa.tts_generation_jobs (source_module, source_object_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_tts_generation_jobs_account_stat
  ON vipaa.tts_generation_jobs (triggered_by_account_id, stat_date);

-- 3. Incremental columns on vipaa.task_steps
ALTER TABLE vipaa.task_steps
  ADD COLUMN IF NOT EXISTS tts_audio_asset_id VARCHAR(12) NULL
    REFERENCES vipaa.tts_audio_assets (id) ON DELETE RESTRICT;

ALTER TABLE vipaa.task_steps
  ADD COLUMN IF NOT EXISTS tts_pending_job_id VARCHAR(12) NULL
    REFERENCES vipaa.tts_generation_jobs (id);

ALTER TABLE vipaa.task_steps
  ADD COLUMN IF NOT EXISTS tts_audio_stale BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS idx_task_steps_tts_audio_asset_id
  ON vipaa.task_steps (tts_audio_asset_id)
  WHERE tts_audio_asset_id IS NOT NULL;

-- 4. Transition-compatible CHECK constraint on vipaa.task_steps.tts_status
-- Keeps legacy values allowed during rolling deploy/rollback while new code only writes
-- NONE / GENERATING / READY / FAILED.
DO $$
DECLARE
  v_constraint_name TEXT;
BEGIN
  FOR v_constraint_name IN
    SELECT c.conname
    FROM pg_constraint c
    WHERE c.conrelid = 'vipaa.task_steps'::regclass
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) LIKE '%tts_status%'
  LOOP
    EXECUTE format('ALTER TABLE vipaa.task_steps DROP CONSTRAINT %I', v_constraint_name);
  END LOOP;

  ALTER TABLE vipaa.task_steps
    ADD CONSTRAINT chk_task_steps_tts_status
    CHECK (tts_status IN (
      'NONE',
      'GENERATING',
      'READY',
      'FAILED',
      'DRAFT_ON_DEMAND',
      'PENDING',
      'DEFERRED_TOMORROW'
    ));
END $$;

-- 5. Smoothly classify legacy states to NONE without fabricating shared assets
UPDATE vipaa.task_steps
SET tts_status = 'NONE',
    updated_at = NOW()
WHERE tts_status IN ('DRAFT_ON_DEMAND', 'DEFERRED_TOMORROW', 'PENDING');

ALTER TABLE vipaa.task_steps
  ALTER COLUMN tts_status SET DEFAULT 'NONE';
