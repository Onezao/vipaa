<!-- /** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */ -->
<script setup lang="ts">
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import AppFilterPills, { type FilterPillOption } from '@/components/ui/AppFilterPills.vue';

const { t } = useI18n();

const activeStatus = ref('all');

const statusOptions = computed<FilterPillOption[]>(() => [
  { value: 'all', label: t('create.filterAll') },
  { value: 'draft', label: t('create.filterDraft') },
  { value: 'published', label: t('create.filterPublished') },
  { value: 'takedown', label: t('create.filterTakedown') },
]);
</script>

<template>
  <div class="space-y-4">
    <!-- Row 1: quota hint + compact action buttons -->
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div class="min-w-0">
        <span class="text-xs font-semibold text-slate-700">{{ t('create.quotaHint') }}</span>
        <span class="ml-1.5 text-xs font-medium text-slate-500 tabular-nums">0 / 50</span>
      </div>

      <div class="flex shrink-0 items-center gap-2">
        <button
          type="button"
          class="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 active:scale-[0.98]"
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
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
            <polyline points="17 8 12 3 7 8" />
            <line x1="12" x2="12" y1="3" y2="15" />
          </svg>
          <span>{{ t('create.batchImport') }}</span>
        </button>

        <button
          type="button"
          class="inline-flex h-8 items-center gap-1 rounded-lg bg-indigo-600 px-2.5 text-xs font-medium text-white transition hover:bg-indigo-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 active:scale-[0.98]"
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
            <path d="M12 5v14" />
            <path d="M5 12h14" />
          </svg>
          <span>{{ t('create.newGroup') }}</span>
        </button>
      </div>
    </div>

    <!-- Row 2: status filter pills -->
    <AppFilterPills v-model="activeStatus" :options="statusOptions" />

    <!-- Empty guide card -->
    <section class="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center shadow-sm">
      <div
        class="mx-auto flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600"
      >
        <svg
          class="h-5 w-5"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <rect width="18" height="18" x="3" y="3" rx="4" />
          <path d="M12 8v8" />
          <path d="M8 12h8" />
        </svg>
      </div>
      <h2 class="mt-3 text-sm font-semibold text-slate-900">{{ t('create.emptyTitle') }}</h2>
      <p class="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-slate-500">
        {{ t('create.emptyHint') }}
      </p>
      <button
        type="button"
        class="mt-4 inline-flex h-8 items-center gap-1 rounded-lg bg-indigo-600 px-3 text-xs font-medium text-white transition hover:bg-indigo-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 active:scale-[0.98]"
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
          <path d="M12 5v14" />
          <path d="M5 12h14" />
        </svg>
        <span>{{ t('create.newGroup') }}</span>
      </button>
    </section>
  </div>
</template>
