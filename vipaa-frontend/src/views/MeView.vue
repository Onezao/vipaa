<!-- /** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */ -->
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { AUTH_TOKEN_STORAGE_KEY } from '@/router/guard';
import { getVipaaAuthSession } from '@/stores/apiClient';
import { useStudySettingsStore } from '@/stores/studySettings.store';
import { performMeLogout, resolveProfileDisplayName } from '@/utils/meProfile';

const router = useRouter();
const { t, locale } = useI18n();
const studySettingsStore = useStudySettingsStore();

const currentLanguageLabel = computed(() => (locale.value === 'zh-CN' ? '简体中文' : 'English'));
const displayName = computed(() =>
  resolveProfileDisplayName(
    studySettingsStore.profile,
    (accountId) => t('me.userFallback', { id: accountId }),
    t('me.guestName')
  )
);
const loggingOut = ref(false);
const appVersion = 'v0.1.0';

onMounted(async () => {
  if (!Boolean(getVipaaAuthSession().getAccessToken())) {
    return;
  }
  try {
    await studySettingsStore.fetchProfile();
  } catch {
    // Keep fallback display name when profile fetch fails.
  }
});

function toggleLocale(): void {
  locale.value = locale.value === 'zh-CN' ? 'en-US' : 'zh-CN';
}

function openRecords(): void {
  void router.push('/records');
}

function openProfileSettings(): void {
  void router.push('/me/profile');
}

function openStudySettings(): void {
  void router.push('/me/study-settings');
}

function openSecuritySettings(): void {
  void router.push('/me/security');
}

async function handleLogout(): Promise<void> {
  if (loggingOut.value) {
    return;
  }
  loggingOut.value = true;
  try {
    await performMeLogout({
      sessionClient: getVipaaAuthSession(),
      tokenStorageKey: AUTH_TOKEN_STORAGE_KEY,
      onBeforeRedirect: () => {
        studySettingsStore.profile = null;
      },
      replaceRoute: (path) => router.replace(path),
    });
  } finally {
    loggingOut.value = false;
  }
}
</script>

<template>
  <div class="space-y-4">
    <!-- Profile summary card -->
    <button
      type="button"
      class="flex w-full items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-white p-4 text-left shadow-sm transition hover:bg-slate-50"
      @click="openProfileSettings"
    >
      <div class="flex min-w-0 items-center gap-3">
        <div
          class="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-indigo-100 text-base font-semibold text-indigo-700"
        >
          <svg
            class="h-6 w-6"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <circle cx="12" cy="8" r="4" />
            <path d="M5 20a7 7 0 0 1 14 0" />
          </svg>
        </div>
        <div class="min-w-0">
          <div class="truncate text-base font-semibold text-slate-900">{{ displayName }}</div>
          <p class="mt-0.5 text-xs text-slate-500">{{ t('app.beijingTimeHint') }}</p>
        </div>
      </div>
      <span class="flex shrink-0 items-center gap-1 text-xs font-medium text-slate-500">
        <span>{{ t('me.profileSettings') }}</span>
        <svg
          class="h-4 w-4 text-slate-500"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="m9 18 6-6-6-6" />
        </svg>
      </span>
    </button>

    <!-- Account & Study settings -->
    <section class="space-y-1.5">
      <h2 class="px-1 text-xs font-semibold text-slate-500">{{ t('me.profileSection') }}</h2>
      <div class="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-sm">
        <button
          type="button"
          class="flex min-h-[52px] w-full items-center justify-between gap-3 px-4 py-3 text-left transition hover:bg-slate-50 active:bg-slate-100"
          @click="openRecords"
        >
          <span class="flex min-w-0 items-center gap-3">
            <svg
              class="h-4 w-4 shrink-0 text-slate-600"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <rect width="18" height="18" x="3" y="4" rx="2" />
              <path d="M16 2v4" />
              <path d="M8 2v4" />
              <path d="M3 10h18" />
            </svg>
            <span class="truncate text-sm font-medium text-slate-900">{{ t('records.title') }}</span>
          </span>
          <svg
            class="h-4 w-4 shrink-0 text-slate-500"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="m9 18 6-6-6-6" />
          </svg>
        </button>

        <button
          type="button"
          class="flex min-h-[52px] w-full items-center justify-between gap-3 px-4 py-3 text-left transition hover:bg-slate-50 active:bg-slate-100"
          @click="openStudySettings"
        >
          <span class="flex min-w-0 items-center gap-3">
            <svg
              class="h-4 w-4 shrink-0 text-slate-600"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <line x1="4" x2="20" y1="6" y2="6" />
              <line x1="4" x2="20" y1="12" y2="12" />
              <line x1="4" x2="20" y1="18" y2="18" />
              <circle cx="8" cy="6" r="2" />
              <circle cx="16" cy="12" r="2" />
              <circle cx="10" cy="18" r="2" />
            </svg>
            <span class="truncate text-sm font-medium text-slate-900">{{ t('me.studySettings') }}</span>
          </span>
          <svg
            class="h-4 w-4 shrink-0 text-slate-500"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="m9 18 6-6-6-6" />
          </svg>
        </button>

        <button
          type="button"
          class="flex min-h-[52px] w-full items-center justify-between gap-3 px-4 py-3 text-left transition hover:bg-slate-50 active:bg-slate-100"
          @click="toggleLocale"
        >
          <span class="flex min-w-0 items-center gap-3">
            <svg
              class="h-4 w-4 shrink-0 text-slate-600"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <circle cx="12" cy="12" r="10" />
              <path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20" />
              <path d="M2 12h20" />
            </svg>
            <span class="truncate text-sm font-medium text-slate-900">{{ t('me.language') }}</span>
          </span>
          <span class="flex shrink-0 items-center gap-1.5 text-xs text-slate-500">
            <span>{{ currentLanguageLabel }}</span>
            <svg
              class="h-4 w-4"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="m9 18 6-6-6-6" />
            </svg>
          </span>
        </button>

        <button
          type="button"
          class="flex min-h-[52px] w-full items-center justify-between gap-3 px-4 py-3 text-left transition hover:bg-slate-50 active:bg-slate-100"
          @click="openSecuritySettings"
        >
          <span class="flex min-w-0 items-center gap-3">
            <svg
              class="h-4 w-4 shrink-0 text-slate-600"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <rect width="18" height="11" x="3" y="11" rx="2" />
              <path d="M7 11V7a5 5 0 0 1 10 0v4" />
            </svg>
            <span class="truncate text-sm font-medium text-slate-900">{{ t('me.changePassword') }}</span>
          </span>
          <svg
            class="h-4 w-4 shrink-0 text-slate-500"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="m9 18 6-6-6-6" />
          </svg>
        </button>

        <button
          type="button"
          class="flex min-h-[52px] w-full items-center justify-between gap-3 px-4 py-3 text-left transition hover:bg-slate-50 active:bg-slate-100"
          @click="openSecuritySettings"
        >
          <span class="flex min-w-0 items-center gap-3">
            <svg
              class="h-4 w-4 shrink-0 text-slate-600"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <rect width="14" height="20" x="5" y="2" rx="2" />
              <path d="M12 18h.01" />
            </svg>
            <span class="truncate text-sm font-medium text-slate-900">{{ t('me.rebindPhone') }}</span>
          </span>
          <svg
            class="h-4 w-4 shrink-0 text-slate-500"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="m9 18 6-6-6-6" />
          </svg>
        </button>
      </div>
    </section>

    <!-- App & cache 3-row section -->
    <section class="space-y-1.5">
      <h2 class="px-1 text-xs font-semibold text-slate-500">{{ t('me.appSection') }}</h2>
      <div class="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-sm">
        <button
          type="button"
          class="flex min-h-[52px] w-full items-center justify-between gap-3 px-4 py-3 text-left transition hover:bg-slate-50 active:bg-slate-100"
        >
          <span class="flex min-w-0 items-center gap-3">
            <svg
              class="h-4 w-4 shrink-0 text-slate-600"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="7 10 12 15 17 10" />
              <line x1="12" x2="12" y1="15" y2="3" />
            </svg>
            <span class="truncate text-sm font-medium text-slate-900">{{ t('me.installApp') }}</span>
          </span>
          <svg
            class="h-4 w-4 shrink-0 text-slate-500"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="m9 18 6-6-6-6" />
          </svg>
        </button>

        <button
          type="button"
          class="flex min-h-[52px] w-full items-center justify-between gap-3 px-4 py-3 text-left transition hover:bg-slate-50 active:bg-slate-100"
        >
          <span class="flex min-w-0 items-center gap-3">
            <svg
              class="h-4 w-4 shrink-0 text-slate-600"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
              <path d="M3 3v5h5" />
              <path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16" />
              <path d="M16 16h5v5" />
            </svg>
            <span class="truncate text-sm font-medium text-slate-900">{{ t('me.checkUpdate') }}</span>
          </span>
          <span class="flex shrink-0 items-center gap-1.5 text-xs text-slate-500">
            <span>{{ appVersion }}</span>
            <svg
              class="h-4 w-4"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="m9 18 6-6-6-6" />
            </svg>
          </span>
        </button>

        <button
          type="button"
          class="flex min-h-[52px] w-full items-center justify-between gap-3 px-4 py-3 text-left transition hover:bg-slate-50 active:bg-slate-100"
        >
          <span class="flex min-w-0 items-center gap-3">
            <svg
              class="h-4 w-4 shrink-0 text-slate-600"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="M3 6h18" />
              <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6" />
              <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" />
            </svg>
            <span class="truncate text-sm font-medium text-slate-900">{{ t('me.clearCache') }}</span>
          </span>
          <svg
            class="h-4 w-4 shrink-0 text-slate-500"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="m9 18 6-6-6-6" />
          </svg>
        </button>
      </div>
      <p class="px-1 text-center text-[11px] text-slate-500">
        {{ t('me.versionLabel') }} {{ appVersion }}
      </p>
    </section>

    <!-- Logout & Delete account -->
    <section class="grid grid-cols-2 gap-2.5 pt-1">
      <button
        type="button"
        :disabled="loggingOut"
        class="inline-flex h-9 items-center justify-center rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 transition hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 active:scale-[0.98] disabled:opacity-50"
        @click="handleLogout"
      >
        {{ t('me.logout') }}
      </button>
      <button
        type="button"
        class="inline-flex h-9 items-center justify-center rounded-xl border border-rose-200 bg-white text-xs font-semibold text-rose-600 transition hover:bg-rose-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 active:scale-[0.98]"
        @click="openSecuritySettings"
      >
        {{ t('me.deleteAccount') }}
      </button>
    </section>
  </div>
</template>
