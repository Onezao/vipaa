<!-- /** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */ -->
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import AppSheet from '@/components/ui/AppSheet.vue';
import AppFilterPills, { type FilterPillOption } from '@/components/ui/AppFilterPills.vue';
import { useLibraryStore, type LibraryShelfItem } from '@/stores/library.store';

const router = useRouter();
const { t } = useI18n();
const libraryStore = useLibraryStore();

const activeSubject = ref('all');
const redeemOpen = ref(false);
const subscriptionCode = ref('');
const errorMessage = ref('');
const successMessage = ref('');

const subjectOptions = computed<FilterPillOption[]>(() => [
  { value: 'all', label: t('library.filterAll') },
  { value: 'chinese', label: t('library.filterChinese') },
  { value: 'english', label: t('library.filterEnglish') },
  { value: 'other', label: t('library.filterOther') },
]);

function matchesSubject(item: LibraryShelfItem): boolean {
  if (activeSubject.value === 'all') {
    return true;
  }
  const normalized = (item.subject ?? '').toLowerCase();
  if (activeSubject.value === 'chinese') {
    return normalized.includes('chinese') || normalized.includes('语文');
  }
  if (activeSubject.value === 'english') {
    return normalized.includes('english') || normalized.includes('英语');
  }
  return (
    !normalized.includes('chinese') &&
    !normalized.includes('语文') &&
    !normalized.includes('english') &&
    !normalized.includes('英语')
  );
}

const filteredSubscriptions = computed(() =>
  libraryStore.subscriptions.filter(matchesSubject)
);

async function loadLibrary(): Promise<void> {
  try {
    await Promise.all([
      libraryStore.fetchSubscriptions(),
      libraryStore.fetchStarterGroups(),
    ]);
  } catch {
    // Store captures error; keep UI responsive.
  }
}

async function handleRedeemSubmit(): Promise<void> {
  const code = subscriptionCode.value.trim();
  if (!code) {
    return;
  }
  errorMessage.value = '';
  successMessage.value = '';
  try {
    await libraryStore.redeemCode(code);
    subscriptionCode.value = '';
    redeemOpen.value = false;
    successMessage.value = t('library.redeemSuccess');
    await libraryStore.fetchSubscriptions();
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : t('errors.UNKNOWN');
  }
}

async function handleJoinStarter(groupId: string): Promise<void> {
  errorMessage.value = '';
  successMessage.value = '';
  try {
    await libraryStore.joinStarterGroup(groupId);
    successMessage.value = t('library.redeemSuccess');
    await libraryStore.fetchSubscriptions();
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : t('errors.UNKNOWN');
  }
}

async function handleRestore(groupId: string): Promise<void> {
  errorMessage.value = '';
  try {
    await libraryStore.restore(groupId);
    await libraryStore.fetchSubscriptions();
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : t('errors.UNKNOWN');
  }
}

function openGroupDetail(groupId: string): void {
  void router.push({ name: 'library-detail', params: { groupId } });
}

onMounted(() => {
  void loadLibrary();
});
</script>

<template>
  <div class="space-y-4">
    <!-- Top filter & compact redeem action -->
    <div class="flex flex-wrap items-center justify-between gap-2">
      <AppFilterPills v-model="activeSubject" :options="subjectOptions" />
      <button
        type="button"
        class="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 active:scale-[0.98]"
        @click="redeemOpen = true"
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
        <span>{{ t('library.enterCode') }}</span>
      </button>
    </div>

    <p
      v-if="successMessage"
      class="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-medium text-emerald-700"
    >
      {{ successMessage }}
    </p>
    <p
      v-if="errorMessage"
      class="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs text-rose-700"
      role="alert"
    >
      {{ errorMessage }}
    </p>

    <!-- Active subscriptions -->
    <section
      v-if="filteredSubscriptions.length === 0"
      class="rounded-2xl border border-dashed border-slate-300 bg-white p-5 text-center shadow-sm"
    >
      <p class="text-xs leading-relaxed text-slate-600">{{ t('library.emptyHint') }}</p>
      <button
        type="button"
        class="mt-4 inline-flex h-9 items-center justify-center rounded-xl bg-indigo-600 px-4 text-xs font-semibold text-white transition hover:bg-indigo-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 active:scale-[0.98]"
        @click="redeemOpen = true"
      >
        {{ t('library.enterCode') }}
      </button>
    </section>

    <ul v-else class="space-y-2.5">
      <li v-for="item in filteredSubscriptions" :key="item.taskGroupId">
        <button
          type="button"
          class="flex w-full items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-white p-4 text-left shadow-sm transition hover:border-indigo-200 hover:bg-slate-50/60"
          @click="openGroupDetail(item.taskGroupId)"
        >
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-1.5">
              <span class="truncate text-sm font-semibold text-slate-900">{{ item.title }}</span>
              <span
                v-if="item.isPinned"
                class="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-medium text-amber-700"
              >
                {{ t('library.pinned') }}
              </span>
              <span
                v-if="item.hasUnreadNew"
                class="rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-medium text-indigo-700"
              >
                {{ t('library.newTasksBadge') }}
              </span>
            </div>
            <p class="mt-1 text-xs text-slate-500 tabular-nums">
              {{
                t('library.progressLabel', {
                  mastered: item.masteredCount,
                  total: item.activeTaskCount,
                })
              }}
            </p>
          </div>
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
      </li>
    </ul>

    <!-- Starter packs -->
    <section v-if="libraryStore.starterGroups.length > 0" class="space-y-2">
      <h2 class="px-1 text-xs font-semibold text-slate-500">{{ t('library.starterSection') }}</h2>
      <ul class="space-y-2">
        <li
          v-for="starter in libraryStore.starterGroups"
          :key="starter.id"
          class="flex items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-white p-3.5 shadow-sm"
        >
          <div class="min-w-0">
            <p class="truncate text-sm font-semibold text-slate-900">{{ starter.title }}</p>
            <p class="mt-0.5 text-xs text-slate-500 tabular-nums">
              {{ t('create.taskCount', { count: starter.active_task_count }) }}
            </p>
          </div>
          <button
            type="button"
            class="inline-flex h-8 shrink-0 items-center rounded-lg border border-indigo-200 bg-indigo-50 px-3 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
            @click="handleJoinStarter(starter.id)"
          >
            {{ t('library.joinStarter') }}
          </button>
        </li>
      </ul>
    </section>

    <!-- Collapsed removed section -->
    <details class="rounded-2xl border border-slate-200/80 bg-white shadow-sm">
      <summary
        class="flex cursor-pointer list-none items-center justify-between px-4 py-3 text-xs font-semibold text-slate-600 hover:text-slate-900"
      >
        <span>{{ t('library.removedSection') }} ({{ libraryStore.unsubscribedSubscriptions.length }})</span>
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
          <path d="m6 9 6 6 6-6" />
        </svg>
      </summary>
      <div
        v-if="libraryStore.unsubscribedSubscriptions.length === 0"
        class="border-t border-slate-100 px-4 py-4 text-center text-xs text-slate-500"
      >
        {{ t('library.emptyHint') }}
      </div>
      <ul v-else class="divide-y divide-slate-100 border-t border-slate-100">
        <li
          v-for="removed in libraryStore.unsubscribedSubscriptions"
          :key="removed.taskGroupId"
          class="flex items-center justify-between gap-3 px-4 py-3"
        >
          <button
            type="button"
            class="min-w-0 flex-1 text-left"
            @click="openGroupDetail(removed.taskGroupId)"
          >
            <p class="truncate text-sm font-medium text-slate-700">{{ removed.title }}</p>
          </button>
          <button
            type="button"
            class="inline-flex h-7 shrink-0 items-center rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
            @click="handleRestore(removed.taskGroupId)"
          >
            {{ t('library.restoreStudy') }}
          </button>
        </li>
      </ul>
    </details>

    <!-- Subscription code sheet -->
    <AppSheet :open="redeemOpen" :title="t('library.enterCode')" @close="redeemOpen = false">
      <form class="space-y-3" @submit.prevent="handleRedeemSubmit">
        <input
          v-model="subscriptionCode"
          type="text"
          :placeholder="t('library.redeemPlaceholder')"
          class="h-10 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-100"
        />
        <button
          type="submit"
          :disabled="libraryStore.loading"
          class="inline-flex h-10 w-full items-center justify-center rounded-xl bg-indigo-600 text-sm font-semibold text-white transition hover:bg-indigo-700 disabled:opacity-50"
        >
          {{ t('library.redeemSubmit') }}
        </button>
      </form>
    </AppSheet>
  </div>
</template>
