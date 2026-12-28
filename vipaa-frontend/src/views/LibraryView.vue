<!-- /** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */ -->
<script setup lang="ts">
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import AppSheet from '@/components/ui/AppSheet.vue';
import AppFilterPills, { type FilterPillOption } from '@/components/ui/AppFilterPills.vue';

const { t } = useI18n();

const activeSubject = ref('all');
const redeemOpen = ref(false);
const subscriptionCode = ref('');

const subjectOptions = computed<FilterPillOption[]>(() => [
  { value: 'all', label: t('library.filterAll') },
  { value: 'chinese', label: t('library.filterChinese') },
  { value: 'english', label: t('library.filterEnglish') },
  { value: 'other', label: t('library.filterOther') },
]);

function handleRedeemSubmit(): void {
  subscriptionCode.value = '';
  redeemOpen.value = false;
}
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

    <!-- Empty guide card -->
    <section class="rounded-2xl border border-dashed border-slate-300 bg-white p-5 text-center shadow-sm">
      <p class="text-xs leading-relaxed text-slate-600">{{ t('library.emptyHint') }}</p>
      <button
        type="button"
        class="mt-4 inline-flex h-9 items-center justify-center rounded-xl bg-indigo-600 px-4 text-xs font-semibold text-white transition hover:bg-indigo-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 active:scale-[0.98]"
        @click="redeemOpen = true"
      >
        {{ t('library.enterCode') }}
      </button>
    </section>

    <!-- Collapsed removed section placeholder -->
    <details class="rounded-2xl border border-slate-200/80 bg-white shadow-sm">
      <summary
        class="flex cursor-pointer list-none items-center justify-between px-4 py-3 text-xs font-semibold text-slate-600 hover:text-slate-900"
      >
        <span>{{ t('library.removedSection') }} (0)</span>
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
      <div class="border-t border-slate-100 px-4 py-4 text-center text-xs text-slate-500">
        {{ t('library.emptyHint') }}
      </div>
    </details>

    <!-- Subscription code sheet -->
    <AppSheet :open="redeemOpen" :title="t('library.enterCode')" @close="redeemOpen = false">
      <form class="space-y-3" @submit.prevent="handleRedeemSubmit">
        <input
          v-model="subscriptionCode"
          type="text"
          :placeholder="t('library.enterCode')"
          class="h-10 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-100"
        />
        <button
          type="submit"
          class="inline-flex h-10 w-full items-center justify-center rounded-xl bg-indigo-600 text-sm font-semibold text-white transition hover:bg-indigo-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 active:scale-[0.98]"
        >
          {{ t('library.enterCode') }}
        </button>
      </form>
    </AppSheet>
  </div>
</template>
