/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ref } from 'vue';
import { defineStore } from 'pinia';
import { getVipaaApiClient } from './apiClient';

export interface UserProfile {
  account_id: string;
  nickname: string | null;
  bio: string | null;
  gender: string | null;
  locale: string | null;
}

export interface UpdateProfilePayload {
  nickname?: string | null;
  bio?: string | null;
  gender?: string | null;
  locale?: 'zh-CN' | 'en-US';
}

export interface ProfileResponse {
  profile: UserProfile;
}

export interface StudySettingsPayload {
  daily_new_limit: number;
  daily_review_limit: number;
  fuzzy_pinyin_enabled?: boolean;
}

export interface DeleteAccountPayload {
  password: string;
}

function extractErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.length > 0) {
    return error.message;
  }
  return 'Request failed';
}

export const useStudySettingsStore = defineStore('studySettings', () => {
  const profile = ref<UserProfile | null>(null);
  const dailyNewLimit = ref(10);
  const dailyReviewLimit = ref(20);
  const fuzzyPinyinEnabled = ref(false);
  const loading = ref(false);
  const saving = ref(false);
  const error = ref<string | null>(null);

  async function fetchProfile(): Promise<UserProfile> {
    loading.value = true;
    error.value = null;
    try {
      const api = getVipaaApiClient();
      const result = await api.get<ProfileResponse>('/api/vipaa/v1/me/profile');
      profile.value = result.profile;
      return result.profile;
    } catch (caughtError) {
      error.value = extractErrorMessage(caughtError);
      throw caughtError;
    } finally {
      loading.value = false;
    }
  }

  async function updateProfile(payload: UpdateProfilePayload): Promise<UserProfile> {
    saving.value = true;
    error.value = null;
    try {
      const api = getVipaaApiClient();
      const result = await api.patch<ProfileResponse>('/api/vipaa/v1/me/profile', payload);
      profile.value = result.profile;
      return result.profile;
    } catch (caughtError) {
      error.value = extractErrorMessage(caughtError);
      throw caughtError;
    } finally {
      saving.value = false;
    }
  }

  async function saveSettings<T = Record<string, unknown>>(
    payload: StudySettingsPayload
  ): Promise<T> {
    saving.value = true;
    error.value = null;
    try {
      const api = getVipaaApiClient();
      const result = await api.patch<T>('/api/vipaa/v1/me/study-settings', payload);
      dailyNewLimit.value = payload.daily_new_limit;
      dailyReviewLimit.value = payload.daily_review_limit;
      if (payload.fuzzy_pinyin_enabled !== undefined) {
        fuzzyPinyinEnabled.value = payload.fuzzy_pinyin_enabled;
      }
      return result;
    } catch (caughtError) {
      error.value = extractErrorMessage(caughtError);
      throw caughtError;
    } finally {
      saving.value = false;
    }
  }

  async function deleteAccount<T = Record<string, unknown>>(
    payload: DeleteAccountPayload
  ): Promise<T> {
    saving.value = true;
    error.value = null;
    try {
      const api = getVipaaApiClient();
      return await api.delete<T>('/api/vipaa/v1/me/account', { body: payload });
    } catch (caughtError) {
      error.value = extractErrorMessage(caughtError);
      throw caughtError;
    } finally {
      saving.value = false;
    }
  }

  return {
    profile,
    dailyNewLimit,
    dailyReviewLimit,
    fuzzyPinyinEnabled,
    loading,
    saving,
    error,
    fetchProfile,
    updateProfile,
    saveSettings,
    deleteAccount,
  };
});
