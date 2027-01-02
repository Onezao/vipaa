-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential.
-- Migration: migration_v001_audio_schema.sql
-- Purpose: Initialize independent audio.* schema, 5 core tables, indexes, and default voice route seeds.
-- Strictly idempotent and 100% business-agnostic (zero cross-schema foreign keys).

CREATE SCHEMA IF NOT EXISTS audio;

-- ---------------------------------------------------------------------------
-- 1. audio.client_apps
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS audio.client_apps (
  id VARCHAR(12) PRIMARY KEY,
  app_code VARCHAR(48) NOT NULL UNIQUE,
  env VARCHAR(16) NOT NULL CHECK (env IN ('DEV', 'STAGING', 'PROD')),
  key_hash CHAR(64) NOT NULL UNIQUE,
  callback_secret_current_ref VARCHAR(128) NOT NULL,
  callback_secret_previous_ref VARCHAR(128) NULL,
  allowed_callback_hosts JSONB NOT NULL DEFAULT '[]'::jsonb,
  daily_budget_fen INT NOT NULL CHECK (daily_budget_fen >= 0),
  status VARCHAR(16) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'DISABLED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ---------------------------------------------------------------------------
-- 2. audio.voice_routes
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS audio.voice_routes (
  voice_code VARCHAR(48) PRIMARY KEY,
  locale VARCHAR(16) NOT NULL,
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  is_experimental BOOLEAN NOT NULL DEFAULT FALSE,
  primary_provider VARCHAR(24) NOT NULL CHECK (primary_provider IN ('DASHSCOPE', 'GOOGLE')),
  provider_model VARCHAR(64) NOT NULL,
  provider_voice VARCHAR(64) NOT NULL,
  fallback_provider VARCHAR(24) NULL CHECK (fallback_provider IS NULL OR fallback_provider IN ('DASHSCOPE', 'GOOGLE')),
  provider_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_voice_routes_locale_default_enabled
  ON audio.voice_routes (locale)
  WHERE is_default = TRUE AND enabled = TRUE;

CREATE INDEX IF NOT EXISTS idx_voice_routes_locale_enabled
  ON audio.voice_routes (locale, enabled, is_experimental);

-- ---------------------------------------------------------------------------
-- 3. audio.global_audio_assets
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS audio.global_audio_assets (
  id VARCHAR(12) PRIMARY KEY,
  content_hash CHAR(64) NOT NULL UNIQUE,
  revision SMALLINT NOT NULL DEFAULT 1 CHECK (revision >= 1),
  locale VARCHAR(16) NOT NULL,
  voice_code VARCHAR(48) NOT NULL REFERENCES audio.voice_routes(voice_code) ON DELETE RESTRICT,
  normalized_text TEXT NOT NULL,
  char_count INT NOT NULL CHECK (char_count >= 0),
  status VARCHAR(16) NOT NULL CHECK (status IN ('GENERATING', 'READY', 'FAILED', 'ARCHIVED')),
  provider VARCHAR(24) NULL CHECK (provider IS NULL OR provider IN ('DASHSCOPE', 'GOOGLE')),
  storage_key VARCHAR(255) NULL,
  public_url VARCHAR(512) NULL,
  audio_duration_sec NUMERIC(8,2) NULL CHECK (audio_duration_sec IS NULL OR audio_duration_sec >= 0),
  last_error_code VARCHAR(64) NULL,
  last_accessed_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_global_audio_assets_status_accessed
  ON audio.global_audio_assets (status, last_accessed_at);

-- ---------------------------------------------------------------------------
-- 4. audio.media_jobs
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS audio.media_jobs (
  id VARCHAR(12) PRIMARY KEY,
  asset_id VARCHAR(12) NULL REFERENCES audio.global_audio_assets(id) ON DELETE RESTRICT,
  content_hash CHAR(64) NOT NULL,
  app_code VARCHAR(48) NOT NULL REFERENCES audio.client_apps(app_code) ON DELETE RESTRICT,
  env VARCHAR(16) NOT NULL CHECK (env IN ('DEV', 'STAGING', 'PROD')),
  business_ref VARCHAR(128) NULL,
  callback_url VARCHAR(512) NULL,
  callback_status VARCHAR(16) NOT NULL DEFAULT 'SKIPPED'
    CHECK (callback_status IN ('SKIPPED', 'PENDING', 'DELIVERED', 'FAILED')),
  callback_attempts SMALLINT NOT NULL DEFAULT 0 CHECK (callback_attempts >= 0),
  trigger_mode VARCHAR(24) NOT NULL
    CHECK (trigger_mode IN ('BATCH_MATCH', 'SYNC_SUBMIT', 'ASYNC_WORKER')),
  status VARCHAR(16) NOT NULL
    CHECK (status IN ('CACHE_HIT', 'QUEUED', 'SYNTHESIZING', 'SUCCEEDED', 'FAILED')),
  locale VARCHAR(16) NOT NULL,
  voice_code VARCHAR(48) NOT NULL,
  provider VARCHAR(24) NULL CHECK (provider IS NULL OR provider IN ('DASHSCOPE', 'GOOGLE', 'CACHE')),
  input_char_count INT NOT NULL CHECK (input_char_count >= 0),
  audio_duration_sec NUMERIC(8,2) NULL CHECK (audio_duration_sec IS NULL OR audio_duration_sec >= 0),
  input_tokens INT NULL CHECK (input_tokens IS NULL OR input_tokens >= 0),
  output_tokens INT NULL CHECK (output_tokens IS NULL OR output_tokens >= 0),
  reserved_cost_fen INT NOT NULL DEFAULT 0 CHECK (reserved_cost_fen >= 0),
  estimated_cost_fen INT NOT NULL DEFAULT 0 CHECK (estimated_cost_fen >= 0),
  error_code VARCHAR(64) NULL,
  stat_date DATE NOT NULL,
  started_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  completed_at TIMESTAMPTZ NULL,
  duration_ms INT NULL CHECK (duration_ms IS NULL OR duration_ms >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_media_jobs_stat_app_status
  ON audio.media_jobs (stat_date, app_code, status);

CREATE INDEX IF NOT EXISTS idx_media_jobs_content_hash_created
  ON audio.media_jobs (content_hash, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_media_jobs_status_expires
  ON audio.media_jobs (status, expires_at);

CREATE INDEX IF NOT EXISTS idx_media_jobs_app_business_ref
  ON audio.media_jobs (app_code, business_ref)
  WHERE business_ref IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 5. audio.daily_provider_costs
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS audio.daily_provider_costs (
  cost_date DATE NOT NULL,
  scope_key VARCHAR(64) NOT NULL,
  provider VARCHAR(24) NOT NULL CHECK (provider IN ('DASHSCOPE', 'GOOGLE', 'CACHE')),
  request_count INT NOT NULL DEFAULT 0 CHECK (request_count >= 0),
  cache_hit_count INT NOT NULL DEFAULT 0 CHECK (cache_hit_count >= 0),
  input_char_count INT NOT NULL DEFAULT 0 CHECK (input_char_count >= 0),
  input_tokens BIGINT NOT NULL DEFAULT 0 CHECK (input_tokens >= 0),
  output_tokens BIGINT NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
  estimated_cost_fen INT NOT NULL DEFAULT 0 CHECK (estimated_cost_fen >= 0),
  auto_tripped_at TIMESTAMPTZ NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (cost_date, scope_key, provider)
);

-- ---------------------------------------------------------------------------
-- Idempotent Default Voice Route Seeds
-- ---------------------------------------------------------------------------
INSERT INTO audio.voice_routes (
  voice_code,
  locale,
  is_default,
  enabled,
  is_experimental,
  primary_provider,
  provider_model,
  provider_voice,
  fallback_provider,
  provider_config,
  created_at,
  updated_at
)
VALUES
  (
    'ZH_FEMALE_STANDARD',
    'zh-CN',
    TRUE,
    TRUE,
    FALSE,
    'DASHSCOPE',
    'qwen-audio-3.1-tts-flash',
    'longanhuan_v3.1',
    NULL,
    '{"format":"mp3","sampleRate":24000}'::jsonb,
    NOW(),
    NOW()
  ),
  (
    'EN_FEMALE_STANDARD',
    'en-US',
    TRUE,
    TRUE,
    FALSE,
    'GOOGLE',
    'google-tts-v1beta1',
    'en-US-Neural2-C',
    NULL,
    '{"audioEncoding":"MP3","sampleRateHertz":24000,"ssmlEnabled":true}'::jsonb,
    NOW(),
    NOW()
  )
ON CONFLICT DO NOTHING;
