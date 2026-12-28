<!-- /** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */ -->
<script setup lang="ts">
import { onBeforeUnmount, watch } from 'vue';
import { useI18n } from 'vue-i18n';

interface AppSheetProps {
  open: boolean;
  title: string;
}

const props = defineProps<AppSheetProps>();
const { t } = useI18n();

const emit = defineEmits<{
  close: [];
}>();

function handleKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape' && props.open) {
    emit('close');
  }
}

watch(
  () => props.open,
  (isOpen) => {
    if (typeof window === 'undefined') {
      return;
    }
    if (isOpen) {
      window.addEventListener('keydown', handleKeydown);
    } else {
      window.removeEventListener('keydown', handleKeydown);
    }
  },
  { immediate: true }
);

onBeforeUnmount(() => {
  if (typeof window !== 'undefined') {
    window.removeEventListener('keydown', handleKeydown);
  }
});
</script>

<template>
  <Teleport to="body">
    <div
      v-if="props.open"
      class="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/40 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      :aria-label="props.title"
      @click.self="emit('close')"
    >
      <div
        class="w-full max-w-2xl rounded-t-2xl border border-slate-200 bg-white pb-[env(safe-area-inset-bottom)] shadow-2xl"
      >
        <div class="flex justify-center pt-2.5">
          <span class="h-1 w-10 rounded-full bg-slate-200" aria-hidden="true" />
        </div>

        <div class="flex items-center justify-between gap-3 px-4 py-3">
          <h2 class="text-base font-semibold text-slate-900">
            {{ props.title }}
          </h2>
          <button
            type="button"
            class="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-500 transition hover:bg-slate-100 hover:text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            :aria-label="t('common.close')"
            @click="emit('close')"
          >
            <svg
              class="h-4 w-4"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="M18 6 6 18" />
              <path d="m6 6 12 12" />
            </svg>
          </button>
        </div>

        <div class="max-h-[75vh] overflow-y-auto px-4 pb-5 text-sm text-slate-700">
          <slot />
        </div>
      </div>
    </div>
  </Teleport>
</template>
