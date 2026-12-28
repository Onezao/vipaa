<!-- /** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */ -->
<script setup lang="ts">
import { ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useStudySettingsStore } from '@/stores/studySettings.store';

const { t } = useI18n();
const studySettingsStore = useStudySettingsStore();

const dailyNewLimit = ref(studySettingsStore.dailyNewLimit);
const dailyReviewLimit = ref(studySettingsStore.dailyReviewLimit);
const fuzzyPinyinEnabled = ref(studySettingsStore.fuzzyPinyinEnabled);
const savedNotice = ref(false);
const errorMessage = ref('');

async function handleSave(): Promise<void> {
  savedNotice.value = false;
  errorMessage.value = '';
  try {
    await studySettingsStore.saveSettings({
      daily_new_limit: dailyNewLimit.value,
      daily_review_limit: dailyReviewLimit.value,
      fuzzy_pinyin_enabled: fuzzyPinyinEnabled.value,
    });
    savedNotice.value = true;
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : t('errors.UNKNOWN');
  }
}
</script>

<template>
  <div class="space-y-4">
    <section class="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm">
      <form class="space-y-5" @submit.prevent="handleSave">
        <div class="space-y-1.5">
          <label for="daily-new-limit" class="block text-xs font-semibold text-slate-700">
            {{ t('me.dailyNewLimitLabel') }}
          </label>
          <p class="text-[11px] text-slate-500">{{ t('me.dailyNewLimitHint') }}</p>
          <input
            id="daily-new-limit"
            v-model.number="dailyNewLimit"
            type="number"
            min="1"
            max="200"
            class="h-10 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 tabular-nums focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-100"
          />
        </div>

        <div class="space-y-1.5">
          <label for="daily-review-limit" class="block text-xs font-semibold text-slate-700">
            {{ t('me.dailyReviewLimitLabel') }}
          </label>
          <p class="text-[11px] text-slate-500">{{ t('me.dailyReviewLimitHint') }}</p>
          <input
            id="daily-review-limit"
            v-model.number="dailyReviewLimit"
            type="number"
            min="1"
            max="500"
            class="h-10 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 tabular-nums focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-100"
          />
        </div>

        <div class="flex items-start justify-between gap-3 rounded-xl border border-slate-100 bg-slate-50 p-3">
          <div class="min-w-0">
            <p id="fuzzy-pinyin-label" class="text-xs font-semibold text-slate-800">{{ t('me.fuzzyPinyinLabel') }}</p>
            <p class="mt-0.5 text-[11px] text-slate-500">{{ t('me.fuzzyPinyinHint') }}</p>
          </div>
          <button
            type="button"
            role="switch"
            :aria-checked="fuzzyPinyinEnabled"
            aria-labelledby="fuzzy-pinyin-label"
            class="relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            :class="fuzzyPinyinEnabled ? 'bg-indigo-600' : 'bg-slate-300'"
            @click="fuzzyPinyinEnabled = !fuzzyPinyinEnabled"
          >
            <span
              class="inline-block h-4 w-4 rounded-full bg-white shadow transition"
              :class="fuzzyPinyinEnabled ? 'translate-x-6' : 'translate-x-1'"
            />
          </button>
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
          :disabled="studySettingsStore.saving"
          class="inline-flex h-10 w-full items-center justify-center rounded-xl bg-indigo-600 text-sm font-semibold text-white transition hover:bg-indigo-700 disabled:opacity-50"
        >
          {{ studySettingsStore.saving ? t('me.saving') : t('me.saveAction') }}
        </button>

        <p v-if="savedNotice" class="text-center text-xs font-medium text-emerald-700">
          {{ t('me.saveSuccess') }}
        </p>
      </form>
    </section>

    <p class="px-1 text-center text-[11px] text-slate-500">
      {{ t('me.settingsTimezoneNote') }}
    </p>
  </div>
</template>
