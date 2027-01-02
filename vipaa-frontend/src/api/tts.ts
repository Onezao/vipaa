/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { getVipaaApiClient } from '@/stores/apiClient';

export type TtsLocale = 'zh-CN' | 'en-US';
export type TtsStatus = 'NONE' | 'GENERATING' | 'READY' | 'FAILED';

export interface TtsVoiceItem {
  voice_code: string;
  locale: TtsLocale;
  provider_model?: string;
  provider_voice?: string;
  is_default: boolean;
  enabled: boolean;
}

export interface TtsQuotaSummary {
  used_count: number;
  daily_limit: number;
  remaining_count: number;
}

export interface ListTtsVoicesResult {
  voices: TtsVoiceItem[];
  quota: TtsQuotaSummary;
}

export interface TaskStepTtsStatusItem {
  task_id: string;
  step_id: string;
  tts_status: TtsStatus;
  has_audio: boolean;
  tts_voice_code: string | null;
  tts_audio_duration_ms: number | null;
  tts_audio_stale: boolean;
}

export interface GenerateTaskStepTtsCacheHitResult {
  mode: 'CACHE_HIT';
  task_id: string;
  step_id: string;
  tts_status: 'READY';
  asset_id: string;
  job_id: string | null;
  voice_code: string;
  audio_duration_ms: number | null;
  has_audio: true;
}

export interface GenerateTaskStepTtsSynthesizingResult {
  mode: 'SYNTHESIZING';
  task_id: string;
  step_id: string;
  tts_status: 'GENERATING';
  asset_id: string;
  job_id: string;
  voice_code: string;
  expires_at: string;
  has_audio: boolean;
}

export type GenerateTaskStepTtsResult =
  | GenerateTaskStepTtsCacheHitResult
  | GenerateTaskStepTtsSynthesizingResult;

export interface TaskStepTtsUrlResult {
  status: TtsStatus;
  audio_url: string;
  duration_ms: number | null;
  voice_code: string;
}

export async function listTtsVoices(locale: TtsLocale): Promise<ListTtsVoicesResult> {
  const api = getVipaaApiClient();
  return api.get<ListTtsVoicesResult>('/api/vipaa/v1/tts/voices', {
    query: { locale },
  });
}

export async function listGroupTasksTtsStatus(
  groupId: string
): Promise<TaskStepTtsStatusItem[]> {
  const api = getVipaaApiClient();
  return api.get<TaskStepTtsStatusItem[]>(
    `/api/vipaa/v1/creator/task-groups/${encodeURIComponent(groupId)}/tasks/tts-status`
  );
}

export async function generateTaskStepTts(
  taskId: string,
  stepId: string,
  voiceCode?: string
): Promise<GenerateTaskStepTtsResult> {
  const api = getVipaaApiClient();
  const body = voiceCode ? { voice_code: voiceCode } : {};
  return api.post<GenerateTaskStepTtsResult>(
    `/api/vipaa/v1/creator/tasks/${encodeURIComponent(taskId)}/steps/${encodeURIComponent(stepId)}/tts/generate`,
    body
  );
}

export async function getTaskStepTtsUrl(
  taskId: string,
  stepId: string
): Promise<TaskStepTtsUrlResult> {
  const api = getVipaaApiClient();
  return api.get<TaskStepTtsUrlResult>(
    `/api/vipaa/v1/tasks/${encodeURIComponent(taskId)}/steps/${encodeURIComponent(stepId)}/tts-url`
  );
}
