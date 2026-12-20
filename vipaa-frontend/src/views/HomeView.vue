<!-- /** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */ -->
<script setup lang="ts">
import { useI18n } from 'vue-i18n';

const { t, locale } = useI18n();

function toggleLocale(): void {
  locale.value = locale.value === 'zh-CN' ? 'en-US' : 'zh-CN';
}
</script>

<template>
  <main class="mx-auto flex min-h-screen max-w-md flex-col gap-6 px-4 py-6 pb-[env(safe-area-inset-bottom)]">
    <header class="flex items-center justify-between">
      <div>
        <h1 class="text-xl font-semibold text-slate-900">{{ t('app.title') }}</h1>
        <p class="mt-1 text-sm text-slate-600">{{ t('app.subtitle') }}</p>
      </div>
      <button
        type="button"
        class="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 shadow-sm hover:bg-slate-100"
        @click="toggleLocale"
      >
        {{ t('app.switchLang') }}
      </button>
    </header>

    <section class="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <h2 class="text-base font-semibold text-slate-900">{{ t('home.todayQueue') }}</h2>
      <p class="mt-2 text-sm text-slate-500">{{ t('home.emptyHint') }}</p>
    </section>
  </main>
</template>
