<!-- /** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */ -->
<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRoute } from 'vue-router';
import { useI18n } from 'vue-i18n';
import AppFilterPills, { type FilterPillOption } from '@/components/ui/AppFilterPills.vue';

const route = useRoute();
const { t } = useI18n();

const initialFilter = route.query.filter === 'MISTAKES_DEDUPED' ? 'mistakes' : 'all';
const activeFilter = ref(initialFilter);
const selectedCellIndex = ref<number | null>(null);

const heatmapCells = Array.from({ length: 100 }, (_, index) => ({
  index,
  level: 0,
}));

const filterOptions = computed<FilterPillOption[]>(() => [
  { value: 'all', label: t('records.filterAll') },
  { value: 'mistakes', label: t('records.filterMistakes') },
  { value: 'manual', label: t('records.filterManual') },
  { value: 'self', label: t('records.filterSelf') },
]);

function getHeatmapCellClass(level: number): string {
  if (level === 1) return 'bg-emerald-200';
  if (level === 2) return 'bg-emerald-400';
  if (level === 3) return 'bg-emerald-600';
  return 'bg-slate-100';
}

function toggleCell(index: number): void {
  selectedCellIndex.value = selectedCellIndex.value === index ? null : index;
}

function clearDateSelection(): void {
  selectedCellIndex.value = null;
}
</script>

<template>
  <div class="space-y-4">
    <!-- Overview + 100-day heatmap -->
    <section class="space-y-3.5 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm">
      <!-- 4-card overview grid -->
      <div class="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <div class="rounded-xl border border-slate-100 bg-slate-50 px-2.5 py-2.5 text-center">
          <p class="text-lg font-bold text-indigo-700 tabular-nums">0</p>
          <p class="text-[11px] font-medium text-slate-500">{{ t('records.streak') }}</p>
        </div>
        <div class="rounded-xl border border-slate-100 bg-slate-50 px-2.5 py-2.5 text-center">
          <p class="text-lg font-bold text-slate-900 tabular-nums">0</p>
          <p class="text-[11px] font-medium text-slate-500">{{ t('records.totalTime') }}</p>
        </div>
        <div class="rounded-xl border border-slate-100 bg-slate-50 px-2.5 py-2.5 text-center">
          <p class="text-lg font-bold text-slate-900 tabular-nums">0</p>
          <p class="text-[11px] font-medium text-slate-500">{{ t('records.totalAttempts') }}</p>
        </div>
        <div class="rounded-xl border border-emerald-100 bg-emerald-50/60 px-2.5 py-2.5 text-center">
          <p class="text-lg font-bold text-emerald-700 tabular-nums">--</p>
          <p class="text-[11px] font-medium text-slate-600">{{ t('records.avgAccuracy') }}</p>
        </div>
      </div>

      <!-- Heatmap title -->
      <div class="flex flex-wrap items-center justify-between gap-1.5 pt-1">
        <h2 class="text-sm font-semibold text-slate-900">{{ t('records.heatmapTitle') }}</h2>
        <span class="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
          UTC+8
        </span>
      </div>

      <!-- 100-day horizontal scroll grid -->
      <div class="overflow-x-auto pb-1">
        <div class="inline-grid min-w-max grid-flow-col grid-rows-5 gap-1.5">
          <button
            v-for="cell in heatmapCells"
            :key="cell.index"
            type="button"
            class="h-5 w-5 rounded-[4px] transition hover:opacity-85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            :class="[
              getHeatmapCellClass(cell.level),
              selectedCellIndex === cell.index ? 'ring-2 ring-indigo-600 ring-offset-1' : '',
            ]"
            :aria-label="`${cell.index + 1}`"
            @click="toggleCell(cell.index)"
          />
        </div>
      </div>

      <!-- 4-level legend -->
      <div class="grid grid-cols-2 gap-1.5 border-t border-slate-100 pt-2.5 text-[11px] text-slate-600 sm:grid-cols-4">
        <div class="flex items-center gap-1.5">
          <span class="h-3 w-3 shrink-0 rounded-[3px] border border-slate-200 bg-slate-100" />
          <span>{{ t('records.legendLess3') }}</span>
        </div>
        <div class="flex items-center gap-1.5">
          <span class="h-3 w-3 shrink-0 rounded-[3px] bg-emerald-200" />
          <span>{{ t('records.legend3to5') }}</span>
        </div>
        <div class="flex items-center gap-1.5">
          <span class="h-3 w-3 shrink-0 rounded-[3px] bg-emerald-400" />
          <span>{{ t('records.legend6to15') }}</span>
        </div>
        <div class="flex items-center gap-1.5">
          <span class="h-3 w-3 shrink-0 rounded-[3px] bg-emerald-600" />
          <span>{{ t('records.legendOver15') }}</span>
        </div>
      </div>

      <div v-if="selectedCellIndex !== null" class="flex justify-end">
        <button
          type="button"
          class="inline-flex h-7 items-center rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
          @click="clearDateSelection"
        >
          {{ t('records.clearDate') }}
        </button>
      </div>
    </section>

    <!-- Record filter pills -->
    <AppFilterPills v-model="activeFilter" :options="filterOptions" />

    <!-- Empty timeline state -->
    <section class="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center shadow-sm">
      <p class="text-xs leading-relaxed text-slate-500">{{ t('records.emptyHint') }}</p>
    </section>
  </div>
</template>
