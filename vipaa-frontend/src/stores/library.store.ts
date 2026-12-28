/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ref } from 'vue';
import { defineStore } from 'pinia';
import { getVipaaApiClient } from './apiClient';

export type LibraryTaskGroupCategory = 'SPACED_REPETITION' | 'ONE_TIME';
export type LibraryTaskGroupStatus = 'DRAFT' | 'PUBLISHED' | 'TAKEDOWN';
export type LibraryTakedownReason = 'CREATOR' | 'ADMIN_VIOLATION' | 'ACCOUNT_DELETED';

export interface LibraryShelfItem {
  taskGroupId: string;
  title: string;
  category: LibraryTaskGroupCategory;
  subCategory: string | null;
  subject: string | null;
  groupType: string | null;
  status: LibraryTaskGroupStatus;
  takedownReason: LibraryTakedownReason | null;
  activeTaskCount: number;
  masteredCount: number;
  isPinned: boolean;
  pinnedAt: string | Date | null;
  hasUnreadNew: boolean;
  latestTaskAddedAt: string | Date | null;
  lastViewedNewAt: string | Date | null;
}

export interface LibraryShelfResult {
  active: LibraryShelfItem[];
  unsubscribed: LibraryShelfItem[];
}

export interface StarterGroupItem {
  id: string;
  creator_account_id: string;
  title: string;
  category: LibraryTaskGroupCategory;
  sub_category: string | null;
  subject: string | null;
  group_type: string | null;
  visibility: 'PRIVATE' | 'PUBLIC';
  min_review_rounds: number;
  step_template_key: string;
  status: LibraryTaskGroupStatus;
  takedown_reason: LibraryTakedownReason | null;
  subscriber_count: number;
  active_task_count: number;
  is_official_starter: boolean;
  latest_task_added_at: string | Date | null;
  created_at: string | Date;
  updated_at: string | Date;
}

export interface JoinStarterGroupResult {
  taskGroupId: string;
  firstTaskId: string | null;
  isNewSubscription: boolean;
}

export interface RedeemCodeResult {
  taskGroupId: string;
  title: string;
  isNewSubscription: boolean;
  isRestored: boolean;
}

function extractErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.length > 0) {
    return error.message;
  }
  return 'Request failed';
}

export const useLibraryStore = defineStore('library', () => {
  const subscriptions = ref<LibraryShelfItem[]>([]);
  const unsubscribedSubscriptions = ref<LibraryShelfItem[]>([]);
  const starterGroups = ref<StarterGroupItem[]>([]);
  const loading = ref(false);
  const error = ref<string | null>(null);

  async function fetchSubscriptions(): Promise<LibraryShelfResult> {
    loading.value = true;
    error.value = null;
    try {
      const api = getVipaaApiClient();
      const result = await api.get<LibraryShelfResult>(
        '/api/vipaa/v1/library/subscriptions'
      );
      subscriptions.value = result.active;
      unsubscribedSubscriptions.value = result.unsubscribed;
      return result;
    } catch (caughtError) {
      error.value = extractErrorMessage(caughtError);
      throw caughtError;
    } finally {
      loading.value = false;
    }
  }

  async function fetchStarterGroups(): Promise<StarterGroupItem[]> {
    loading.value = true;
    error.value = null;
    try {
      const api = getVipaaApiClient();
      const result = await api.get<StarterGroupItem[]>('/api/vipaa/v1/starter-groups');
      starterGroups.value = result;
      return result;
    } catch (caughtError) {
      error.value = extractErrorMessage(caughtError);
      throw caughtError;
    } finally {
      loading.value = false;
    }
  }

  async function joinStarterGroup(groupId: string): Promise<JoinStarterGroupResult> {
    loading.value = true;
    error.value = null;
    try {
      const api = getVipaaApiClient();
      return await api.post<JoinStarterGroupResult>(
        `/api/vipaa/v1/starter-groups/${encodeURIComponent(groupId)}/join`
      );
    } catch (caughtError) {
      error.value = extractErrorMessage(caughtError);
      throw caughtError;
    } finally {
      loading.value = false;
    }
  }

  async function redeemCode(code: string): Promise<RedeemCodeResult> {
    loading.value = true;
    error.value = null;
    try {
      const api = getVipaaApiClient();
      return await api.post<RedeemCodeResult>('/api/vipaa/v1/subscriptions/redeem', {
        code,
      });
    } catch (caughtError) {
      error.value = extractErrorMessage(caughtError);
      throw caughtError;
    } finally {
      loading.value = false;
    }
  }

  async function togglePin<T = Record<string, unknown>>(
    groupId: string,
    isPinned: boolean
  ): Promise<T> {
    loading.value = true;
    error.value = null;
    try {
      const api = getVipaaApiClient();
      return await api.post<T>(
        `/api/vipaa/v1/library/subscriptions/${encodeURIComponent(groupId)}/pin`,
        { pinned: isPinned }
      );
    } catch (caughtError) {
      error.value = extractErrorMessage(caughtError);
      throw caughtError;
    } finally {
      loading.value = false;
    }
  }

  async function unsubscribe<T = Record<string, unknown>>(groupId: string): Promise<T> {
    loading.value = true;
    error.value = null;
    try {
      const api = getVipaaApiClient();
      return await api.delete<T>(
        `/api/vipaa/v1/library/subscriptions/${encodeURIComponent(groupId)}`
      );
    } catch (caughtError) {
      error.value = extractErrorMessage(caughtError);
      throw caughtError;
    } finally {
      loading.value = false;
    }
  }

  async function restore<T = Record<string, unknown>>(groupId: string): Promise<T> {
    loading.value = true;
    error.value = null;
    try {
      const api = getVipaaApiClient();
      return await api.post<T>(
        `/api/vipaa/v1/library/subscriptions/${encodeURIComponent(groupId)}/restore`
      );
    } catch (caughtError) {
      error.value = extractErrorMessage(caughtError);
      throw caughtError;
    } finally {
      loading.value = false;
    }
  }

  return {
    subscriptions,
    unsubscribedSubscriptions,
    starterGroups,
    loading,
    error,
    fetchSubscriptions,
    fetchStarterGroups,
    joinStarterGroup,
    redeemCode,
    togglePin,
    unsubscribe,
    restore,
  };
});
