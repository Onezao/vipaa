<!-- /** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */ -->
<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import {
  ACCEPTED_IMAGE_ACCEPT,
  ACCEPTED_IMAGE_TYPES,
  compressImageToBlob,
} from '@/utils/mediaPreprocessor';
import type { StepRunnerLockEvent } from '@/composables/stepRunnerRegistry';

export interface VisionGradingSubmitPayload {
  photos: Blob[];
  count: number;
}

interface PhotoItem {
  id: string;
  blob: Blob;
  previewUrl: string;
}

interface VisionGradingRunnerProps {
  promptText?: string;
  maxPhotos?: number;
  unreadableIndices?: number[];
  disabled?: boolean;
  submitting?: boolean;
  remainingPhotos?: number | null;
}

const props = withDefaults(defineProps<VisionGradingRunnerProps>(), {
  promptText: '',
  maxPhotos: 3,
  unreadableIndices: () => [],
  disabled: false,
  submitting: false,
  remainingPhotos: null,
});

const emit = defineEmits<{
  'lock-change': [event: StepRunnerLockEvent];
  submit: [payload: VisionGradingSubmitPayload];
  'save-draft': [payload: VisionGradingSubmitPayload];
}>();

const { t } = useI18n();

const fileInputRef = ref<HTMLInputElement | null>(null);
const photos = ref<PhotoItem[]>([]);
const isProcessing = ref(false);
const errorMessage = ref('');
let photoSeq = 0;

// Backend unreadableIndices are 1-based photo positions; templates iterate 0-based.
const blurrySet = computed(() => new Set(props.unreadableIndices.map((value) => value - 1)));

const canAddMore = computed(
  () =>
    photos.value.length < props.maxPhotos &&
    !props.disabled &&
    !props.submitting &&
    !isProcessing.value
);

const canSubmit = computed(
  () =>
    photos.value.length >= 1 &&
    !props.disabled &&
    !props.submitting &&
    !isProcessing.value
);

function syncLockAndDraft(): void {
  const blobs = photos.value.map((item) => item.blob);
  emit('lock-change', { level: 'L1', active: blobs.length > 0 });
  emit('save-draft', { photos: blobs, count: blobs.length });
}

function triggerFilePicker(): void {
  if (!canAddMore.value) {
    return;
  }
  fileInputRef.value?.click();
}

function isAcceptedImageType(mimeType: string): boolean {
  return (ACCEPTED_IMAGE_TYPES as readonly string[]).includes(mimeType);
}

async function handleFileChange(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const selectedFiles = input.files ? Array.from(input.files) : [];
  input.value = '';

  if (selectedFiles.length === 0) {
    return;
  }

  errorMessage.value = '';
  const slotsLeft = props.maxPhotos - photos.value.length;
  if (slotsLeft <= 0) {
    errorMessage.value = t('study.visionMaxReached', { max: props.maxPhotos });
    return;
  }

  const filesToProcess = selectedFiles.slice(0, slotsLeft);
  if (selectedFiles.length > slotsLeft) {
    errorMessage.value = t('study.visionMaxReached', { max: props.maxPhotos });
  }

  isProcessing.value = true;
  try {
    for (const file of filesToProcess) {
      if (!isAcceptedImageType(file.type)) {
        errorMessage.value = t('study.visionUnsupportedFormat');
        continue;
      }
      try {
        const compressed = await compressImageToBlob(file);
        photoSeq += 1;
        photos.value.push({
          id: `photo_${Date.now().toString(36)}_${photoSeq}`,
          blob: compressed,
          previewUrl: URL.createObjectURL(compressed),
        });
      } catch (error) {
        const code = error instanceof Error ? error.message : '';
        errorMessage.value =
          code === 'IMAGE_TOO_LARGE'
            ? t('study.visionTooLarge')
            : t('study.visionDecodeFailed');
      }
    }
    syncLockAndDraft();
  } finally {
    isProcessing.value = false;
  }
}

function removePhoto(index: number): void {
  const item = photos.value[index];
  if (!item) {
    return;
  }
  URL.revokeObjectURL(item.previewUrl);
  photos.value.splice(index, 1);
  errorMessage.value = '';
  syncLockAndDraft();
}

function movePhoto(index: number, delta: -1 | 1): void {
  const targetIndex = index + delta;
  if (targetIndex < 0 || targetIndex >= photos.value.length) {
    return;
  }
  const updated = [...photos.value];
  const [moved] = updated.splice(index, 1);
  updated.splice(targetIndex, 0, moved);
  photos.value = updated;
  syncLockAndDraft();
}

function handleSubmit(): void {
  if (!canSubmit.value) {
    return;
  }
  const blobs = photos.value.map((item) => item.blob);
  emit('submit', { photos: blobs, count: blobs.length });
}

watch(
  () => props.unreadableIndices,
  (indices) => {
    if (indices.length > 0) {
      errorMessage.value = t('study.visionBlurryHint');
    }
  }
);

onBeforeUnmount(() => {
  for (const item of photos.value) {
    URL.revokeObjectURL(item.previewUrl);
  }
  emit('lock-change', { level: 'L1', active: false });
});
</script>

<template>
  <div class="space-y-3.5">
    <!-- Hidden file input restricted to JPEG / PNG / WebP -->
    <input
      ref="fileInputRef"
      type="file"
      class="sr-only"
      :accept="ACCEPTED_IMAGE_ACCEPT"
      multiple
      :disabled="!canAddMore"
      @change="handleFileChange"
    />

    <!-- Optional prompt hint -->
    <section
      v-if="props.promptText"
      class="rounded-2xl border border-slate-200/80 bg-white p-3.5 shadow-sm"
    >
      <p class="text-xs font-semibold text-slate-700">{{ t('study.visionPromptLabel') }}</p>
      <p class="mt-1 whitespace-pre-line text-sm leading-relaxed text-slate-800">
        {{ props.promptText }}
      </p>
    </section>

    <!-- Upload card & photo quota hint -->
    <section class="space-y-3 rounded-2xl border border-slate-200/80 bg-white p-3.5 shadow-sm">
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <span class="text-xs font-semibold text-slate-800">{{ t('study.visionPhotosTitle') }}</span>
          <span
            class="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600 tabular-nums"
          >
            {{ photos.length }} / {{ props.maxPhotos }}
          </span>
        </div>
        <span
          v-if="props.remainingPhotos !== null"
          class="text-[11px] text-slate-500 tabular-nums"
        >
          {{ t('study.visionQuotaLeft', { count: props.remainingPhotos }) }}
        </span>
      </div>

      <!-- Inline error / blurry warning banner -->
      <div
        v-if="errorMessage"
        class="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900"
        role="alert"
      >
        {{ errorMessage }}
      </div>

      <!-- Empty upload trigger -->
      <button
        v-if="photos.length === 0"
        type="button"
        class="flex w-full flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-slate-200 bg-slate-50 px-4 py-8 text-center transition hover:border-indigo-300 hover:bg-indigo-50/40 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
        :disabled="!canAddMore"
        @click="triggerFilePicker"
      >
        <span
          class="inline-flex h-11 w-11 items-center justify-center rounded-full bg-indigo-50 text-indigo-600"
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
            <path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z" />
            <circle cx="12" cy="13" r="3" />
          </svg>
        </span>
        <span class="text-sm font-semibold text-slate-800">
          {{ isProcessing ? t('study.visionCompressing') : t('study.visionAddPhoto') }}
        </span>
        <span class="text-xs text-slate-500">{{ t('study.visionFormatHint', { max: props.maxPhotos }) }}</span>
      </button>

      <!-- Thumbnail preview grid -->
      <div v-else class="grid grid-cols-3 gap-2.5">
        <article
          v-for="(item, index) in photos"
          :key="item.id"
          class="relative flex flex-col overflow-hidden rounded-xl border bg-slate-50"
          :class="
            blurrySet.has(index)
              ? 'border-amber-400 ring-2 ring-amber-200'
              : 'border-slate-200'
          "
        >
          <div class="relative aspect-square w-full overflow-hidden bg-slate-100">
            <img
              :src="item.previewUrl"
              :alt="t('study.visionPhotoAlt', { index: index + 1 })"
              class="h-full w-full object-cover"
            />
            <span
              class="absolute left-1.5 top-1.5 inline-flex h-5 min-w-[20px] items-center justify-center rounded-md bg-slate-900/70 px-1 text-[11px] font-semibold text-white tabular-nums"
            >
              {{ index + 1 }}
            </span>
            <span
              v-if="blurrySet.has(index)"
              class="absolute inset-x-1 bottom-1 rounded-md bg-amber-500/95 px-1.5 py-0.5 text-center text-[10px] font-semibold text-white shadow-sm"
            >
              {{ t('study.visionBlurryBadge') }}
            </span>
          </div>

          <div class="flex items-center justify-between gap-1 border-t border-slate-200/80 bg-white px-1 py-1">
            <div class="flex items-center gap-0.5">
              <button
                type="button"
                class="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-600 transition hover:bg-slate-100 disabled:opacity-35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                :aria-label="t('study.visionMoveLeft')"
                :disabled="index === 0 || props.submitting"
                @click="movePhoto(index, -1)"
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
                  <path d="m15 18-6-6 6-6" />
                </svg>
              </button>
              <button
                type="button"
                class="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-600 transition hover:bg-slate-100 disabled:opacity-35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                :aria-label="t('study.visionMoveRight')"
                :disabled="index === photos.length - 1 || props.submitting"
                @click="movePhoto(index, 1)"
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
                  <path d="m9 18 6-6-6-6" />
                </svg>
              </button>
            </div>

            <button
              type="button"
              class="inline-flex h-7 w-7 items-center justify-center rounded-md text-rose-600 transition hover:bg-rose-50 disabled:opacity-35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
              :aria-label="t('study.visionRemovePhoto')"
              :disabled="props.submitting"
              @click="removePhoto(index)"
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
                <path d="M3 6h18" />
                <path d="M8 6V4h8v2" />
                <path d="M19 6l-1 14H6L5 6" />
              </svg>
            </button>
          </div>
        </article>

        <!-- Add more tile -->
        <button
          v-if="photos.length < props.maxPhotos"
          type="button"
          class="flex aspect-square flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-slate-200 bg-slate-50 text-slate-600 transition hover:border-indigo-300 hover:bg-indigo-50/40 hover:text-indigo-700 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
          :disabled="!canAddMore"
          @click="triggerFilePicker"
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
            <path d="M12 5v14" />
            <path d="M5 12h14" />
          </svg>
          <span class="text-[11px] font-medium">{{ t('study.visionAddMore') }}</span>
        </button>
      </div>
    </section>

    <!-- Primary submit CTA -->
    <button
      type="button"
      class="inline-flex h-10 w-full items-center justify-center rounded-xl bg-indigo-600 px-4 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
      :disabled="!canSubmit"
      @click="handleSubmit"
    >
      {{ props.submitting ? t('study.submitting') : t('study.submitForGrading') }}
    </button>
  </div>
</template>
