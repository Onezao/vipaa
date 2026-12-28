<!-- /** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */ -->
<script setup lang="ts">
export interface FilterPillOption {
  value: string;
  label: string;
}

interface AppFilterPillsProps {
  options: FilterPillOption[];
  modelValue: string;
  size?: 'md' | 'sm';
}

const props = withDefaults(defineProps<AppFilterPillsProps>(), {
  size: 'md',
});

const emit = defineEmits<{
  'update:modelValue': [value: string];
}>();
</script>

<template>
  <div class="flex flex-wrap items-center gap-2" role="tablist">
    <button
      v-for="option in props.options"
      :key="option.value"
      type="button"
      role="tab"
      :aria-selected="props.modelValue === option.value"
      class="rounded-full border-0 whitespace-nowrap transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 active:scale-[0.98]"
      :class="[
        props.size === 'sm' ? 'h-6 px-2.5 text-[11px]' : 'h-8 px-3 text-xs',
        props.modelValue === option.value
          ? 'bg-slate-900 font-semibold text-white'
          : 'bg-slate-100 font-medium text-slate-600 hover:bg-slate-200/80',
      ]"
      @click="emit('update:modelValue', option.value)"
    >
      {{ option.label }}
    </button>
  </div>
</template>
