<!-- /** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */ -->
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import AppDialog from '@/components/ui/AppDialog.vue';
import { ApiClientError } from '@/api/client';
import { resolveErrorMessage } from '@/i18n';
import { useLibraryStore } from '@/stores/library.store';
import { useStudyStore } from '@/stores/study.store';
import { normalizeSubjectCode } from '@/utils/subject';

const route = useRoute();
const router = useRouter();
const { t } = useI18n();
const libraryStore = useLibraryStore();
const studyStore = useStudyStore();

const groupId = computed(() => String(route.params.groupId ?? ''));
const unsubscribeOpen = ref(false);
const errorMessage = ref('');
const startLoading = ref(false);

const activeItem = computed(
  () => libraryStore.subscriptions.find((item) => item.taskGroupId === groupId.value) ?? null
);
const removedItem = computed(
  () =>
    libraryStore.unsubscribedSubscriptions.find((item) => item.taskGroupId === groupId.value) ??
    null
);
const item = computed(() => activeItem.value ?? removedItem.value);
const isRemoved = computed(() => activeItem.value === null && removedItem.value !== null);

const statusLabel = computed(() => {
  const status = item.value?.status;
  if (status === 'PUBLISHED') return t('library.statusPublished');
  if (status === 'TAKEDOWN') return t('library.statusTakedown');
  return t('library.statusDraft');
});

const subjectLabel = computed(() => {
  const subject = item.value?.subject;
  if (!subject) {
    return '';
  }
  return t(`subjects.${normalizeSubjectCode(subject)}`);
});

async function ensureLoaded(): Promise<void> {
  if (item.value) {
    return;
  }
  try {
    await libraryStore.fetchSubscriptions();
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : t('library.detailNotFound');
  }
}

async function handleTogglePin(): Promise<void> {
  if (!activeItem.value) {
    return;
  }
  errorMessage.value = '';
  try {
    await libraryStore.togglePin(groupId.value, !activeItem.value.isPinned);
    await libraryStore.fetchSubscriptions();
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : t('errors.UNKNOWN');
  }
}

async function confirmUnsubscribe(): Promise<void> {
  errorMessage.value = '';
  try {
    await libraryStore.unsubscribe(groupId.value);
    unsubscribeOpen.value = false;
    await libraryStore.fetchSubscriptions();
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : t('errors.UNKNOWN');
    unsubscribeOpen.value = false;
  }
}

async function handleRestore(): Promise<void> {
  errorMessage.value = '';
  try {
    await libraryStore.restore(groupId.value);
    await libraryStore.fetchSubscriptions();
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : t('errors.UNKNOWN');
  }
}

async function handleStartStudy(): Promise<void> {
  if (startLoading.value) {
    return;
  }
  startLoading.value = true;
  errorMessage.value = '';
  try {
    const queue = await studyStore.fetchTodayQueue();
    const items = [...(queue.reviewItems ?? []), ...(queue.newItems ?? [])];
    const firstInGroup = items.find((item) => item.taskGroupId === groupId.value);
    if (firstInGroup) {
      router.push({ name: 'study', params: { taskId: firstInGroup.taskId } });
    } else {
      errorMessage.value = t('library.noPendingTask');
    }
  } catch (err) {
    errorMessage.value =
      err instanceof ApiClientError ? resolveErrorMessage(err.code) : t('errors.UNKNOWN');
  } finally {
    startLoading.value = false;
  }
}

onMounted(() => {
  void ensureLoaded();
});
</script>

<template>
  <div class="space-y-4">
    <p
      v-if="errorMessage"
      class="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700"
      role="alert"
    >
      {{ errorMessage }}
    </p>

    <section
      v-if="!item"
      class="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center shadow-sm"
    >
      <p class="text-xs text-slate-500">{{ t('library.detailNotFound') }}</p>
      <button
        type="button"
        class="mt-4 inline-flex h-9 items-center justify-center rounded-xl border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50"
        @click="router.push({ name: 'library' })"
      >
        {{ t('library.backToLibrary') }}
      </button>
    </section>

    <template v-else>
      <section class="space-y-4 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm">
        <div class="flex items-start justify-between gap-3">
          <div class="min-w-0">
            <h2 class="text-lg font-semibold text-slate-900">{{ item.title }}</h2>
            <div class="mt-1.5 flex flex-wrap items-center gap-1.5">
              <span class="rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700">
                {{
                  item.category === 'SPACED_REPETITION'
                    ? t('library.categorySpaced')
                    : t('library.categoryOneTime')
                }}
              </span>
              <span class="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                {{ statusLabel }}
              </span>
              <span
                v-if="item.isPinned"
                class="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-700"
              >
                {{ t('library.pinned') }}
              </span>
            </div>
          </div>
        </div>

        <div class="grid grid-cols-2 gap-2.5">
          <div class="rounded-xl border border-slate-100 bg-slate-50 px-3 py-2.5 text-center">
            <p class="text-lg font-bold text-slate-900 tabular-nums">{{ item.activeTaskCount }}</p>
            <p class="text-[11px] text-slate-500">{{ t('library.taskCountLabel') }}</p>
          </div>
          <div class="rounded-xl border border-emerald-100 bg-emerald-50/60 px-3 py-2.5 text-center">
            <p class="text-lg font-bold text-emerald-700 tabular-nums">{{ item.masteredCount }}</p>
            <p class="text-[11px] text-slate-600">{{ t('library.masteredLabel') }}</p>
          </div>
        </div>

        <div v-if="item.subject" class="flex items-center justify-between border-t border-slate-100 pt-3 text-xs">
          <span class="text-slate-500">{{ t('library.subjectLabel') }}</span>
          <span class="font-medium text-slate-800">{{ subjectLabel }}</span>
        </div>
      </section>

      <!-- Actions -->
      <section class="space-y-2.5">
        <button
          v-if="!isRemoved"
          type="button"
          :disabled="startLoading"
          class="inline-flex h-10 w-full items-center justify-center rounded-xl bg-indigo-600 text-sm font-semibold text-white transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
          @click="handleStartStudy"
        >
          {{ t('library.startStudy') }}
        </button>

        <div v-if="!isRemoved" class="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            class="inline-flex h-9 items-center justify-center rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
            @click="handleTogglePin"
          >
            {{ item.isPinned ? t('library.unpinAction') : t('library.pinAction') }}
          </button>
          <button
            type="button"
            class="inline-flex h-9 items-center justify-center rounded-xl border border-rose-200 bg-white text-xs font-semibold text-rose-600 hover:bg-rose-50"
            @click="unsubscribeOpen = true"
          >
            {{ t('library.unsubscribeAction') }}
          </button>
        </div>

        <button
          v-else
          type="button"
          class="inline-flex h-10 w-full items-center justify-center rounded-xl bg-indigo-600 text-sm font-semibold text-white transition hover:bg-indigo-700"
          @click="handleRestore"
        >
          {{ t('library.restoreStudy') }}
        </button>
      </section>
    </template>

    <AppDialog
      :open="unsubscribeOpen"
      :title="t('library.unsubscribeTitle')"
      @close="unsubscribeOpen = false"
    >
      <p class="text-sm text-slate-600">{{ t('library.unsubscribeDesc') }}</p>
      <template #footer>
        <button
          type="button"
          class="inline-flex h-9 items-center rounded-xl border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          @click="unsubscribeOpen = false"
        >
          {{ t('me.cancelAction') }}
        </button>
        <button
          type="button"
          class="inline-flex h-9 items-center rounded-xl bg-rose-600 px-3.5 text-xs font-semibold text-white hover:bg-rose-700"
          @click="confirmUnsubscribe"
        >
          {{ t('library.unsubscribeConfirm') }}
        </button>
      </template>
    </AppDialog>
  </div>
</template>
