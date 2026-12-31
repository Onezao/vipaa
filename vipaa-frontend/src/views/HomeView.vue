<!-- /** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */ -->
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import AppSheet from '@/components/ui/AppSheet.vue';
import { ApiClientError } from '@/api/client';
import { resolveErrorMessage } from '@/i18n';
import { useLibraryStore } from '@/stores/library.store';
import { useStudyStore, type TodayQueueItem } from '@/stores/study.store';

const router = useRouter();
const { t } = useI18n();
const studyStore = useStudyStore();
const libraryStore = useLibraryStore();

const redeemOpen = ref(false);
const subscriptionCode = ref('');
const redeemSubmitting = ref(false);
const redeemError = ref('');
const redeemSuccessMessage = ref('');
const extraBatchLoading = ref(false);

const reviewItems = computed<TodayQueueItem[]>(() => studyStore.todayQueue?.reviewItems ?? []);
const newItems = computed<TodayQueueItem[]>(() => studyStore.todayQueue?.newItems ?? []);
const remainingCount = computed(() => reviewItems.value.length + newItems.value.length);
const completedCount = computed(() => studyStore.todayQueue?.completedCount ?? 0);
const totalCount = computed(() => studyStore.todayQueue?.totalCount ?? 0);
const progressPercent = computed(() => {
  if (totalCount.value <= 0) {
    return 0;
  }
  const pct = Math.round((completedCount.value / totalCount.value) * 100);
  return Math.max(0, Math.min(100, pct));
});
const streakDays = computed(() => studyStore.overview?.current_streak_days ?? 0);
const effectiveMinutes = computed(() =>
  Math.floor((studyStore.todayQueue?.effectiveStudySec ?? 0) / 60)
);
const overflowReviewCount = computed(() => studyStore.todayQueue?.overflowReviewCount ?? 0);
const allPlannedCleared = computed(() => Boolean(studyStore.todayQueue?.allPlannedCleared));
const canExtraBatch = computed(() => Boolean(studyStore.todayQueue?.canExtraBatch));
const nextItem = computed<TodayQueueItem | undefined>(
  () => reviewItems.value[0] ?? newItems.value[0]
);
const initialLoading = computed(() => studyStore.loading && studyStore.todayQueue === null);
const hasDashboardLoadError = computed(
  () => Boolean(studyStore.error) && studyStore.todayQueue === null
);

const recentDays = computed(() => {
  const heatmap = studyStore.overview?.heatmap ?? [];
  if (heatmap.length > 0) {
    return heatmap.map((cell, index) => ({ id: index, level: cell.heatmap_level }));
  }
  return Array.from({ length: 14 }, (_, index) => ({ id: index, level: 0 }));
});

const primaryDisabled = computed(
  () =>
    studyStore.loading ||
    studyStore.sessionStatus === 'submitting' ||
    extraBatchLoading.value
);

const primaryLabel = computed(() => {
  if (nextItem.value) {
    return t('home.startNext');
  }
  if (canExtraBatch.value) {
    return t('home.extraBatch');
  }
  return t('home.startNext');
});

function getHeatmapCellClass(level: number): string {
  if (level === 1) return 'bg-emerald-200';
  if (level === 2) return 'bg-emerald-400';
  if (level === 3) return 'bg-emerald-600';
  return 'bg-slate-100';
}

function openRecords(): void {
  router.push('/records');
}

function openMistakes(): void {
  router.push('/records?filter=MISTAKES_DEDUPED');
}

function openLibrary(): void {
  router.push('/library');
}

function openTask(item: TodayQueueItem): void {
  router.push({ name: 'study', params: { taskId: item.taskId } });
}

async function handlePrimaryAction(): Promise<void> {
  if (primaryDisabled.value) {
    return;
  }
  if (nextItem.value) {
    openTask(nextItem.value);
    return;
  }
  if (canExtraBatch.value) {
    extraBatchLoading.value = true;
    try {
      const queue = await studyStore.requestExtraBatch();
      const first = queue.reviewItems?.[0] ?? queue.newItems?.[0];
      if (first) {
        router.push({ name: 'study', params: { taskId: first.taskId } });
      }
    } catch {
      // Store captures a localized error message for the error block.
    } finally {
      extraBatchLoading.value = false;
    }
    return;
  }
  openLibrary();
}

async function handleRetry(): Promise<void> {
  await studyStore.fetchHomeDashboard();
}

function openRedeem(): void {
  redeemError.value = '';
  redeemSuccessMessage.value = '';
  redeemOpen.value = true;
}

function closeRedeem(): void {
  redeemOpen.value = false;
  redeemError.value = '';
}

function resolveRedeemError(error: unknown): string {
  if (error instanceof ApiClientError && error.code) {
    return resolveErrorMessage(error.code);
  }
  return resolveErrorMessage('UNKNOWN');
}

async function handleRedeemSubmit(): Promise<void> {
  const code = subscriptionCode.value.trim();
  if (!code || redeemSubmitting.value) {
    return;
  }
  redeemSubmitting.value = true;
  redeemError.value = '';
  redeemSuccessMessage.value = '';
  try {
    await libraryStore.redeemCode(code);
    subscriptionCode.value = '';
    redeemOpen.value = false;
    redeemSuccessMessage.value = t('library.redeemSuccess');
    await studyStore.fetchHomeDashboard();
  } catch (error) {
    redeemError.value = resolveRedeemError(error);
  } finally {
    redeemSubmitting.value = false;
  }
}

onMounted(() => {
  void studyStore.fetchHomeDashboard();
});
</script>

<template>
  <div class="space-y-4">
    <div
      v-if="studyStore.error"
      role="alert"
      class="flex items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700"
    >
      <div class="min-w-0 space-y-0.5">
        <p>{{ t('home.loadFailed') }}</p>
        <p v-if="studyStore.error" class="text-[11px] text-rose-600">{{ studyStore.error }}</p>
      </div>
      <button
        type="button"
        class="inline-flex h-7 shrink-0 items-center rounded-lg border border-rose-300 bg-white px-2.5 text-xs font-semibold text-rose-700 transition hover:bg-rose-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
        @click="handleRetry"
      >
        {{ t('home.retry') }}
      </button>
    </div>

    <p
      v-if="redeemSuccessMessage"
      class="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-medium text-emerald-700"
    >
      {{ redeemSuccessMessage }}
    </p>

    <!-- Summary Card -->
    <section class="space-y-3 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm">
      <div class="flex items-start justify-between gap-2">
        <div>
          <p class="text-xs font-medium text-slate-500">{{ t('home.summaryTitle') }}</p>
          <div class="mt-0.5 flex items-baseline gap-1.5">
            <span class="text-2xl font-semibold tracking-tight text-slate-900 tabular-nums">
              {{ completedCount }} / {{ totalCount }}
            </span>
            <span class="text-[11px] text-slate-500">{{ t('home.progressLabel') }}</span>
          </div>
        </div>
        <div class="text-right">
          <div
            class="inline-flex items-center gap-1 rounded-full border border-amber-200/70 bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800"
          >
            <svg
              class="h-3.5 w-3.5"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path
                d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"
              />
            </svg>
            <span class="tabular-nums">{{ streakDays }}</span>
            <span>{{ t('home.streakDays') }}</span>
          </div>
          <p class="mt-1 text-xs text-slate-500">
            {{ t('home.effectiveMinutes') }}
            <span class="font-semibold text-slate-800 tabular-nums">{{ effectiveMinutes }}</span>
          </p>
        </div>
      </div>

      <div class="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
        <div
          class="h-1.5 rounded-full bg-indigo-600 transition-all duration-300"
          :style="{ width: `${progressPercent}%` }"
        />
      </div>

      <!-- 14-day mini heatmap strip -->
      <button
        type="button"
        class="group w-full rounded-xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
        @click="openRecords"
      >
        <div class="mb-1.5 flex items-center justify-between text-[11px] text-slate-500">
          <span>{{ t('home.recent14Days') }}</span>
          <span class="inline-flex items-center gap-0.5 font-medium text-indigo-600 group-hover:underline">
            <span>{{ t('records.title') }}</span>
            <svg
              class="h-3.5 w-3.5"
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
        </div>
        <div class="grid gap-1" style="grid-template-columns: repeat(14, minmax(0, 1fr))">
          <span
            v-for="cell in recentDays"
            :key="cell.id"
            class="h-3 rounded-[3px]"
            :class="getHeatmapCellClass(cell.level)"
          />
        </div>
      </button>

      <button
        type="button"
        class="inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 text-sm font-semibold text-white transition hover:bg-indigo-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
        :disabled="primaryDisabled"
        @click="handlePrimaryAction"
      >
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
          <polygon points="6 3 20 12 6 21 6 3" />
        </svg>
        <span>{{ primaryLabel }}</span>
      </button>
    </section>

    <!-- Compact 2-slot shortcut bar -->
    <section class="grid grid-cols-2 gap-2.5">
      <button
        type="button"
        class="flex h-[52px] items-center justify-center gap-2 rounded-2xl border border-slate-200/80 bg-white px-3.5 shadow-sm transition hover:border-indigo-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 active:scale-[0.98]"
        @click="openRedeem"
      >
        <span class="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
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
            <circle cx="7.5" cy="15.5" r="5.5" />
            <path d="m21 2-9.6 9.6" />
            <path d="m15.5 7.5 3 3L22 7l-3-3" />
          </svg>
        </span>
        <span class="whitespace-nowrap text-xs font-semibold text-slate-800">
          {{ t('home.shortcutCode') }}
        </span>
      </button>

      <button
        type="button"
        class="flex h-[52px] items-center justify-center gap-2 rounded-2xl border border-slate-200/80 bg-white px-3.5 shadow-sm transition hover:border-rose-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 active:scale-[0.98]"
        @click="openMistakes"
      >
        <span class="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-rose-50 text-rose-600">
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
            <circle cx="12" cy="12" r="10" />
            <path d="M12 8v4" />
            <path d="M12 16h.01" />
          </svg>
        </span>
        <span class="whitespace-nowrap text-xs font-semibold text-slate-800">
          {{ t('home.shortcutMistakes') }}
        </span>
      </button>
    </section>

    <!-- Today queue section -->
    <section class="space-y-2.5">
      <div class="flex items-center justify-between px-1">
        <h2 class="text-sm font-semibold text-slate-900">{{ t('home.todayQueue') }}</h2>
        <span class="text-xs text-slate-500 tabular-nums">{{ remainingCount }}</span>
      </div>

      <div
        v-if="initialLoading"
        class="space-y-2 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm"
        aria-busy="true"
      >
        <div class="h-4 w-2/3 animate-pulse rounded bg-slate-100" />
        <div class="h-3 w-1/2 animate-pulse rounded bg-slate-100" />
        <div class="h-12 w-full animate-pulse rounded-xl bg-slate-100" />
      </div>

      <template v-else-if="remainingCount > 0">
        <div v-if="reviewItems.length > 0" class="space-y-2">
          <h3 class="px-1 text-xs font-semibold text-slate-600">
            {{ t('home.reviewSection') }} ({{ reviewItems.length }})
          </h3>
          <button
            v-for="item in reviewItems"
            :key="item.taskId"
            type="button"
            class="box-border flex w-full items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-white p-3 text-left shadow-sm transition hover:border-indigo-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 active:scale-[0.99]"
            @click="openTask(item)"
          >
            <span class="min-w-0 flex-1 space-y-1">
              <span class="flex flex-wrap items-center gap-1.5">
                <span class="rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700">
                  {{ t('home.reviewSection') }}
                </span>
                <span
                  v-if="item.completedReviewRounds > 0"
                  class="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600"
                >
                  {{ t('home.roundLabel', { count: item.completedReviewRounds }) }}
                </span>
                <span
                  v-if="item.isDeferredToTail"
                  class="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600"
                >
                  {{ t('study.deferredToTail') }}
                </span>
              </span>
              <span class="block truncate text-sm font-semibold text-slate-900">{{ item.title }}</span>
              <span class="block truncate text-xs text-slate-500">{{ item.taskGroupTitle }}</span>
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
          <p
            v-if="overflowReviewCount > 0"
            class="rounded-xl border border-amber-300 bg-amber-50/50 px-3.5 py-2.5 text-xs leading-relaxed text-amber-800"
          >
            {{ t('home.overflowReviewHint', { count: overflowReviewCount }) }}
          </p>
        </div>

        <div v-if="newItems.length > 0" class="space-y-2">
          <h3 class="px-1 text-xs font-semibold text-slate-600">
            {{ t('home.newSection') }} ({{ newItems.length }})
          </h3>
          <button
            v-for="item in newItems"
            :key="item.taskId"
            type="button"
            class="box-border flex w-full items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-white p-3 text-left shadow-sm transition hover:border-indigo-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 active:scale-[0.99]"
            @click="openTask(item)"
          >
            <span class="min-w-0 flex-1 space-y-1">
              <span class="flex flex-wrap items-center gap-1.5">
                <span class="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
                  {{ t('home.newSection') }}
                </span>
                <span
                  v-if="item.isDeferredToTail"
                  class="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600"
                >
                  {{ t('study.deferredToTail') }}
                </span>
              </span>
              <span class="block truncate text-sm font-semibold text-slate-900">{{ item.title }}</span>
              <span class="block truncate text-xs text-slate-500">{{ item.taskGroupTitle }}</span>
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
      </template>

      <div
        v-else-if="allPlannedCleared"
        class="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-5 text-center shadow-sm"
      >
        <p class="text-sm font-semibold text-slate-900">{{ t('home.allCleared') }}</p>
      </div>

      <div
        v-else-if="!hasDashboardLoadError"
        class="rounded-2xl border border-dashed border-slate-300 bg-white p-5 text-center shadow-sm"
      >
        <h3 class="text-sm font-semibold text-slate-900">{{ t('home.emptyTitle') }}</h3>
        <p class="mt-1.5 text-xs leading-relaxed text-slate-500">{{ t('home.emptyHint') }}</p>
        <button
          type="button"
          class="mt-4 inline-flex h-9 items-center justify-center rounded-xl bg-indigo-600 px-4 text-xs font-semibold text-white transition hover:bg-indigo-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 active:scale-[0.98]"
          @click="openLibrary"
        >
          {{ t('home.starterJoin') }}
        </button>
      </div>
    </section>

    <!-- Subscription code sheet -->
    <AppSheet :open="redeemOpen" :title="t('home.shortcutCode')" @close="closeRedeem">
      <form class="space-y-3" @submit.prevent="handleRedeemSubmit">
        <input
          v-model="subscriptionCode"
          type="text"
          :placeholder="t('library.redeemPlaceholder')"
          class="h-10 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-100"
        />
        <p
          v-if="redeemError"
          role="alert"
          class="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs text-rose-700"
        >
          {{ redeemError }}
        </p>
        <button
          type="submit"
          :disabled="redeemSubmitting || subscriptionCode.trim().length === 0"
          class="inline-flex h-10 w-full items-center justify-center rounded-xl bg-indigo-600 text-sm font-semibold text-white transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {{ t('library.redeemSubmit') }}
        </button>
      </form>
    </AppSheet>
  </div>
</template>
