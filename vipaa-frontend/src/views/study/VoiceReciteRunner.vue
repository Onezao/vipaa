<!-- /** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */ -->
<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import {
  DEFAULT_MIN_AUDIO_DURATION_SEC,
  checkAudioSilencePrecheck,
  computeRmsEnergy,
  selectPreferredAudioMimeType,
} from '@/utils/mediaPreprocessor';
import type { OfflineDraftRecord } from '@/pwa/offlineDraftStore';
import type { StepRunnerLockEvent } from '@/composables/stepRunnerRegistry';

export interface VoiceReciteSubmitPayload {
  audioBlob: Blob;
  durationSec: number;
  rmsEnergy: number;
  mimeType: string;
}

interface VoiceReciteRunnerProps {
  demoAudioUrl?: string | null;
  referenceText?: string;
  maskDefault?: boolean;
  disabled?: boolean;
  submitting?: boolean;
  remainingSeconds?: number | null;
  initialDraft?: OfflineDraftRecord | null;
}

const props = withDefaults(defineProps<VoiceReciteRunnerProps>(), {
  demoAudioUrl: null,
  referenceText: '',
  maskDefault: true,
  disabled: false,
  submitting: false,
  remainingSeconds: null,
  initialDraft: null,
});

const emit = defineEmits<{
  'lock-change': [event: StepRunnerLockEvent];
  'media-active': [active: boolean];
  submit: [payload: VoiceReciteSubmitPayload];
  'save-draft': [payload: VoiceReciteSubmitPayload];
}>();

const { t } = useI18n();

const isMasked = ref(props.maskDefault);
const isDemoPlaying = ref(false);
const demoSkipped = ref(false);
const demoUnavailable = ref(false);
let demoAudioElement: HTMLAudioElement | null = null;

const isRecording = ref(false);
const recordingSeconds = ref(0);
const warningReason = ref<'TOO_SHORT' | 'SILENT' | 'MIC_UNAVAILABLE' | 'MIC_DENIED' | null>(null);

const recordedBlob = ref<Blob | null>(null);
const recordedUrl = ref<string | null>(null);
const recordedDurationSec = ref(0);
const recordedRmsEnergy = ref(0);
const recordedMimeType = ref('');
const isPreviewPlaying = ref(false);
let previewAudioElement: HTMLAudioElement | null = null;

let mediaRecorder: MediaRecorder | null = null;
let mediaStream: MediaStream | null = null;
let audioContext: AudioContext | null = null;
let analyserNode: AnalyserNode | null = null;
let recordingTimer: ReturnType<typeof setInterval> | null = null;
let rmsSampleTimer: ReturnType<typeof setInterval> | null = null;
let recordedChunks: Blob[] = [];
let maxRmsObserved = 0;
let recordStartedAtMs = 0;

const formattedRecordingTime = computed(() => formatClock(recordingSeconds.value));
const formattedRecordedTime = computed(() => formatClock(recordedDurationSec.value));

const showLastChanceBanner = computed(
  () =>
    props.remainingSeconds !== null &&
    props.remainingSeconds > 0 &&
    props.remainingSeconds <= 10
);

const canSubmit = computed(
  () => Boolean(recordedBlob.value) && !isRecording.value && !props.disabled && !props.submitting
);

const warningMessage = computed(() => {
  if (warningReason.value === 'TOO_SHORT') {
    return t('study.voiceWarnTooShort', { min: DEFAULT_MIN_AUDIO_DURATION_SEC });
  }
  if (warningReason.value === 'SILENT') {
    return t('study.voiceWarnSilent');
  }
  if (warningReason.value === 'MIC_DENIED') {
    return t('study.voiceWarnMicDenied');
  }
  if (warningReason.value === 'MIC_UNAVAILABLE') {
    return t('study.voiceWarnMicUnavailable');
  }
  return '';
});

function formatClock(totalSeconds: number): string {
  const safeSeconds = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safeSeconds / 60);
  const secs = safeSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function updateMediaActive(): void {
  emit('media-active', isRecording.value || isDemoPlaying.value || isPreviewPlaying.value);
}

function updateLockState(): void {
  if (isRecording.value) {
    emit('lock-change', { level: 'L2', active: true });
    return;
  }
  if (recordedBlob.value) {
    emit('lock-change', { level: 'L1', active: true });
    return;
  }
  emit('lock-change', { level: 'L1', active: false });
}

function stopDemoAudio(): void {
  if (demoAudioElement) {
    demoAudioElement.pause();
    demoAudioElement.currentTime = 0;
  }
  isDemoPlaying.value = false;
  updateMediaActive();
}

function toggleDemoAudio(): void {
  if (!props.demoAudioUrl) {
    demoUnavailable.value = true;
    return;
  }
  if (isDemoPlaying.value) {
    stopDemoAudio();
    return;
  }
  stopPreviewAudio();
  demoUnavailable.value = false;
  demoSkipped.value = false;
  if (!demoAudioElement || demoAudioElement.src !== props.demoAudioUrl) {
    demoAudioElement = new Audio(props.demoAudioUrl);
    demoAudioElement.onended = () => {
      isDemoPlaying.value = false;
      updateMediaActive();
    };
    demoAudioElement.onerror = () => {
      isDemoPlaying.value = false;
      demoUnavailable.value = true;
      updateMediaActive();
    };
  }
  demoAudioElement
    .play()
    .then(() => {
      isDemoPlaying.value = true;
      updateMediaActive();
    })
    .catch(() => {
      isDemoPlaying.value = false;
      demoUnavailable.value = true;
      updateMediaActive();
    });
}

function handleSkipDemo(): void {
  stopDemoAudio();
  demoSkipped.value = true;
}

function stopPreviewAudio(): void {
  if (previewAudioElement) {
    previewAudioElement.pause();
    previewAudioElement.currentTime = 0;
  }
  isPreviewPlaying.value = false;
  updateMediaActive();
}

function togglePreviewAudio(): void {
  if (!recordedUrl.value) {
    return;
  }
  if (isPreviewPlaying.value) {
    stopPreviewAudio();
    return;
  }
  stopDemoAudio();
  if (!previewAudioElement || previewAudioElement.src !== recordedUrl.value) {
    previewAudioElement = new Audio(recordedUrl.value);
    previewAudioElement.onended = () => {
      isPreviewPlaying.value = false;
      updateMediaActive();
    };
  }
  previewAudioElement
    .play()
    .then(() => {
      isPreviewPlaying.value = true;
      updateMediaActive();
    })
    .catch(() => {
      isPreviewPlaying.value = false;
      updateMediaActive();
    });
}

function revokeRecordedUrl(): void {
  stopPreviewAudio();
  if (recordedUrl.value) {
    URL.revokeObjectURL(recordedUrl.value);
    recordedUrl.value = null;
  }
}

function releaseRecorderResources(): void {
  if (recordingTimer !== null) {
    clearInterval(recordingTimer);
    recordingTimer = null;
  }
  if (rmsSampleTimer !== null) {
    clearInterval(rmsSampleTimer);
    rmsSampleTimer = null;
  }
  if (mediaStream) {
    for (const track of mediaStream.getTracks()) {
      track.stop();
    }
    mediaStream = null;
  }
  if (audioContext) {
    audioContext.close().catch(() => {});
    audioContext = null;
    analyserNode = null;
  }
  mediaRecorder = null;
}

function clearRecording(): void {
  revokeRecordedUrl();
  recordedBlob.value = null;
  recordedDurationSec.value = 0;
  recordedRmsEnergy.value = 0;
  recordedMimeType.value = '';
  recordingSeconds.value = 0;
  warningReason.value = null;
  updateLockState();
}

function finalizeRecording(mimeType: string): void {
  const durationSec = Math.max(0, (Date.now() - recordStartedAtMs) / 1000);
  const rmsEnergy = maxRmsObserved;
  const blob = new Blob(recordedChunks, { type: mimeType || 'audio/webm' });
  recordedChunks = [];
  isRecording.value = false;
  releaseRecorderResources();

  const precheck = checkAudioSilencePrecheck({ durationSec, rmsEnergy });
  if (!precheck.ok) {
    warningReason.value = precheck.reason ?? 'TOO_SHORT';
    recordingSeconds.value = 0;
    updateMediaActive();
    updateLockState();
    return;
  }

  warningReason.value = null;
  revokeRecordedUrl();
  recordedBlob.value = blob;
  recordedDurationSec.value = Math.round(durationSec * 10) / 10;
  recordedRmsEnergy.value = rmsEnergy;
  recordedMimeType.value = blob.type || mimeType || 'audio/webm';
  recordedUrl.value = URL.createObjectURL(blob);

  emit('save-draft', {
    audioBlob: blob,
    durationSec: recordedDurationSec.value,
    rmsEnergy,
    mimeType: recordedMimeType.value,
  });
  updateMediaActive();
  updateLockState();
}

async function startRecording(): Promise<void> {
  if (props.disabled || props.submitting || isRecording.value) {
    return;
  }
  stopDemoAudio();
  stopPreviewAudio();
  warningReason.value = null;

  if (
    typeof globalThis.navigator === 'undefined' ||
    !globalThis.navigator.mediaDevices ||
    typeof globalThis.navigator.mediaDevices.getUserMedia !== 'function' ||
    typeof globalThis.MediaRecorder === 'undefined'
  ) {
    warningReason.value = 'MIC_UNAVAILABLE';
    return;
  }

  try {
    const stream = await globalThis.navigator.mediaDevices.getUserMedia({ audio: true });
    mediaStream = stream;

    const preferredMime = selectPreferredAudioMimeType();
    const recorder = preferredMime
      ? new MediaRecorder(stream, { mimeType: preferredMime })
      : new MediaRecorder(stream);

    mediaRecorder = recorder;
    recordedChunks = [];
    maxRmsObserved = 0;
    recordingSeconds.value = 0;
    recordStartedAtMs = Date.now();
    isMasked.value = true;

    if (typeof globalThis.AudioContext !== 'undefined') {
      const context = new AudioContext();
      audioContext = context;
      const source = context.createMediaStreamSource(stream);
      const analyser = context.createAnalyser();
      analyser.fftSize = 1024;
      source.connect(analyser);
      analyserNode = analyser;

      const sampleBuffer = new Float32Array(analyser.fftSize);
      rmsSampleTimer = setInterval(() => {
        if (!analyserNode) {
          return;
        }
        analyserNode.getFloatTimeDomainData(sampleBuffer);
        const rms = computeRmsEnergy(sampleBuffer);
        if (rms > maxRmsObserved) {
          maxRmsObserved = rms;
        }
      }, 150);
    }

    recorder.ondataavailable = (event: BlobEvent) => {
      if (event.data && event.data.size > 0) {
        recordedChunks.push(event.data);
      }
    };

    recorder.onstop = () => {
      finalizeRecording(recorder.mimeType || preferredMime);
    };

    recorder.start(250);
    isRecording.value = true;
    recordingTimer = setInterval(() => {
      recordingSeconds.value = Math.floor((Date.now() - recordStartedAtMs) / 1000);
    }, 250);

    updateMediaActive();
    updateLockState();
  } catch (error) {
    releaseRecorderResources();
    const isPermissionError =
      error instanceof DOMException &&
      (error.name === 'NotAllowedError' || error.name === 'PermissionDeniedError');
    warningReason.value = isPermissionError ? 'MIC_DENIED' : 'MIC_UNAVAILABLE';
  }
}

function stopRecording(): void {
  if (!isRecording.value || !mediaRecorder) {
    return;
  }
  if (mediaRecorder.state !== 'inactive') {
    mediaRecorder.stop();
  }
}

function toggleRecording(): void {
  if (isRecording.value) {
    stopRecording();
  } else {
    void startRecording();
  }
}

function handleSubmit(): void {
  if (!recordedBlob.value || !canSubmit.value) {
    return;
  }
  stopPreviewAudio();
  emit('submit', {
    audioBlob: recordedBlob.value,
    durationSec: recordedDurationSec.value,
    rmsEnergy: recordedRmsEnergy.value,
    mimeType: recordedMimeType.value,
  });
}

watch(
  () => props.initialDraft,
  (draft) => {
    if (!draft || draft.mediaBlobs.length === 0 || recordedBlob.value) {
      return;
    }
    const blob = draft.mediaBlobs[0];
    const draftDuration =
      typeof draft.payload?.durationSec === 'number' ? draft.payload.durationSec : 0;
    const draftRms = typeof draft.payload?.rmsEnergy === 'number' ? draft.payload.rmsEnergy : 0;
    recordedBlob.value = blob;
    recordedDurationSec.value = draftDuration;
    recordedRmsEnergy.value = draftRms;
    recordedMimeType.value = blob.type || 'audio/webm';
    recordedUrl.value = URL.createObjectURL(blob);
    updateLockState();
  },
  { immediate: true }
);

onBeforeUnmount(() => {
  stopDemoAudio();
  revokeRecordedUrl();
  if (mediaRecorder && mediaRecorder.state !== 'inactive') {
    mediaRecorder.onstop = null;
    mediaRecorder.stop();
  }
  releaseRecorderResources();
  emit('media-active', false);
  emit('lock-change', { level: 'L1', active: false });
});
</script>

<template>
  <div class="space-y-3.5">
    <!-- Last 10 seconds gentle notice -->
    <div
      v-if="showLastChanceBanner"
      class="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-900"
      role="status"
    >
      <svg
        class="mt-0.5 h-4 w-4 shrink-0 text-amber-600"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="10" />
        <path d="M12 6v6l4 2" />
      </svg>
      <span>{{ t('study.voiceLastChanceHint', { seconds: props.remainingSeconds }) }}</span>
    </div>

    <!-- Demo audio bar (skip always allowed even if unavailable) -->
    <section
      class="flex items-center justify-between gap-2 rounded-2xl border border-slate-200/80 bg-white px-3.5 py-2.5 shadow-sm"
    >
      <div class="flex min-w-0 items-center gap-2.5">
        <button
          type="button"
          class="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-indigo-200 bg-indigo-50 text-indigo-700 transition hover:bg-indigo-100 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
          :aria-label="isDemoPlaying ? t('study.demoPause') : t('study.demoPlay')"
          :disabled="isRecording"
          @click="toggleDemoAudio"
        >
          <svg
            v-if="isDemoPlaying"
            class="h-4 w-4"
            viewBox="0 0 24 24"
            fill="currentColor"
            aria-hidden="true"
          >
            <rect x="6" y="5" width="4" height="14" rx="1" />
            <rect x="14" y="5" width="4" height="14" rx="1" />
          </svg>
          <svg
            v-else
            class="h-4 w-4 translate-x-0.5"
            viewBox="0 0 24 24"
            fill="currentColor"
            aria-hidden="true"
          >
            <path d="M8 5.14v13.72a1 1 0 0 0 1.5.86l11-6.86a1 1 0 0 0 0-1.72l-11-6.86A1 1 0 0 0 8 5.14z" />
          </svg>
        </button>

        <div class="min-w-0">
          <p class="truncate text-xs font-semibold text-slate-800">
            {{ isDemoPlaying ? t('study.demoPlaying') : t('study.demoPlay') }}
          </p>
          <p class="truncate text-[11px] text-slate-500">
            {{
              demoUnavailable || !props.demoAudioUrl
                ? t('study.demoUnavailable')
                : demoSkipped
                  ? t('study.demoSkipped')
                  : t('study.demoHint')
            }}
          </p>
        </div>
      </div>

      <button
        type="button"
        class="inline-flex h-7 shrink-0 items-center rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs font-medium text-slate-600 transition hover:bg-slate-100 hover:text-slate-800 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
        :disabled="isRecording"
        @click="handleSkipDemo"
      >
        {{ t('study.demoSkip') }}
      </button>
    </section>

    <!-- Reference text mask card -->
    <section
      v-if="props.referenceText"
      class="space-y-2 rounded-2xl border border-slate-200/80 bg-white p-3.5 shadow-sm"
    >
      <div class="flex items-center justify-between gap-2">
        <span class="text-xs font-semibold text-slate-700">{{ t('study.referenceLabel') }}</span>
        <button
          type="button"
          class="inline-flex h-7 items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
          :disabled="isRecording"
          @click="isMasked = !isMasked"
        >
          {{ isMasked ? t('study.maskShow') : t('study.maskHide') }}
        </button>
      </div>

      <div
        v-if="isMasked"
        class="rounded-xl border border-dashed border-slate-200 bg-slate-50 px-3 py-4 text-center text-xs text-slate-500"
      >
        {{ t('study.maskedHint') }}
      </div>
      <p v-else class="whitespace-pre-line text-sm leading-relaxed text-slate-800">
        {{ props.referenceText }}
      </p>
    </section>

    <!-- Silent / short / mic warning banner -->
    <div
      v-if="warningReason"
      class="flex items-start justify-between gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800"
      role="alert"
    >
      <div class="flex items-start gap-2">
        <svg
          class="mt-0.5 h-4 w-4 shrink-0 text-rose-600"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z" />
          <path d="M12 9v4" />
          <path d="M12 17h.01" />
        </svg>
        <span>{{ warningMessage }}</span>
      </div>
      <button
        type="button"
        class="inline-flex h-7 shrink-0 items-center rounded-md border border-rose-200 bg-white px-2 text-xs font-medium text-rose-700 transition hover:bg-rose-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
        @click="warningReason = null"
      >
        {{ t('study.dismiss') }}
      </button>
    </div>

    <!-- Tactile Record / Stop Control -->
    <section
      class="flex flex-col items-center gap-3 rounded-2xl border border-slate-200/80 bg-white px-4 py-6 text-center shadow-sm"
    >
      <div class="flex items-center gap-2">
        <span
          v-if="isRecording"
          class="inline-flex h-2 w-2 animate-pulse rounded-full bg-rose-500"
          aria-hidden="true"
        />
        <span class="text-2xl font-semibold tracking-tight text-slate-900 tabular-nums">
          {{ isRecording ? formattedRecordingTime : recordedBlob ? formattedRecordedTime : '00:00' }}
        </span>
      </div>

      <p class="text-xs text-slate-500">
        {{
          isRecording
            ? t('study.voiceRecordingNow')
            : recordedBlob
              ? t('study.voiceReadyToSubmit')
              : t('study.voiceTapToRecord')
        }}
      </p>

      <button
        type="button"
        class="inline-flex h-20 w-20 items-center justify-center rounded-full shadow-lg transition active:scale-95 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-4"
        :class="
          isRecording
            ? 'bg-rose-600 text-white hover:bg-rose-700 focus-visible:ring-rose-200'
            : 'bg-indigo-600 text-white hover:bg-indigo-700 focus-visible:ring-indigo-200'
        "
        :aria-label="isRecording ? t('study.voiceStop') : t('study.voiceStart')"
        :disabled="props.disabled || props.submitting"
        @click="toggleRecording"
      >
        <svg
          v-if="isRecording"
          class="h-7 w-7"
          viewBox="0 0 24 24"
          fill="currentColor"
          aria-hidden="true"
        >
          <rect x="6" y="6" width="12" height="12" rx="2" />
        </svg>
        <svg
          v-else
          class="h-8 w-8"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
          <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
          <line x1="12" x2="12" y1="19" y2="22" />
        </svg>
      </button>

      <span class="text-xs font-medium text-slate-600">
        {{ isRecording ? t('study.voiceStop') : t('study.voiceStart') }}
      </span>
    </section>

    <!-- Recorded audio preview & submit actions -->
    <div v-if="recordedBlob && !isRecording" class="space-y-2.5">
      <div
        class="flex items-center justify-between gap-2 rounded-xl border border-indigo-200/80 bg-indigo-50/70 px-3 py-2.5"
      >
        <button
          type="button"
          class="inline-flex h-8 items-center gap-1.5 rounded-lg bg-white px-2.5 text-xs font-medium text-indigo-700 shadow-sm transition hover:bg-indigo-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
          @click="togglePreviewAudio"
        >
          <svg
            v-if="isPreviewPlaying"
            class="h-3.5 w-3.5"
            viewBox="0 0 24 24"
            fill="currentColor"
            aria-hidden="true"
          >
            <rect x="6" y="5" width="4" height="14" rx="1" />
            <rect x="14" y="5" width="4" height="14" rx="1" />
          </svg>
          <svg
            v-else
            class="h-3.5 w-3.5"
            viewBox="0 0 24 24"
            fill="currentColor"
            aria-hidden="true"
          >
            <path d="M8 5.14v13.72a1 1 0 0 0 1.5.86l11-6.86a1 1 0 0 0 0-1.72l-11-6.86A1 1 0 0 0 8 5.14z" />
          </svg>
          <span>{{ isPreviewPlaying ? t('study.previewPause') : t('study.previewPlay') }}</span>
        </button>

        <span class="text-xs font-medium text-indigo-900 tabular-nums">{{ formattedRecordedTime }}</span>

        <button
          type="button"
          class="inline-flex h-8 items-center rounded-lg border border-indigo-200 bg-white px-2.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
          :disabled="props.submitting"
          @click="clearRecording"
        >
          {{ t('study.voiceReRecord') }}
        </button>
      </div>

      <button
        type="button"
        class="inline-flex h-10 w-full items-center justify-center rounded-xl bg-indigo-600 px-4 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
        :disabled="!canSubmit"
        @click="handleSubmit"
      >
        {{ props.submitting ? t('study.submitting') : t('study.submitForGrading') }}
      </button>
    </div>
  </div>
</template>
