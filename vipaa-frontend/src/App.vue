<!-- /** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */ -->
<script setup lang="ts">
import { computed, ref } from 'vue';
import { RouterView, useRoute, useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import AppHeader from '@/components/ui/AppHeader.vue';
import AppSheet from '@/components/ui/AppSheet.vue';
import AppTabBar, { type AppTabKey } from '@/components/ui/AppTabBar.vue';
import { resolveBackFallback } from '@/router/guard';

const route = useRoute();
const router = useRouter();
const { t } = useI18n();

const helpOpen = ref(false);

const headerTitle = computed(() =>
  route.meta.titleKey ? t(route.meta.titleKey) : t('app.title')
);
const showBack = computed(() => route.meta.showBack === true);
const showTabBar = computed(() => route.meta.showTabBar === true);
const activeTab = computed<AppTabKey>(() => route.meta.tab ?? 'home');
const containerClass = computed(() => [
  'mx-auto w-full px-4 py-4',
  route.meta.wideContainer ? 'max-w-[720px] lg:max-w-5xl' : 'max-w-[720px]',
  showTabBar.value ? 'pb-24' : 'pb-[calc(1.5rem+env(safe-area-inset-bottom))]',
]);

const NESTED_SECTION_PREFIXES = ['/me/', '/create/', '/library/'] as const;

function handleBack(): void {
  if (NESTED_SECTION_PREFIXES.some((prefix) => route.path.startsWith(prefix))) {
    router.push(resolveBackFallback(route.path));
    return;
  }
  if (typeof window !== 'undefined' && typeof window.history.state?.back === 'string') {
    router.back();
    return;
  }
  router.push(resolveBackFallback(route.path));
}

function handleSelectTab(tab: AppTabKey): void {
  const targetPath = `/${tab}`;
  if (route.path !== targetPath) {
    router.push(targetPath);
  }
}
</script>

<template>
  <div class="min-h-screen bg-slate-50 text-slate-900">
    <AppHeader
      :title="headerTitle"
      :show-back="showBack"
      @back="handleBack"
      @help="helpOpen = true"
    />

    <main :class="containerClass">
      <RouterView />
    </main>

    <AppTabBar v-if="showTabBar" :active-tab="activeTab" @select="handleSelectTab" />

    <AppSheet :open="helpOpen" :title="t('app.help')" @close="helpOpen = false">
      <div class="space-y-3">
        <p class="text-sm font-medium text-slate-900">{{ t('app.title') }}</p>
        <p class="text-sm leading-relaxed text-slate-600">{{ t('app.subtitle') }}</p>
        <div class="rounded-xl border border-indigo-200/80 bg-indigo-50/70 px-3 py-2.5 text-xs text-indigo-900">
          {{ t('app.beijingTimeHint') }}
        </div>
      </div>
    </AppSheet>
  </div>
</template>
