<!-- /** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */ -->
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { useCreatorStore } from '@/stores/creator.store';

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
const feedbackError = ref('');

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
</script>

<template>
  <div class="space-y-4">
    <!-- Read-only sandbox banner -->
    <section class="rounded-2xl border border-amber-200 bg-amber-50/80 px-4 py-3 text-xs text-amber-800">
      {{ t('create.previewBanner') }}
    </section>

    <p
      v-if="feedbackError"
      class="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700"
      role="alert"
    >
      {{ feedbackError }}
    </p>

    <!-- Group info -->
    <section class="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="min-w-0">
          <h2 class="truncate text-base font-semibold text-slate-900">
            {{ group?.title ?? t('create.previewTitle') }}
          </h2>
          <p class="mt-0.5 text-xs text-slate-500">
            {{ t('create.taskCount', { count: tasks.length }) }}
          </p>
        </div>

        <button
          type="button"
          class="inline-flex h-8 items-center rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          @click="router.push({ name: 'creator-group-tasks', params: { groupId } })"
        >
          {{ t('create.backToTasks') }}
        </button>
      </div>
    </section>

    <!-- Task preview cards -->
    <section
      v-if="tasks.length === 0"
      class="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center shadow-sm"
    >
      <p class="text-xs text-slate-500">{{ t('create.previewEmpty') }}</p>
    </section>

    <div v-else class="space-y-3">
      <article
        v-for="(task, index) in tasks"
        :key="task.id"
        class="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm"
      >
        <div class="flex items-start justify-between gap-2">
          <div>
            <span class="text-[11px] font-semibold text-indigo-700">
              {{ t('create.previewStepLabel') }} {{ index + 1 }}
            </span>
            <h3 class="mt-0.5 text-sm font-semibold text-slate-900">{{ task.title }}</h3>
          </div>
          <span
            v-if="task.estimated_duration_sec"
            class="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600 tabular-nums"
          >
            {{ t('create.previewDuration', { seconds: task.estimated_duration_sec }) }}
          </span>
        </div>
      </article>
    </div>
  </div>
</template>
