/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ref } from 'vue';
import { defineStore } from 'pinia';
import { getVipaaApiClient } from './apiClient';
import type { TaskStepTtsStatusItem, TtsStatus } from '@/api/tts';
import type { SubjectCode } from '@/utils/subject';

export type TaskGroupCategory = 'SPACED_REPETITION' | 'ONE_TIME';
export type TaskGroupVisibility = 'PRIVATE' | 'PUBLIC';
export type CapabilityKey = 'voice_recite' | 'vision_dictation' | 'vision_blanks';
export type SubscriptionCodeType = 'SINGLE_USE' | 'LIMITED_SHARED';

export interface CreatorTaskInputItem {
  title: string;
  estimated_duration_sec?: number | null;
  capability_key?: CapabilityKey;
  payload: Record<string, unknown>;
  polyphone_overrides?: Record<string, string>;
}

export interface CreateTaskGroupPayload {
  title: string;
  category: TaskGroupCategory;
  sub_category?: string | null;
  subject: SubjectCode;
  group_type?: string | null;
  visibility?: TaskGroupVisibility;
  min_review_rounds?: number;
  publish_immediately?: boolean;
  tasks?: CreatorTaskInputItem[];
}

export interface HotUpdateTaskPayload {
  step_id: string;
  title: string;
  payload: Record<string, unknown>;
  estimated_duration_sec?: number | null;
  polyphone_overrides?: Record<string, string>;
  confirm_large_diff?: boolean;
  category?: TaskGroupCategory;
  sub_category?: string | null;
  group_type?: string | null;
}

export interface CreateCodePayload {
  code_type: SubscriptionCodeType;
  max_uses?: number;
  expires_at?: string | null;
}

export type TaskGroupStatus = 'DRAFT' | 'PUBLISHED' | 'TAKEDOWN';
export type TakedownReason = 'CREATOR' | 'ADMIN_VIOLATION' | 'ACCOUNT_DELETED';
export type TaskStatus = 'ACTIVE' | 'REMOVED';
export type SubscriptionCodeStatus = 'ACTIVE' | 'EXHAUSTED' | 'EXPIRED' | 'REVOKED';

export interface CreatorGroupSummary {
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
  latest_task_added_at: string | Date | null;
  created_at: string | Date;
  updated_at: string | Date;
}

export interface CreatorTaskItem {
  id: string;
  task_group_id: string;
  sort_order: number;
  title: string;
  estimated_duration_sec: number | null;
  status: TaskStatus;
  content_dedupe_hash: string | null;
  removed_at: string | Date | null;
  created_at: string | Date;
  updated_at: string | Date;
  step_id?: string | null;
  payload?: Record<string, unknown> | null;
  tts_status?: TtsStatus;
  has_audio?: boolean;
  tts_voice_code?: string | null;
  tts_audio_duration_ms?: number | null;
  tts_audio_stale?: boolean;
}

export interface CreatorTaskStepRow {
  id: string;
  step_order?: number;
  capability_key?: CapabilityKey;
  payload?: Record<string, unknown> | null;
  tts_status?: TtsStatus;
  has_audio?: boolean;
  tts_voice_code?: string | null;
  tts_audio_duration_ms?: number | null;
  tts_audio_stale?: boolean;
}

export interface CreatorTaskWithSteps extends CreatorTaskItem {
  steps?: CreatorTaskStepRow[];
}

export interface FetchTaskGroupsResult {
  groups: CreatorGroupSummary[];
}

export interface FetchGroupTasksResult {
  taskGroup: CreatorGroupSummary;
  tasks: CreatorTaskWithSteps[];
}

export interface CreateTaskGroupResult {
  taskGroup: CreatorGroupSummary;
  tasks: CreatorTaskItem[];
}

export interface BatchAppendTasksResult {
  duplicateCount: number;
  newCount: number;
  dryRun: boolean;
  appendedIds: string[];
}

export interface CreatorCodeItem {
  id: string;
  task_group_id: string;
  creator_account_id: string;
  code: string;
  code_type: SubscriptionCodeType;
  max_uses: number | null;
  used_count: number;
  status: SubscriptionCodeStatus;
  expires_at: string | Date | null;
  created_at: string | Date;
}

function extractErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.length > 0) {
    return error.message;
  }
  return 'Request failed';
}

export const useCreatorStore = defineStore('creator', () => {
  const groups = ref<CreatorGroupSummary[]>([]);
  const activeGroupTasks = ref<CreatorTaskItem[]>([]);
  const activeGroupCodes = ref<CreatorCodeItem[]>([]);
  const loading = ref(false);
  const error = ref<string | null>(null);

  async function createGroup(
    payload: CreateTaskGroupPayload
  ): Promise<CreateTaskGroupResult> {
    loading.value = true;
    error.value = null;
    try {
      const api = getVipaaApiClient();
      const result = await api.post<CreateTaskGroupResult>(
        '/api/vipaa/v1/creator/task-groups',
        payload
      );
      groups.value = [...groups.value, result.taskGroup];
      return result;
    } catch (caughtError) {
      error.value = extractErrorMessage(caughtError);
      throw caughtError;
    } finally {
      loading.value = false;
    }
  }

  async function publishGroup<T = Record<string, unknown>>(groupId: string): Promise<T> {
    loading.value = true;
    error.value = null;
    try {
      const api = getVipaaApiClient();
      return await api.post<T>(
        `/api/vipaa/v1/creator/task-groups/${encodeURIComponent(groupId)}/publish`
      );
    } catch (caughtError) {
      error.value = extractErrorMessage(caughtError);
      throw caughtError;
    } finally {
      loading.value = false;
    }
  }

  async function takedownGroup<T = Record<string, unknown>>(groupId: string): Promise<T> {
    loading.value = true;
    error.value = null;
    try {
      const api = getVipaaApiClient();
      return await api.post<T>(
        `/api/vipaa/v1/creator/task-groups/${encodeURIComponent(groupId)}/takedown`
      );
    } catch (caughtError) {
      error.value = extractErrorMessage(caughtError);
      throw caughtError;
    } finally {
      loading.value = false;
    }
  }

  async function republishGroup<T = Record<string, unknown>>(groupId: string): Promise<T> {
    loading.value = true;
    error.value = null;
    try {
      const api = getVipaaApiClient();
      return await api.post<T>(
        `/api/vipaa/v1/creator/task-groups/${encodeURIComponent(groupId)}/republish`
      );
    } catch (caughtError) {
      error.value = extractErrorMessage(caughtError);
      throw caughtError;
    } finally {
      loading.value = false;
    }
  }

  async function deleteGroup<T = Record<string, unknown>>(groupId: string): Promise<T> {
    loading.value = true;
    error.value = null;
    try {
      const api = getVipaaApiClient();
      const result = await api.delete<T>(
        `/api/vipaa/v1/creator/task-groups/${encodeURIComponent(groupId)}`
      );
      groups.value = groups.value.filter((group) => group.id !== groupId);
      return result;
    } catch (caughtError) {
      error.value = extractErrorMessage(caughtError);
      throw caughtError;
    } finally {
      loading.value = false;
    }
  }

  async function fetchGroups(): Promise<CreatorGroupSummary[]> {
    loading.value = true;
    error.value = null;
    try {
      const api = getVipaaApiClient();
      const result = await api.get<FetchTaskGroupsResult>(
        '/api/vipaa/v1/creator/task-groups'
      );
      groups.value = result.groups ?? [];
      return groups.value;
    } catch (caughtError) {
      error.value = extractErrorMessage(caughtError);
      throw caughtError;
    } finally {
      loading.value = false;
    }
  }

  async function fetchGroupTasks(groupId: string): Promise<CreatorTaskItem[]> {
    loading.value = true;
    error.value = null;
    try {
      const api = getVipaaApiClient();
      const result = await api.get<FetchGroupTasksResult>(
        `/api/vipaa/v1/creator/task-groups/${encodeURIComponent(groupId)}/tasks`
      );
      if (result.taskGroup) {
        const existingIndex = groups.value.findIndex((item) => item.id === result.taskGroup.id);
        if (existingIndex !== -1) {
          const nextGroups = [...groups.value];
          nextGroups[existingIndex] = result.taskGroup;
          groups.value = nextGroups;
        } else {
          groups.value = [...groups.value, result.taskGroup];
        }
      }
      const mapped: CreatorTaskItem[] = (result.tasks ?? []).map((task) => {
        const primaryStep = task.steps?.[0];
        return {
          id: task.id,
          task_group_id: task.task_group_id,
          sort_order: task.sort_order,
          title: task.title,
          estimated_duration_sec: task.estimated_duration_sec,
          status: task.status,
          content_dedupe_hash: task.content_dedupe_hash,
          removed_at: task.removed_at,
          created_at: task.created_at,
          updated_at: task.updated_at,
          step_id: primaryStep?.id ?? task.step_id ?? null,
          payload: primaryStep?.payload ?? task.payload ?? null,
          tts_status: primaryStep?.tts_status ?? task.tts_status ?? 'NONE',
          has_audio: primaryStep?.has_audio ?? task.has_audio ?? false,
          tts_voice_code: primaryStep?.tts_voice_code ?? task.tts_voice_code ?? null,
          tts_audio_duration_ms:
            primaryStep?.tts_audio_duration_ms ?? task.tts_audio_duration_ms ?? null,
          tts_audio_stale: primaryStep?.tts_audio_stale ?? task.tts_audio_stale ?? false,
        };
      });
      activeGroupTasks.value = mapped;
      return mapped;
    } catch (caughtError) {
      error.value = extractErrorMessage(caughtError);
      throw caughtError;
    } finally {
      loading.value = false;
    }
  }

  async function batchAppendTasks(
    groupId: string,
    items: CreatorTaskInputItem[],
    dryRun?: boolean
  ): Promise<BatchAppendTasksResult> {
    loading.value = true;
    error.value = null;
    try {
      const api = getVipaaApiClient();
      const body =
        dryRun !== undefined ? { tasks: items, dry_run: dryRun } : { tasks: items };
      return await api.post<BatchAppendTasksResult>(
        `/api/vipaa/v1/creator/task-groups/${encodeURIComponent(groupId)}/tasks/batch-append`,
        body
      );
    } catch (caughtError) {
      error.value = extractErrorMessage(caughtError);
      throw caughtError;
    } finally {
      loading.value = false;
    }
  }

  async function updateTask<T = Record<string, unknown>>(
    groupId: string,
    taskId: string,
    payload: HotUpdateTaskPayload
  ): Promise<T> {
    loading.value = true;
    error.value = null;
    try {
      const api = getVipaaApiClient();
      return await api.patch<T>(
        `/api/vipaa/v1/creator/task-groups/${encodeURIComponent(groupId)}/tasks/${encodeURIComponent(taskId)}`,
        payload
      );
    } catch (caughtError) {
      error.value = extractErrorMessage(caughtError);
      throw caughtError;
    } finally {
      loading.value = false;
    }
  }

  async function reorderTasks<T = Record<string, unknown>>(
    groupId: string,
    orderedTaskIds: string[]
  ): Promise<T> {
    loading.value = true;
    error.value = null;
    try {
      const api = getVipaaApiClient();
      return await api.put<T>(
        `/api/vipaa/v1/creator/task-groups/${encodeURIComponent(groupId)}/tasks/reorder`,
        { task_ids: orderedTaskIds }
      );
    } catch (caughtError) {
      error.value = extractErrorMessage(caughtError);
      throw caughtError;
    } finally {
      loading.value = false;
    }
  }

  async function deleteTask<T = Record<string, unknown>>(
    groupId: string,
    taskId: string
  ): Promise<T> {
    loading.value = true;
    error.value = null;
    try {
      const api = getVipaaApiClient();
      const result = await api.delete<T>(
        `/api/vipaa/v1/creator/task-groups/${encodeURIComponent(groupId)}/tasks/${encodeURIComponent(taskId)}`
      );
      activeGroupTasks.value = activeGroupTasks.value.filter((task) => task.id !== taskId);
      return result;
    } catch (caughtError) {
      error.value = extractErrorMessage(caughtError);
      throw caughtError;
    } finally {
      loading.value = false;
    }
  }

  async function fetchCodes(groupId: string): Promise<CreatorCodeItem[]> {
    loading.value = true;
    error.value = null;
    try {
      const api = getVipaaApiClient();
      const result = await api.get<
        CreatorCodeItem[] | { codes?: CreatorCodeItem[]; items?: CreatorCodeItem[] }
      >(`/api/vipaa/v1/creator/task-groups/${encodeURIComponent(groupId)}/codes`);
      const list = Array.isArray(result)
        ? result
        : (result.codes ?? result.items ?? []);
      activeGroupCodes.value = list;
      return list;
    } catch (caughtError) {
      error.value = extractErrorMessage(caughtError);
      throw caughtError;
    } finally {
      loading.value = false;
    }
  }

  async function createCode<T = CreatorCodeItem>(
    groupId: string,
    payload: CreateCodePayload
  ): Promise<T> {
    loading.value = true;
    error.value = null;
    try {
      const api = getVipaaApiClient();
      return await api.post<T>(
        `/api/vipaa/v1/creator/task-groups/${encodeURIComponent(groupId)}/codes`,
        payload
      );
    } catch (caughtError) {
      error.value = extractErrorMessage(caughtError);
      throw caughtError;
    } finally {
      loading.value = false;
    }
  }

  async function revokeCode<T = Record<string, unknown>>(
    groupId: string,
    codeId: string
  ): Promise<T> {
    loading.value = true;
    error.value = null;
    try {
      const api = getVipaaApiClient();
      return await api.post<T>(
        `/api/vipaa/v1/creator/task-groups/${encodeURIComponent(groupId)}/codes/${encodeURIComponent(codeId)}/revoke`
      );
    } catch (caughtError) {
      error.value = extractErrorMessage(caughtError);
      throw caughtError;
    } finally {
      loading.value = false;
    }
  }

  function patchTasksTtsStatus(items: TaskStepTtsStatusItem[]): void {
    if (items.length === 0) {
      return;
    }
    const statusByTaskId = new Map(items.map((item) => [item.task_id, item]));
    activeGroupTasks.value = activeGroupTasks.value.map((task) => {
      const next = statusByTaskId.get(task.id);
      if (!next) {
        return task;
      }
      if (task.step_id && next.step_id && task.step_id !== next.step_id) {
        return task;
      }
      return {
        ...task,
        tts_status: next.tts_status,
        has_audio: next.has_audio,
        tts_voice_code: next.tts_voice_code,
        tts_audio_duration_ms: next.tts_audio_duration_ms,
        tts_audio_stale: next.tts_audio_stale,
      };
    });
  }

  return {
    groups,
    activeGroupTasks,
    activeGroupCodes,
    loading,
    error,
    createGroup,
    publishGroup,
    takedownGroup,
    republishGroup,
    deleteGroup,
    fetchGroups,
    fetchGroupTasks,
    patchTasksTtsStatus,
    batchAppendTasks,
    updateTask,
    reorderTasks,
    deleteTask,
    fetchCodes,
    createCode,
    revokeCode,
  };
});
