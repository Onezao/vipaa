<!-- /** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */ -->
<script setup lang="ts">
import { ref } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import AppSheet from '@/components/ui/AppSheet.vue';

const router = useRouter();
const { t } = useI18n();

const redeemOpen = ref(false);
const subscriptionCode = ref('');

const recentDays = Array.from({ length: 14 }, (_, index) => ({
  id: index,
  level: 0,
}));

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

function handleRedeemSubmit(): void {
  subscriptionCode.value = '';
  redeemOpen.value = false;
}
</script>

<template>
  <div class="space-y-4">
    <!-- Summary Card -->
    <section class="space-y-3 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm">
      <div class="flex items-start justify-between gap-2">
        <div>
          <p class="text-xs font-medium text-slate-500">{{ t('home.summaryTitle') }}</p>
          <div class="mt-0.5 flex items-baseline gap-1.5">
            <span class="text-2xl font-semibold tracking-tight text-slate-900 tabular-nums">0 / 0</span>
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
            <span class="tabular-nums">0</span>
            <span>{{ t('home.streakDays') }}</span>
          </div>
          <p class="mt-1 text-xs text-slate-500">
            {{ t('home.effectiveMinutes') }}
            <span class="font-semibold text-slate-800 tabular-nums">0</span>
          </p>
        </div>
      </div>

      <div class="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
        <div class="h-1.5 w-0 rounded-full bg-indigo-600 transition-all duration-300" />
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
        class="inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 text-sm font-semibold text-white transition hover:bg-indigo-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 active:scale-[0.98]"
        @click="openLibrary"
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
        <span>{{ t('home.startNext') }}</span>
      </button>
    </section>

    <!-- Compact 2-slot shortcut bar -->
    <section class="grid grid-cols-2 gap-2.5">
      <button
        type="button"
        class="flex h-[52px] items-center justify-center gap-2 rounded-2xl border border-slate-200/80 bg-white px-3.5 shadow-sm transition hover:border-indigo-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 active:scale-[0.98]"
        @click="redeemOpen = true"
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
        <span class="text-xs text-slate-500">0</span>
      </div>

      <div class="rounded-2xl border border-dashed border-slate-300 bg-white p-5 text-center shadow-sm">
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
    <AppSheet :open="redeemOpen" :title="t('home.shortcutCode')" @close="redeemOpen = false">
      <form class="space-y-3" @submit.prevent="handleRedeemSubmit">
        <input
          v-model="subscriptionCode"
          type="text"
          :placeholder="t('home.shortcutCode')"
          class="h-10 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-100"
        />
        <button
          type="submit"
          class="inline-flex h-10 w-full items-center justify-center rounded-xl bg-indigo-600 text-sm font-semibold text-white transition hover:bg-indigo-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 active:scale-[0.98]"
        >
          {{ t('home.shortcutCode') }}
        </button>
      </form>
    </AppSheet>
  </div>
</template>
