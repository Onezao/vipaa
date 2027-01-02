/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

export type TtsLocale = 'zh-CN' | 'en-US';
export type TtsAudioAssetStatus = 'GENERATING' | 'READY' | 'FAILED' | 'ARCHIVED';
export type TtsTriggerMode = 'AUTO_MATCH' | 'MANUAL_GENERATE';
export type TtsOutcomeType = 'CACHE_HIT' | 'SYNTHESIZING' | 'MERGED_IN_FLIGHT';
export type TtsJobStatus = 'CACHE_HIT' | 'SYNTHESIZING' | 'SUCCEEDED' | 'FAILED';

export interface TtsAudioAssetRow {
  id: string;
  content_hash: string;
  locale: TtsLocale;
  voice_code: string;
  normalized_text: string;
  char_count: number;
  status: TtsAudioAssetStatus;
  audio_key: string | null;
  audio_duration_ms: number | null;
  last_error_code: string | null;
  last_accessed_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

export interface TtsGenerationJobRow {
  id: string;
  asset_id: string;
  content_hash: string;
  source_module: string;
  source_object_id: string;
  triggered_by_account_id: string;
  trigger_mode: TtsTriggerMode;
  outcome_type: TtsOutcomeType;
  status: TtsJobStatus;
  locale: TtsLocale;
  voice_code: string;
  char_count: number;
  quota_consumed: boolean;
  estimated_cost_fen: number;
  error_code: string | null;
  stat_date: string;
  started_at: Date;
  expires_at: Date;
  completed_at: Date | null;
  duration_ms: number | null;
  created_at: Date;
}
