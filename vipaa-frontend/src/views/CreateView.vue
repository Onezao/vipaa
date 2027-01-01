<!-- /** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */ -->
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import AppFilterPills, { type FilterPillOption } from '@/components/ui/AppFilterPills.vue';
import AppSheet from '@/components/ui/AppSheet.vue';
import { SUBJECT_CODES, isValidSubjectCode } from '@/utils/subject';
import {
  useCreatorStore,
  type TaskGroupCategory,
  type TaskGroupStatus,
  type TaskGroupVisibility,
} from '@/stores/creator.store';

const router = useRouter();
const { t } = useI18n();
const creatorStore = useCreatorStore();

const activeStatus = ref('all');
const createOpen = ref(false);
const groupTitle = ref('');
const groupCategory = ref<TaskGroupCategory>('SPACED_REPETITION');
const groupSubject = ref('');
const groupVisibility = ref<TaskGroupVisibility>('PRIVATE');
const errorMessage = ref('');
const loadError = ref('');

onMounted(async () => {
  loadError.value = '';
  try {
    await creatorStore.fetchGroups();
    loadError.value = '';
  } catch (err) {
    loadError.value = err instanceof Error && err.message ? err.message : t('create.loadFailed');
  }
});

const statusOptions = computed<FilterPillOption[]>(() => [
  { value: 'all', label: t('create.filterAll') },
  { value: 'draft', label: t('create.filterDraft') },
  { value: 'published', label: t('create.filterPublished') },
  { value: 'takedown', label: t('create.filterTakedown') },
]);

const subjectOptions = computed<FilterPillOption[]>(() =>
  SUBJECT_CODES.map((code) => ({ value: code, label: t(`subjects.${code}`) }))
);

const filteredGroups = computed(() => {
  if (activeStatus.value === 'all') {
    return creatorStore.groups;
  }
  const target = activeStatus.value.toUpperCase() as TaskGroupStatus;
  return creatorStore.groups.filter((group) => group.status === target);
});

function getStatusLabel(status: TaskGroupStatus): string {
  if (status === 'PUBLISHED') return t('create.filterPublished');
  if (status === 'TAKEDOWN') return t('create.filterTakedown');
  return t('create.filterDraft');
}

function getStatusClass(status: TaskGroupStatus): string {
  if (status === 'PUBLISHED') return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  if (status === 'TAKEDOWN') return 'bg-rose-50 text-rose-700 border-rose-200';
  return 'bg-slate-100 text-slate-600 border-slate-200';
}

function openCreateSheet(): void {
  groupTitle.value = '';
  groupSubject.value = '';
  groupCategory.value = 'SPACED_REPETITION';
  groupVisibility.value = 'PRIVATE';
  errorMessage.value = '';
  createOpen.value = true;
}

async function handleCreateSubmit(): Promise<void> {
  const title = groupTitle.value.trim();
  if (!title) {
    return;
  }
  errorMessage.value = '';
  if (!isValidSubjectCode(groupSubject.value)) {
    errorMessage.value = t('create.subjectRequired');
    return;
  }
  try {
    const result = await creatorStore.createGroup({
      title,
      category: groupCategory.value,
      subject: groupSubject.value,
      visibility: groupVisibility.value,
    });
    if (result.tasks.length > 0) {
      creatorStore.activeGroupTasks = [...creatorStore.activeGroupTasks, ...result.tasks];
    }
    createOpen.value = false;
    await router.push({
      name: 'creator-group-tasks',
      params: { groupId: result.taskGroup.id },
    });
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : t('create.loadFailed');
  }
}
</script>

<template>
  <div class="space-y-4">
    <p
      v-if="loadError"
      class="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700"
      role="alert"
    >
      {{ loadError }}
    </p>

    <!-- Row 1: quota hint + compact action buttons -->
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div class="min-w-0">
        <span class="text-xs font-semibold text-slate-700">{{ t('create.quotaHint') }}</span>
        <span class="ml-1.5 text-xs font-medium text-slate-500 tabular-nums">
          {{ creatorStore.groups.length }} / 50
        </span>
      </div>

      <div class="flex shrink-0 items-center gap-2">
        <button
          type="button"
          class="inline-flex h-8 items-center gap-1 rounded-lg bg-indigo-600 px-2.5 text-xs font-medium text-white transition hover:bg-indigo-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 active:scale-[0.98]"
          @click="openCreateSheet"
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
    <section
      v-if="filteredGroups.length === 0"
      class="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center shadow-sm"
    >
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
        @click="openCreateSheet"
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

    <!-- Group list -->
    <ul v-else class="grid gap-3 sm:grid-cols-2">
      <li
        v-for="group in filteredGroups"
        :key="group.id"
        class="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm"
      >
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0">
            <span
              v-if="group.is_official_starter"
              class="mb-1 inline-flex items-center rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700"
            >
              {{ t('create.officialStarterBadge') }}
            </span>
            <h2 class="truncate text-sm font-semibold text-slate-900">{{ group.title }}</h2>
            <p class="mt-1 text-xs text-slate-500 tabular-nums">
              {{ t('create.taskCount', { count: group.active_task_count }) }} ·
              {{ t('create.subscriberCount', { count: group.subscriber_count }) }}
            </p>
          </div>
          <span
            class="inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[11px] font-medium"
            :class="getStatusClass(group.status)"
          >
            {{ getStatusLabel(group.status) }}
          </span>
        </div>

        <div class="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
          <button
            type="button"
            class="inline-flex h-7 items-center rounded-lg bg-indigo-50 px-2.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
            @click="router.push({ name: 'creator-group-tasks', params: { groupId: group.id } })"
          >
            {{ t('create.manageTasks') }}
          </button>
          <button
            type="button"
            class="inline-flex h-7 items-center rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            @click="router.push({ name: 'creator-group-codes', params: { groupId: group.id } })"
          >
            {{ t('create.manageCodes') }}
          </button>
          <button
            type="button"
            class="inline-flex h-7 items-center rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            @click="router.push({ name: 'creator-group-preview', params: { groupId: group.id } })"
          >
            {{ t('create.previewGroup') }}
          </button>
        </div>
      </li>
    </ul>

    <!-- Create group sheet -->
    <AppSheet :open="createOpen" :title="t('create.newGroup')" @close="createOpen = false">
      <form class="space-y-4" @submit.prevent="handleCreateSubmit">
        <div class="space-y-1.5">
          <label class="block text-xs font-semibold text-slate-700">
            {{ t('create.groupTitleLabel') }}
          </label>
          <input
            v-model="groupTitle"
            type="text"
            required
            :placeholder="t('create.groupTitlePlaceholder')"
            class="h-10 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-100"
          />
        </div>

        <div class="space-y-1.5">
          <span class="block text-xs font-semibold text-slate-700">
            {{ t('create.groupCategoryLabel') }}
          </span>
          <div class="flex gap-2">
            <button
              type="button"
              class="inline-flex h-9 flex-1 items-center justify-center rounded-xl border text-xs font-semibold transition"
              :class="
                groupCategory === 'SPACED_REPETITION'
                  ? 'border-indigo-600 bg-indigo-50 text-indigo-700'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              "
              @click="groupCategory = 'SPACED_REPETITION'"
            >
              {{ t('create.categorySpaced') }}
            </button>
            <button
              type="button"
              class="inline-flex h-9 flex-1 items-center justify-center rounded-xl border text-xs font-semibold transition"
              :class="
                groupCategory === 'ONE_TIME'
                  ? 'border-indigo-600 bg-indigo-50 text-indigo-700'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              "
              @click="groupCategory = 'ONE_TIME'"
            >
              {{ t('create.categoryOneTime') }}
            </button>
          </div>
        </div>

        <div class="space-y-1.5">
          <span class="block text-xs font-semibold text-slate-700">
            {{ t('create.groupSubjectLabel') }}
          </span>
          <AppFilterPills v-model="groupSubject" :options="subjectOptions" size="sm" />
        </div>

        <div class="space-y-1.5">
          <span class="block text-xs font-semibold text-slate-700">
            {{ t('create.groupVisibilityLabel') }}
          </span>
          <div class="flex gap-2">
            <button
              type="button"
              class="inline-flex h-9 flex-1 items-center justify-center rounded-xl border text-xs font-semibold transition"
              :class="
                groupVisibility === 'PRIVATE'
                  ? 'border-indigo-600 bg-indigo-50 text-indigo-700'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              "
              @click="groupVisibility = 'PRIVATE'"
            >
              {{ t('create.visibilityPrivate') }}
            </button>
            <button
              type="button"
              class="inline-flex h-9 flex-1 items-center justify-center rounded-xl border text-xs font-semibold transition"
              :class="
                groupVisibility === 'PUBLIC'
                  ? 'border-indigo-600 bg-indigo-50 text-indigo-700'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              "
              @click="groupVisibility = 'PUBLIC'"
            >
              {{ t('create.visibilityPublic') }}
            </button>
          </div>
        </div>

        <p
          v-if="errorMessage"
          class="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700"
          role="alert"
        >
          {{ errorMessage }}
        </p>

        <button
          type="submit"
          :disabled="creatorStore.loading"
          class="inline-flex h-10 w-full items-center justify-center rounded-xl bg-indigo-600 text-sm font-semibold text-white transition hover:bg-indigo-700 disabled:opacity-50"
        >
          {{ creatorStore.loading ? t('create.creating') : t('create.createSubmit') }}
        </button>
      </form>
    </AppSheet>
  </div>
</template>
