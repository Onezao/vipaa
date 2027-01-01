<!-- /** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */ -->
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { ApiClientError } from '@/api/client';
import AppDialog from '@/components/ui/AppDialog.vue';
import AppSheet from '@/components/ui/AppSheet.vue';
import {
  useCreatorStore,
  type CapabilityKey,
  type CreatorTaskItem,
  type HotUpdateTaskPayload,
} from '@/stores/creator.store';

const route = useRoute();
const router = useRouter();
const { t } = useI18n();
const creatorStore = useCreatorStore();

const groupId = computed(() => String(route.params.groupId ?? ''));
const group = computed(() => creatorStore.groups.find((item) => item.id === groupId.value) ?? null);
const tasks = computed(() =>
  creatorStore.activeGroupTasks
    .filter((item) => item.task_group_id === groupId.value && item.status === 'ACTIVE')
    .sort((a, b) => a.sort_order - b.sort_order)
);

const sheetOpen = ref(false);
const editingTask = ref<CreatorTaskItem | null>(null);
const deleteTarget = ref<CreatorTaskItem | null>(null);
const largeDiffOpen = ref(false);
const feedbackError = ref('');

const formTitle = ref('');
const formContent = ref('');
const formCapability = ref<CapabilityKey>('voice_recite');
const formDurationSec = ref(60);

const capabilityOptions = computed<Array<{ value: CapabilityKey; label: string }>>(() => [
  { value: 'voice_recite', label: t('create.capabilityVoice') },
  { value: 'vision_dictation', label: t('create.capabilityDictation') },
  { value: 'vision_blanks', label: t('create.capabilityBlanks') },
]);

function openAddSheet(): void {
  editingTask.value = null;
  formTitle.value = '';
  formContent.value = '';
  formCapability.value = 'voice_recite';
  formDurationSec.value = 60;
  feedbackError.value = '';
  sheetOpen.value = true;
}

function extractTaskContent(payload?: Record<string, unknown> | null): string {
  if (!payload) {
    return '';
  }
  if (typeof payload.reference_text === 'string') {
    return payload.reference_text;
  }
  if (typeof payload.prompt === 'string') {
    return payload.prompt;
  }
  return '';
}

function openEditSheet(task: CreatorTaskItem): void {
  editingTask.value = task;
  formTitle.value = task.title;
  formContent.value = extractTaskContent(task.payload);
  formCapability.value = 'voice_recite';
  formDurationSec.value = task.estimated_duration_sec ?? 60;
  feedbackError.value = '';
  sheetOpen.value = true;
}

const editingMissingStepId = computed(
  () => editingTask.value !== null && !editingTask.value.step_id
);

onMounted(async () => {
  if (!groupId.value) {
    return;
  }
  feedbackError.value = '';
  try {
    await creatorStore.fetchGroupTasks(groupId.value);
  } catch (err) {
    feedbackError.value = err instanceof Error ? err.message : t('create.loadFailed');
  }
});

function applyTaskUpdate(
  taskId: string,
  title: string,
  nextPayload: Record<string, unknown>
): void {
  const updatedIndex = creatorStore.activeGroupTasks.findIndex(
    (item) => item.id === taskId
  );
  if (updatedIndex === -1) {
    return;
  }
  const current = creatorStore.activeGroupTasks[updatedIndex];
  creatorStore.activeGroupTasks[updatedIndex] = {
    ...current,
    title,
    estimated_duration_sec: formDurationSec.value,
    payload: nextPayload,
    updated_at: new Date().toISOString(),
  };
}

async function submitTaskEdit(confirmLargeDiff: boolean): Promise<boolean> {
  const editing = editingTask.value;
  if (!editing || !groupId.value) {
    return false;
  }
  const title = formTitle.value.trim();
  if (!title) {
    return false;
  }
  const realStepId = editing.step_id;
  if (!realStepId) {
    feedbackError.value = t('create.stepUnavailableHint');
    return false;
  }
  const nextPayload: Record<string, unknown> = {
    ...(editing.payload ?? {}),
    reference_text: formContent.value.trim(),
  };
  const payload: HotUpdateTaskPayload = {
    step_id: realStepId,
    title,
    estimated_duration_sec: formDurationSec.value,
    payload: nextPayload,
  };
  if (confirmLargeDiff) {
    payload.confirm_large_diff = true;
  }
  await creatorStore.updateTask(groupId.value, editing.id, payload);
  applyTaskUpdate(editing.id, title, nextPayload);
  return true;
}

function handleSheetClose(): void {
  if (largeDiffOpen.value) {
    return;
  }
  sheetOpen.value = false;
}

async function handleSaveTask(): Promise<void> {
  const title = formTitle.value.trim();
  if (!title || !groupId.value) {
    return;
  }
  feedbackError.value = '';
  try {
    if (editingTask.value) {
      if (!editingTask.value.step_id) {
        feedbackError.value = t('create.stepUnavailableHint');
        return;
      }
      try {
        const saved = await submitTaskEdit(false);
        if (saved) {
          sheetOpen.value = false;
        }
      } catch (err) {
        if (
          err instanceof ApiClientError &&
          err.code === 'LARGE_CONTENT_DIFF_CONFIRM_REQUIRED'
        ) {
          largeDiffOpen.value = true;
          return;
        }
        throw err;
      }
    } else {
      const createdPayload: Record<string, unknown> = {
        reference_text: formContent.value.trim(),
      };
      await creatorStore.batchAppendTasks(groupId.value, [
        {
          title,
          estimated_duration_sec: formDurationSec.value,
          capability_key: formCapability.value,
          payload: createdPayload,
        },
      ]);
      await creatorStore.fetchGroupTasks(groupId.value);
      sheetOpen.value = false;
    }
  } catch (err) {
    feedbackError.value = err instanceof Error ? err.message : t('create.loadFailed');
  }
}

function cancelLargeDiff(): void {
  largeDiffOpen.value = false;
}

async function confirmLargeDiffSave(): Promise<void> {
  if (creatorStore.loading) {
    return;
  }
  feedbackError.value = '';
  if (!groupId.value || !editingTask.value) {
    largeDiffOpen.value = false;
    return;
  }
  try {
    const saved = await submitTaskEdit(true);
    largeDiffOpen.value = false;
    if (saved) {
      sheetOpen.value = false;
    }
  } catch (err) {
    largeDiffOpen.value = false;
    feedbackError.value = err instanceof Error ? err.message : t('create.loadFailed');
  }
}

async function moveTask(index: number, delta: -1 | 1): Promise<void> {
  const targetIndex = index + delta;
  if (targetIndex < 0 || targetIndex >= tasks.value.length) {
    return;
  }
  const reordered = [...tasks.value];
  const [moved] = reordered.splice(index, 1);
  reordered.splice(targetIndex, 0, moved);
  const orderedIds = reordered.map((item) => item.id);
  try {
    await creatorStore.reorderTasks(groupId.value, orderedIds);
    const updatedOrder = new Map(orderedIds.map((id, idx) => [id, idx]));
    creatorStore.activeGroupTasks = creatorStore.activeGroupTasks.map((item) => {
      const nextOrder = updatedOrder.get(item.id);
      return nextOrder !== undefined ? { ...item, sort_order: nextOrder } : item;
    });
  } catch (err) {
    feedbackError.value = err instanceof Error ? err.message : t('create.loadFailed');
  }
}

async function confirmDelete(): Promise<void> {
  if (!deleteTarget.value) {
    return;
  }
  try {
    await creatorStore.deleteTask(groupId.value, deleteTarget.value.id);
    deleteTarget.value = null;
  } catch (err) {
    feedbackError.value = err instanceof Error ? err.message : t('create.loadFailed');
    deleteTarget.value = null;
  }
}
</script>

<template>
  <div class="space-y-4">
    <!-- Group header & quick links -->
    <section class="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm">
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div class="min-w-0">
          <h2 class="truncate text-base font-semibold text-slate-900">
            {{ group?.title ?? t('create.tasksTitle') }}
          </h2>
          <p class="mt-0.5 text-xs text-slate-500">
            {{ t('create.taskCount', { count: tasks.length }) }}
          </p>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <button
            type="button"
            class="inline-flex h-8 items-center rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            @click="router.push({ name: 'creator-group-codes', params: { groupId } })"
          >
            {{ t('create.manageCodes') }}
          </button>
          <button
            type="button"
            class="inline-flex h-8 items-center rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            @click="router.push({ name: 'creator-group-preview', params: { groupId } })"
          >
            {{ t('create.previewGroup') }}
          </button>
          <button
            type="button"
            class="inline-flex h-8 items-center rounded-lg bg-indigo-600 px-2.5 text-xs font-semibold text-white transition hover:bg-indigo-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            @click="openAddSheet"
          >
            {{ t('create.addTask') }}
          </button>
        </div>
      </div>
    </section>

    <p
      v-if="feedbackError && !sheetOpen"
      class="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700"
      role="alert"
    >
      {{ feedbackError }}
    </p>

    <!-- Task list -->
    <section
      v-if="tasks.length === 0"
      class="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center shadow-sm"
    >
      <p class="text-xs leading-relaxed text-slate-500">{{ t('create.emptyTasks') }}</p>
      <button
        type="button"
        class="mt-4 inline-flex h-9 items-center justify-center rounded-xl bg-indigo-600 px-4 text-xs font-semibold text-white transition hover:bg-indigo-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
        @click="openAddSheet"
      >
        {{ t('create.addTask') }}
      </button>
    </section>

    <ul v-else class="space-y-2.5">
      <li
        v-for="(task, index) in tasks"
        :key="task.id"
        class="rounded-2xl border border-slate-200/80 bg-white p-3.5 shadow-sm"
      >
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0">
            <p class="truncate text-sm font-semibold text-slate-900">
              {{ index + 1 }}. {{ task.title }}
            </p>
            <p v-if="task.estimated_duration_sec" class="mt-0.5 text-xs text-slate-500 tabular-nums">
              {{ t('create.previewDuration', { seconds: task.estimated_duration_sec }) }}
            </p>
          </div>

          <div class="flex shrink-0 items-center gap-1">
            <button
              type="button"
              :disabled="index === 0"
              class="inline-flex h-7 items-center rounded-lg border border-slate-200 px-2 text-xs text-slate-600 transition hover:bg-slate-50 disabled:opacity-40"
              :aria-label="t('create.moveUp')"
              @click="moveTask(index, -1)"
            >
              {{ t('create.moveUp') }}
            </button>
            <button
              type="button"
              :disabled="index === tasks.length - 1"
              class="inline-flex h-7 items-center rounded-lg border border-slate-200 px-2 text-xs text-slate-600 transition hover:bg-slate-50 disabled:opacity-40"
              :aria-label="t('create.moveDown')"
              @click="moveTask(index, 1)"
            >
              {{ t('create.moveDown') }}
            </button>
          </div>
        </div>

        <div class="mt-3 flex items-center justify-end gap-2 border-t border-slate-100 pt-2.5">
          <button
            type="button"
            class="inline-flex h-7 items-center rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            @click="openEditSheet(task)"
          >
            {{ t('create.editTask') }}
          </button>
          <button
            type="button"
            class="inline-flex h-7 items-center rounded-lg border border-rose-200 bg-white px-2.5 text-xs font-medium text-rose-600 hover:bg-rose-50"
            @click="deleteTarget = task"
          >
            {{ t('create.deleteTask') }}
          </button>
        </div>
      </li>
    </ul>

    <!-- Add / Edit task sheet -->
    <AppSheet
      :open="sheetOpen"
      :title="editingTask ? t('create.editTask') : t('create.addTask')"
      @close="handleSheetClose"
    >
      <form class="space-y-4" @submit.prevent="handleSaveTask">
        <div class="space-y-1.5">
          <label class="block text-xs font-semibold text-slate-700">
            {{ t('create.taskTitleLabel') }}
          </label>
          <input
            v-model="formTitle"
            type="text"
            required
            :placeholder="t('create.taskTitlePlaceholder')"
            class="h-10 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-100"
          />
        </div>

        <div v-if="!editingTask" class="space-y-1.5">
          <span class="block text-xs font-semibold text-slate-700">
            {{ t('create.taskCapabilityLabel') }}
          </span>
          <div class="flex flex-wrap gap-2">
            <button
              v-for="option in capabilityOptions"
              :key="option.value"
              type="button"
              class="inline-flex h-8 items-center rounded-full border px-3 text-xs font-medium transition"
              :class="
                formCapability === option.value
                  ? 'border-indigo-600 bg-indigo-50 text-indigo-700'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              "
              @click="formCapability = option.value"
            >
              {{ option.label }}
            </button>
          </div>
        </div>

        <div class="space-y-1.5">
          <label class="block text-xs font-semibold text-slate-700">
            {{ t('create.taskContentLabel') }}
          </label>
          <textarea
            v-model="formContent"
            rows="3"
            :placeholder="t('create.taskContentPlaceholder')"
            class="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-100"
          />
        </div>

        <div class="space-y-1.5">
          <label class="block text-xs font-semibold text-slate-700">
            {{ t('create.taskDurationLabel') }}
          </label>
          <input
            v-model.number="formDurationSec"
            type="number"
            min="10"
            max="3600"
            class="h-10 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 tabular-nums focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-100"
          />
        </div>

        <p
          v-if="editingMissingStepId"
          class="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800"
        >
          {{ t('create.stepUnavailableHint') }}
        </p>

        <p
          v-if="feedbackError"
          class="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700"
          role="alert"
        >
          {{ feedbackError }}
        </p>

        <button
          type="submit"
          :disabled="creatorStore.loading || editingMissingStepId"
          class="inline-flex h-10 w-full items-center justify-center rounded-xl bg-indigo-600 text-sm font-semibold text-white transition hover:bg-indigo-700 disabled:opacity-50"
        >
          {{ t('create.saveTask') }}
        </button>
      </form>
    </AppSheet>

    <!-- Delete confirmation dialog -->
    <AppDialog
      :open="deleteTarget !== null"
      :title="t('create.deleteTaskTitle')"
      @close="deleteTarget = null"
    >
      <p class="text-sm text-slate-600">{{ t('create.deleteTaskDesc') }}</p>
      <template #footer>
        <button
          type="button"
          class="inline-flex h-9 items-center rounded-xl border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          @click="deleteTarget = null"
        >
          {{ t('me.cancelAction') }}
        </button>
        <button
          type="button"
          class="inline-flex h-9 items-center rounded-xl bg-rose-600 px-3.5 text-xs font-semibold text-white hover:bg-rose-700"
          @click="confirmDelete"
        >
          {{ t('create.deleteTaskConfirm') }}
        </button>
      </template>
    </AppDialog>

    <!-- Large content change confirmation dialog -->
    <AppDialog
      :open="largeDiffOpen"
      :title="t('create.largeDiffTitle')"
      @close="cancelLargeDiff"
    >
      <p class="text-sm leading-relaxed text-slate-600">{{ t('create.largeDiffDesc') }}</p>
      <template #footer>
        <button
          type="button"
          class="inline-flex h-9 items-center rounded-xl border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          @click="cancelLargeDiff"
        >
          {{ t('me.cancelAction') }}
        </button>
        <button
          type="button"
          :disabled="creatorStore.loading"
          class="inline-flex h-9 items-center rounded-xl bg-indigo-600 px-3.5 text-xs font-semibold text-white transition hover:bg-indigo-700 disabled:opacity-50"
          @click="confirmLargeDiffSave"
        >
          {{ t('create.largeDiffConfirm') }}
        </button>
      </template>
    </AppDialog>
  </div>
</template>
