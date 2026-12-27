<!-- /** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */ -->
<script setup lang="ts">
import { useI18n } from 'vue-i18n';

export type AppTabKey = 'home' | 'library' | 'create' | 'me';

interface AppTabBarProps {
  activeTab: AppTabKey;
}

const props = defineProps<AppTabBarProps>();

const emit = defineEmits<{
  select: [tab: AppTabKey];
}>();

const { t } = useI18n();

const tabs: ReadonlyArray<{ key: AppTabKey; labelKey: string }> = [
  { key: 'home', labelKey: 'tabs.home' },
  { key: 'library', labelKey: 'tabs.library' },
  { key: 'create', labelKey: 'tabs.create' },
  { key: 'me', labelKey: 'tabs.me' },
];
</script>

<template>
  <nav
    class="fixed inset-x-0 bottom-0 z-20 border-t border-slate-200 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur"
    aria-label="Primary"
  >
    <div class="mx-auto flex h-16 max-w-2xl items-center justify-around px-2">
      <button
        v-for="tab in tabs"
        :key="tab.key"
        type="button"
        class="flex min-h-[44px] flex-1 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1 text-xs transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 active:scale-[0.98]"
        :class="
          props.activeTab === tab.key
            ? 'font-semibold text-indigo-600'
            : 'font-medium text-slate-600 hover:text-slate-900'
        "
        :aria-current="props.activeTab === tab.key ? 'page' : undefined"
        @click="emit('select', tab.key)"
      >
        <svg
          v-if="tab.key === 'home'"
          class="h-5 w-5"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M3 10.5 12 3l9 7.5" />
          <path d="M5 9.5V20a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9.5" />
        </svg>
        <svg
          v-else-if="tab.key === 'library'"
          class="h-5 w-5"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20" />
        </svg>
        <svg
          v-else-if="tab.key === 'create'"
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
        <svg
          v-else
          class="h-5 w-5"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <circle cx="12" cy="8" r="4" />
          <path d="M5 20a7 7 0 0 1 14 0" />
        </svg>
        <span>{{ t(tab.labelKey) }}</span>
      </button>
    </div>
  </nav>
</template>
