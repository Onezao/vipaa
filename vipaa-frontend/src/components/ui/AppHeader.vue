<!-- /** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */ -->
<script setup lang="ts">
import { useI18n } from 'vue-i18n';

interface AppHeaderProps {
  title: string;
  showBack?: boolean;
  helpAriaLabel?: string;
}

const props = withDefaults(defineProps<AppHeaderProps>(), {
  showBack: false,
  helpAriaLabel: '',
});

const emit = defineEmits<{
  back: [];
  help: [];
}>();

const { t } = useI18n();
</script>

<template>
  <header
    class="sticky top-0 z-20 flex h-14 w-full items-center justify-between bg-gradient-to-r from-indigo-600 to-indigo-500 px-3 text-white shadow-sm"
  >
    <div class="flex min-w-0 items-center gap-1">
      <button
        v-if="props.showBack"
        type="button"
        class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-white transition hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 active:scale-[0.98]"
        :aria-label="t('app.back')"
        @click="emit('back')"
      >
        <svg
          class="h-5 w-5"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2.2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="m15 18-6-6 6-6" />
        </svg>
      </button>
      <h1 class="truncate px-1 text-base font-semibold tracking-tight text-white">
        {{ props.title }}
      </h1>
    </div>

    <button
      type="button"
      class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-white transition hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 active:scale-[0.98]"
      :aria-label="props.helpAriaLabel || t('app.help')"
      @click="emit('help')"
    >
      <svg
        class="h-5 w-5"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="9" />
        <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" />
        <path d="M12 17h.01" />
      </svg>
    </button>
  </header>
</template>
