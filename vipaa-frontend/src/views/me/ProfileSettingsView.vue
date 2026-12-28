<!-- /** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */ -->
<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useStudySettingsStore } from '@/stores/studySettings.store';

const { t, locale } = useI18n();
const studySettingsStore = useStudySettingsStore();

const nickname = ref('');
const selectedLocale = ref<'zh-CN' | 'en-US'>(locale.value === 'en-US' ? 'en-US' : 'zh-CN');
const savedNotice = ref(false);
const errorMessage = ref('');

onMounted(async () => {
  errorMessage.value = '';
  try {
    const profile = await studySettingsStore.fetchProfile();
    nickname.value = profile.nickname ?? '';
    if (profile.locale === 'zh-CN' || profile.locale === 'en-US') {
      selectedLocale.value = profile.locale;
      locale.value = profile.locale;
    }
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : t('errors.UNKNOWN');
  }
});

async function handleSave(): Promise<void> {
  savedNotice.value = false;
  errorMessage.value = '';
  const trimmedNickname = nickname.value.trim();
  try {
    const updated = await studySettingsStore.updateProfile({
      ...(trimmedNickname ? { nickname: trimmedNickname } : {}),
      locale: selectedLocale.value,
    });
    nickname.value = updated.nickname ?? '';
    locale.value = selectedLocale.value;
    savedNotice.value = true;
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : t('errors.UNKNOWN');
  }
}
</script>

<template>
  <div class="space-y-4">
    <section class="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm">
      <form class="space-y-4" @submit.prevent="handleSave">
        <div class="space-y-1.5">
          <label for="profile-nickname" class="block text-xs font-semibold text-slate-700">
            {{ t('me.nicknameLabel') }}
          </label>
          <input
            id="profile-nickname"
            v-model="nickname"
            type="text"
            maxlength="30"
            :placeholder="t('me.nicknamePlaceholder')"
            class="h-10 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 placeholder:text-slate-500 transition-colors focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-100"
          />
        </div>

        <div class="space-y-1.5">
          <span class="block text-xs font-semibold text-slate-700">{{ t('me.language') }}</span>
          <div class="flex gap-2">
            <button
              type="button"
              class="inline-flex h-9 flex-1 items-center justify-center rounded-xl border text-xs font-semibold transition"
              :class="
                selectedLocale === 'zh-CN'
                  ? 'border-indigo-600 bg-indigo-50 text-indigo-700'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              "
              @click="selectedLocale = 'zh-CN'"
            >
              简体中文
            </button>
            <button
              type="button"
              class="inline-flex h-9 flex-1 items-center justify-center rounded-xl border text-xs font-semibold transition"
              :class="
                selectedLocale === 'en-US'
                  ? 'border-indigo-600 bg-indigo-50 text-indigo-700'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              "
              @click="selectedLocale = 'en-US'"
            >
              English
            </button>
          </div>
        </div>

        <button
          type="submit"
          :disabled="studySettingsStore.saving || studySettingsStore.loading"
          class="inline-flex h-10 w-full items-center justify-center rounded-xl bg-indigo-600 text-sm font-semibold text-white transition hover:bg-indigo-700 disabled:opacity-50"
        >
          {{ studySettingsStore.saving ? t('me.saving') : t('me.saveAction') }}
        </button>

        <p
          v-if="errorMessage"
          role="alert"
          class="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-center text-xs font-medium text-rose-700"
        >
          {{ errorMessage }}
        </p>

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
