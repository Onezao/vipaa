<!-- /** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */ -->
<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { useI18n } from 'vue-i18n';
import AppFilterPills, { type FilterPillOption } from '@/components/ui/AppFilterPills.vue';
import AppSheet from '@/components/ui/AppSheet.vue';
import {
  useRecordsStore,
  type AttemptStatus,
  type RecordFilter,
  type StudyRecordSummary,
} from '@/stores/records.store';
import { formatBeijingDateTime } from '@/utils/beijingTime';

const route = useRoute();
const { t } = useI18n();
const recordsStore = useRecordsStore();

const initialFilter = route.query.filter === 'MISTAKES_DEDUPED' ? 'mistakes' : 'all';
const activeFilter = ref(initialFilter);
const selectedDate = ref<string | null>(null);
const detailOpen = ref(false);
const detailLoading = ref(false);
const detailError = ref('');
const lastAttemptId = ref<string | null>(null);

const filterMap: Record<string, RecordFilter> = {
  all: 'ALL',
  mistakes: 'MISTAKES_DEDUPED',
  manual: 'MANUAL_PASSED',
  self: 'SELF_CHECKED',
};

const heatmapCells = computed(() => {
  if (recordsStore.overview?.heatmap?.length) {
    return recordsStore.overview.heatmap.map((day, index) => ({
      index,
      date: day.date,
      level: day.heatmap_level,
    }));
  }
  return Array.from({ length: 100 }, (_, index) => ({
    index,
    date: null as string | null,
    level: 0,
  }));
});

const streakDays = computed(() => recordsStore.overview?.current_streak_days ?? 0);
const totalMinutes = computed(() =>
  Math.floor((recordsStore.overview?.total_effective_study_sec ?? 0) / 60)
);
const totalAttempts = computed(() => recordsStore.overview?.total_attempt_count ?? 0);
const avgAccuracyText = computed(() => {
  const value = recordsStore.overview?.avg_accuracy_30d;
  if (value === null || value === undefined) {
    return '--';
  }
  return `${Math.round(value)}%`;
});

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

function getStatusLabel(status: AttemptStatus): string {
  if (status === 'PASSED') return t('records.statusPassed');
  if (status === 'FAILED') return t('records.statusFailed');
  if (status === 'MANUAL_PASSED') return t('records.statusManualPassed');
  return t('records.statusSelfChecked');
}

function getStatusBadgeClass(status: AttemptStatus): string {
  if (status === 'PASSED') return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  if (status === 'FAILED') return 'bg-amber-50 text-amber-700 border-amber-200';
  if (status === 'MANUAL_PASSED') return 'bg-indigo-50 text-indigo-700 border-indigo-200';
  return 'bg-slate-100 text-slate-600 border-slate-200';
}

function getModeLabel(mode: string): string {
  const normalized = mode.toUpperCase();
  if (normalized === 'PLANNED') return t('study.modePlanned');
  if (normalized === 'FREE') return t('study.modeFree');
  return mode;
}

interface SnapshotField {
  label: string;
  value: string;
}

function getSnapshotFields(snapshot: Record<string, unknown>): SnapshotField[] {
  const fields: SnapshotField[] = [];
  if (typeof snapshot.title === 'string' && snapshot.title.trim().length > 0) {
    fields.push({ label: t('records.snapshotTitleLabel'), value: snapshot.title.trim() });
  }
  if (typeof snapshot.reference_text === 'string' && snapshot.reference_text.trim().length > 0) {
    fields.push({
      label: t('records.snapshotReferenceLabel'),
      value: snapshot.reference_text.trim(),
    });
  }
  if (typeof snapshot.prompt === 'string' && snapshot.prompt.trim().length > 0) {
    fields.push({ label: t('records.snapshotPromptLabel'), value: snapshot.prompt.trim() });
  }
  if (fields.length === 0) {
    for (const [key, val] of Object.entries(snapshot)) {
      if (typeof val === 'string' && val.trim().length > 0) {
        fields.push({ label: key, value: val.trim() });
      }
    }
  }
  return fields;
}

async function loadRecords(cursor?: string): Promise<void> {
  try {
    await recordsStore.fetchRecords({
      filter: filterMap[activeFilter.value] ?? 'ALL',
      date: selectedDate.value ?? undefined,
      cursor,
    });
  } catch {
    // Store records the error message; keep view responsive.
  }
}

async function loadInitialData(): Promise<void> {
  try {
    await Promise.all([recordsStore.fetchOverview('100'), loadRecords()]);
  } catch {
    // Keep empty/fallback UI visible on network errors.
  }
}

function toggleCell(date: string | null): void {
  if (!date) {
    return;
  }
  selectedDate.value = selectedDate.value === date ? null : date;
}

function clearDateSelection(): void {
  selectedDate.value = null;
}

async function fetchDetailById(attemptId: string): Promise<void> {
  detailLoading.value = true;
  detailError.value = '';
  recordsStore.clearSelectedRecord();
  try {
    await recordsStore.fetchRecordDetail(attemptId);
  } catch (err) {
    detailError.value = err instanceof Error ? err.message : t('records.detailError');
  } finally {
    detailLoading.value = false;
  }
}

async function openRecordDetail(record: StudyRecordSummary): Promise<void> {
  lastAttemptId.value = record.attempt_id;
  detailOpen.value = true;
  await fetchDetailById(record.attempt_id);
}

async function retryRecordDetail(): Promise<void> {
  if (!lastAttemptId.value) {
    return;
  }
  await fetchDetailById(lastAttemptId.value);
}

function closeRecordDetail(): void {
  detailOpen.value = false;
  detailError.value = '';
  lastAttemptId.value = null;
  recordsStore.clearSelectedRecord();
}

watch([activeFilter, selectedDate], () => {
  void loadRecords();
});

onMounted(() => {
  void loadInitialData();
});
</script>

<template>
  <div class="space-y-4">
    <!-- Overview + 100-day heatmap -->
    <section class="space-y-3.5 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm">
      <!-- 4-card overview grid -->
      <div class="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <div class="rounded-xl border border-slate-100 bg-slate-50 px-2.5 py-2.5 text-center">
          <p class="text-lg font-bold text-indigo-700 tabular-nums">{{ streakDays }}</p>
          <p class="text-[11px] font-medium text-slate-500">{{ t('records.streak') }}</p>
        </div>
        <div class="rounded-xl border border-slate-100 bg-slate-50 px-2.5 py-2.5 text-center">
          <p class="text-lg font-bold text-slate-900 tabular-nums">{{ totalMinutes }}</p>
          <p class="text-[11px] font-medium text-slate-500">{{ t('records.totalTime') }}</p>
        </div>
        <div class="rounded-xl border border-slate-100 bg-slate-50 px-2.5 py-2.5 text-center">
          <p class="text-lg font-bold text-slate-900 tabular-nums">{{ totalAttempts }}</p>
          <p class="text-[11px] font-medium text-slate-500">{{ t('records.totalAttempts') }}</p>
        </div>
        <div class="rounded-xl border border-emerald-100 bg-emerald-50/60 px-2.5 py-2.5 text-center">
          <p class="text-lg font-bold text-emerald-700 tabular-nums">{{ avgAccuracyText }}</p>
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
              cell.date && selectedDate === cell.date ? 'ring-2 ring-indigo-600 ring-offset-1' : '',
            ]"
            :aria-label="cell.date ?? `${cell.index + 1}`"
            @click="toggleCell(cell.date)"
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

      <div v-if="selectedDate !== null" class="flex justify-end">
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

    <!-- Records timeline -->
    <section
      v-if="recordsStore.records.length === 0"
      class="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center shadow-sm"
    >
      <p class="text-xs leading-relaxed text-slate-500">{{ t('records.emptyHint') }}</p>
    </section>

    <ul v-else class="space-y-2.5">
      <li v-for="record in recordsStore.records" :key="record.attempt_id">
        <button
          type="button"
          class="flex w-full items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-white p-3.5 text-left shadow-sm transition hover:border-indigo-200 hover:bg-slate-50/60"
          @click="openRecordDetail(record)"
        >
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-1.5">
              <span class="truncate text-sm font-semibold text-slate-900">{{ record.title }}</span>
              <span
                v-if="record.is_task_removed || record.is_group_unsubscribed"
                class="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600"
              >
                {{ t('records.removedTag') }}
              </span>
            </div>
            <p class="mt-0.5 truncate text-xs text-slate-500">
              {{ record.task_group_title }} · {{ formatBeijingDateTime(record.created_at) }}
            </p>
          </div>

          <div class="flex shrink-0 flex-col items-end gap-1">
            <span
              class="inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium"
              :class="getStatusBadgeClass(record.status)"
            >
              {{ getStatusLabel(record.status) }}
            </span>
            <span v-if="record.ai_score !== null" class="text-xs font-semibold text-slate-700 tabular-nums">
              {{ Math.round(record.ai_score) }}%
            </span>
          </div>
        </button>
      </li>
    </ul>

    <div v-if="recordsStore.nextCursor" class="flex justify-center pt-1">
      <button
        type="button"
        :disabled="recordsStore.loading"
        class="inline-flex h-9 items-center rounded-xl border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        @click="loadRecords(recordsStore.nextCursor)"
      >
        {{ recordsStore.loading ? t('records.loadingMore') : t('records.loadMore') }}
      </button>
    </div>

    <!-- Detail drawer -->
    <AppSheet :open="detailOpen" :title="t('records.detailTitle')" @close="closeRecordDetail">
      <div v-if="detailLoading" class="py-6 text-center text-xs text-slate-500">
        {{ t('records.detailLoading') }}
      </div>

      <div
        v-else-if="detailError"
        class="space-y-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-4 text-center"
        role="alert"
      >
        <p class="text-xs text-rose-700">{{ detailError }}</p>
        <button
          type="button"
          class="inline-flex h-8 items-center rounded-lg border border-rose-200 bg-white px-3 text-xs font-semibold text-rose-700 hover:bg-rose-50"
          @click="retryRecordDetail"
        >
          {{ t('records.detailRetry') }}
        </button>
      </div>

      <div v-else-if="recordsStore.selectedRecord" class="space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="min-w-0">
            <p class="truncate text-sm font-semibold text-slate-900">
              {{ recordsStore.selectedRecord.task_group_title }}
            </p>
            <p class="mt-0.5 text-xs text-slate-500">
              {{ formatBeijingDateTime(recordsStore.selectedRecord.created_at) }}
            </p>
          </div>
          <span
            class="inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium"
            :class="getStatusBadgeClass(recordsStore.selectedRecord.status)"
          >
            {{ getStatusLabel(recordsStore.selectedRecord.status) }}
          </span>
        </div>

        <div class="grid grid-cols-3 gap-2">
          <div class="rounded-xl border border-slate-100 bg-slate-50 px-2.5 py-2.5">
            <p class="text-[11px] text-slate-500">{{ t('records.detailStatus') }}</p>
            <p class="mt-0.5 text-sm font-semibold text-slate-800">
              {{ getStatusLabel(recordsStore.selectedRecord.status) }}
            </p>
          </div>
          <div class="rounded-xl border border-slate-100 bg-slate-50 px-2.5 py-2.5">
            <p class="text-[11px] text-slate-500">{{ t('records.detailScore') }}</p>
            <p class="mt-0.5 text-base font-bold text-slate-900 tabular-nums">
              {{
                recordsStore.selectedRecord.ai_score !== null
                  ? `${Math.round(recordsStore.selectedRecord.ai_score)}%`
                  : t('records.detailNoScore')
              }}
            </p>
          </div>
          <div class="rounded-xl border border-slate-100 bg-slate-50 px-2.5 py-2.5">
            <p class="text-[11px] text-slate-500">{{ t('records.detailMode') }}</p>
            <p class="mt-0.5 text-sm font-semibold text-slate-800">
              {{ getModeLabel(recordsStore.selectedRecord.practice_mode) }}
            </p>
          </div>
        </div>

        <div
          v-if="recordsStore.selectedRecord.manual_override"
          class="rounded-xl border border-indigo-200 bg-indigo-50/70 px-3.5 py-2.5 text-xs text-indigo-800"
        >
          <p class="font-semibold">{{ t('records.detailManualOverride') }}</p>
          <p v-if="recordsStore.selectedRecord.manual_override_reason" class="mt-1">
            {{ t('records.detailManualReason') }}: {{ recordsStore.selectedRecord.manual_override_reason }}
          </p>
        </div>

        <div class="space-y-1.5">
          <p class="text-xs font-semibold text-slate-700">{{ t('records.detailSnapshot') }}</p>
          <div
            v-if="getSnapshotFields(recordsStore.selectedRecord.task_content_snapshot).length > 0"
            class="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3"
          >
            <div
              v-for="field in getSnapshotFields(recordsStore.selectedRecord.task_content_snapshot)"
              :key="field.label"
              class="space-y-0.5"
            >
              <p class="text-[11px] font-medium text-slate-500">{{ field.label }}</p>
              <p class="whitespace-pre-wrap text-xs leading-relaxed text-slate-800">
                {{ field.value }}
              </p>
            </div>
          </div>
          <p
            v-else
            class="rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 text-xs text-slate-500"
          >
            {{ t('records.snapshotEmpty') }}
          </p>
        </div>
      </div>
    </AppSheet>
  </div>
</template>
