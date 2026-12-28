/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ref } from 'vue';
import { defineStore } from 'pinia';
import type { ApiQueryValue } from '@/api/client';
import { getVipaaApiClient } from './apiClient';

export type RecordFilter =
  | 'ALL'
  | 'MISTAKES_DEDUPED'
  | 'FAILED_OR_MISTAKES'
  | 'MANUAL_PASSED'
  | 'SELF_CHECKED';

export interface ListRecordsQuery {
  filter?: RecordFilter;
  date?: string;
  cursor?: string;
  limit?: number;
}

export type RecordMediaStatus = 'AVAILABLE' | 'EXPIRED' | 'NONE';
export type HeatmapLevel = 0 | 1 | 2 | 3;
export type AttemptStatus = 'PASSED' | 'FAILED' | 'MANUAL_PASSED' | 'SELF_CHECKED';
export type MediaType = 'AUDIO' | 'IMAGE';
export type QuotaSource = 'DAILY_FREE' | 'EXTRA_QUOTA' | 'NONE';

export interface HeatmapDayItem {
  date: string;
  effective_study_sec: number;
  attempt_count: number;
  all_planned_cleared: boolean;
  heatmap_level: HeatmapLevel;
}

export interface StatsOverview {
  today: string;
  days: 14 | 100;
  current_streak_days: number;
  today_effective_study_sec: number;
  today_remaining_sec_to_light: number;
  heatmap: HeatmapDayItem[];
  total_effective_study_sec?: number;
  total_attempt_count?: number;
  avg_accuracy_30d?: number | null;
}

export interface StudyRecordSummary {
  attempt_id: string;
  task_id: string;
  task_group_id: string;
  task_group_title: string;
  title: string;
  capability_key: string;
  practice_mode: string;
  status: AttemptStatus;
  ai_score: number | null;
  ai_passed: boolean | null;
  has_mistakes: boolean;
  manual_override: boolean;
  is_task_removed: boolean;
  is_group_unsubscribed: boolean;
  created_at: string;
}

export interface ListRecordsResult {
  items: StudyRecordSummary[];
  next_cursor: string | null;
}

export interface RecordMediaUrlItem {
  media_type: MediaType;
  sort_order: number;
  url: string;
}

export interface RecordConsumptionSummary {
  audio_duration_sec: number | null;
  photo_count: number | null;
  quota_source: QuotaSource;
}

export interface StudyRecordDetail {
  attempt_id: string;
  task_id: string;
  task_group_id: string;
  task_group_title: string;
  capability_key: string;
  practice_mode: string;
  status: AttemptStatus;
  ai_score: number | null;
  ai_passed: boolean | null;
  has_mistakes: boolean;
  manual_override: boolean;
  manual_override_reason: string | null;
  manual_override_at: string | null;
  is_task_removed: boolean;
  is_group_unsubscribed: boolean;
  consumption: RecordConsumptionSummary;
  media_status: RecordMediaStatus;
  media_urls: RecordMediaUrlItem[];
  task_content_snapshot: Record<string, unknown>;
  ai_raw_result: Record<string, unknown> | null;
  created_at: string;
}

function extractErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.length > 0) {
    return error.message;
  }
  return 'Request failed';
}

export const useRecordsStore = defineStore('records', () => {
  const overview = ref<StatsOverview | null>(null);
  const records = ref<StudyRecordSummary[]>([]);
  const nextCursor = ref<string | null>(null);
  const selectedRecord = ref<StudyRecordDetail | null>(null);
  const loading = ref(false);
  const error = ref<string | null>(null);

  async function fetchOverview(days?: '14' | '100'): Promise<StatsOverview> {
    loading.value = true;
    error.value = null;
    try {
      const api = getVipaaApiClient();
      const query: Record<string, ApiQueryValue> | undefined = days ? { days } : undefined;
      const result = await api.get<StatsOverview>('/api/vipaa/v1/stats/overview', {
        query,
      });
      overview.value = result;
      return result;
    } catch (caughtError) {
      error.value = extractErrorMessage(caughtError);
      throw caughtError;
    } finally {
      loading.value = false;
    }
  }

  async function fetchRecords(query?: ListRecordsQuery): Promise<ListRecordsResult> {
    loading.value = true;
    error.value = null;
    try {
      const api = getVipaaApiClient();
      const serializedQuery: Record<string, ApiQueryValue> | undefined = query
        ? {
            filter: query.filter,
            date: query.date,
            cursor: query.cursor,
            limit: query.limit,
          }
        : undefined;
      const result = await api.get<ListRecordsResult>('/api/vipaa/v1/records', {
        query: serializedQuery,
      });
      records.value = query?.cursor ? [...records.value, ...result.items] : result.items;
      nextCursor.value = result.next_cursor;
      return result;
    } catch (caughtError) {
      error.value = extractErrorMessage(caughtError);
      throw caughtError;
    } finally {
      loading.value = false;
    }
  }

  async function fetchRecordDetail(attemptId: string): Promise<StudyRecordDetail> {
    loading.value = true;
    error.value = null;
    try {
      const api = getVipaaApiClient();
      const result = await api.get<StudyRecordDetail>(
        `/api/vipaa/v1/records/${encodeURIComponent(attemptId)}`
      );
      selectedRecord.value = result;
      return result;
    } catch (caughtError) {
      error.value = extractErrorMessage(caughtError);
      throw caughtError;
    } finally {
      loading.value = false;
    }
  }

  function clearSelectedRecord(): void {
    selectedRecord.value = null;
  }

  return {
    overview,
    records,
    nextCursor,
    selectedRecord,
    loading,
    error,
    fetchOverview,
    fetchRecords,
    fetchRecordDetail,
    clearSelectedRecord,
  };
});
