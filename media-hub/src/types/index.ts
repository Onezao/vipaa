/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

// ---------------------------------------------------------------------------
// Domain Enumerations
// ---------------------------------------------------------------------------

export type ClientAppEnv = 'DEV' | 'STAGING' | 'PROD';

export type ClientAppStatus = 'ACTIVE' | 'DISABLED';

export type TtsProviderCode = 'DASHSCOPE' | 'GOOGLE';

export type CostProviderCode = TtsProviderCode | 'CACHE';

export type GlobalAudioAssetStatus = 'GENERATING' | 'READY' | 'FAILED' | 'ARCHIVED';

export type MediaJobCallbackStatus = 'SKIPPED' | 'PENDING' | 'DELIVERED' | 'FAILED';

export type MediaJobTriggerMode = 'BATCH_MATCH' | 'SYNC_SUBMIT' | 'ASYNC_WORKER';

export type MediaJobStatus = 'CACHE_HIT' | 'QUEUED' | 'SYNTHESIZING' | 'SUCCEEDED' | 'FAILED';

export type WebhookEventType = 'tts.job.completed' | 'tts.job.failed';

// ---------------------------------------------------------------------------
// Database Table Row Types (audio.* Schema)
// ---------------------------------------------------------------------------

export interface ClientAppRow {
  id: string;
  app_code: string;
  env: ClientAppEnv;
  key_hash: string;
  callback_secret_current_ref: string;
  callback_secret_previous_ref: string | null;
  allowed_callback_hosts: string[];
  daily_budget_fen: number;
  status: ClientAppStatus;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface VoiceRouteRow {
  voice_code: string;
  locale: string;
  is_default: boolean;
  enabled: boolean;
  is_experimental: boolean;
  primary_provider: TtsProviderCode;
  provider_model: string;
  provider_voice: string;
  fallback_provider: TtsProviderCode | null;
  provider_config: Record<string, unknown>;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface GlobalAudioAssetRow {
  id: string;
  content_hash: string;
  revision: number;
  locale: string;
  voice_code: string;
  normalized_text: string;
  char_count: number;
  status: GlobalAudioAssetStatus;
  provider: TtsProviderCode | null;
  storage_key: string | null;
  public_url: string | null;
  audio_duration_sec: number | string | null;
  last_error_code: string | null;
  last_accessed_at: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface MediaJobRow {
  id: string;
  asset_id: string | null;
  content_hash: string;
  app_code: string;
  env: ClientAppEnv;
  business_ref: string | null;
  callback_url: string | null;
  callback_status: MediaJobCallbackStatus;
  callback_attempts: number;
  trigger_mode: MediaJobTriggerMode;
  status: MediaJobStatus;
  locale: string;
  voice_code: string;
  provider: CostProviderCode | null;
  input_char_count: number;
  audio_duration_sec: number | string | null;
  input_tokens: number | null;
  output_tokens: number | null;
  reserved_cost_fen: number;
  estimated_cost_fen: number;
  error_code: string | null;
  stat_date: string;
  started_at: Date | string;
  expires_at: Date | string;
  completed_at: Date | string | null;
  duration_ms: number | null;
  created_at: Date | string;
}

export interface DailyProviderCostRow {
  cost_date: string;
  scope_key: string;
  provider: CostProviderCode;
  request_count: number;
  cache_hit_count: number;
  input_char_count: number;
  input_tokens: number | string;
  output_tokens: number | string;
  estimated_cost_fen: number;
  auto_tripped_at: Date | string | null;
  updated_at: Date | string;
}

// ---------------------------------------------------------------------------
// Usage Metering & Public API Contract Types
// ---------------------------------------------------------------------------

export interface TtsUsageMetrics {
  provider: CostProviderCode;
  is_cache_hit: boolean;
  audio_duration_sec?: number;
  input_char_count: number;
  input_tokens?: number;
  output_tokens?: number;
}

export interface VoiceCatalogItem {
  voice_code: string;
  locale: string;
  is_default: boolean;
  primary_provider: TtsProviderCode;
}

export interface MatchBatchItemInput {
  item_id?: string;
  text: string;
  locale: string;
  voice_code: string;
}

export interface MatchBatchItemResult {
  item_id?: string;
  content_hash: string;
  matched: boolean;
  asset_id?: string;
  audio_url?: string;
  audio_duration_sec?: number | null;
}

export interface MatchBatchResponse {
  items: MatchBatchItemResult[];
}

export interface SubmitTtsJobRequest {
  text: string;
  locale: string;
  voice_code: string;
  business_ref?: string;
  callback_url?: string;
}

export interface SubmitTtsJobCacheHitResponse {
  job_id: string;
  business_ref?: string;
  status: 'CACHE_HIT';
  asset_id: string;
  content_hash: string;
  audio_url: string;
  usage: TtsUsageMetrics;
}

export interface SubmitTtsJobQueuedResponse {
  job_id: string;
  business_ref?: string;
  status: 'QUEUED';
  content_hash: string;
  expires_at: string;
}

export type SubmitTtsJobResponse = SubmitTtsJobCacheHitResponse | SubmitTtsJobQueuedResponse;

export interface GetTtsJobResponse {
  job_id: string;
  business_ref: string | null;
  status: MediaJobStatus;
  asset_id: string | null;
  content_hash: string;
  audio_url: string | null;
  error_code: string | null;
  usage: TtsUsageMetrics | null;
  expires_at: string;
  completed_at: string | null;
}

export interface WebhookCompletedPayload {
  job_id: string;
  business_ref: string | null;
  status: 'SUCCEEDED' | 'CACHE_HIT';
  asset_id: string;
  content_hash: string;
  audio_url: string;
  usage: TtsUsageMetrics;
  completed_at: string;
}

export interface WebhookFailedPayload {
  job_id: string;
  business_ref: string | null;
  status: 'FAILED';
  content_hash: string;
  error_code: string;
  completed_at: string;
}

export type WebhookPayload = WebhookCompletedPayload | WebhookFailedPayload;
