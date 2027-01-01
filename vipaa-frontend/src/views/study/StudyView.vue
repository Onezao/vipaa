<!-- /** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */ -->
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { RouterLink, useRoute } from 'vue-router';
import { useI18n } from 'vue-i18n';
import AppSheet from '@/components/ui/AppSheet.vue';
import type { StepRunnerLockEvent } from '@/composables/stepRunnerRegistry';
import VoiceReciteRunner, {
  type VoiceReciteSubmitPayload,
} from '@/views/study/VoiceReciteRunner.vue';
import VisionGradingRunner, {
  type VisionGradingSubmitPayload,
} from '@/views/study/VisionGradingRunner.vue';

type PracticeMode = 'planned' | 'free';
type StepCapabilityKey = 'voice_recite' | 'vision_dictation' | 'vision_blanks';
export type GradingOutcomeStatus =
  | 'idle'
  | 'submitting'
  | 'graded'
  | 'manual_overridden'
  | 'self_checked';

export interface GradingDiffItem {
  label: string;
  status: 'match' | 'wrong' | 'missing' | 'extra';
  kind?: 'replace' | 'delete' | 'insert' | 'match';
  expected?: string;
  actual?: string;
  expectedPinyin?: string;
  actualPinyin?: string;
  accentHint?: boolean;
  toleranceType?: string | null;
}

export interface StudyHandwritingSummary {
  grade?: string;
  clarity?: number;
  neatness?: number;
  alignment?: number;
  comment?: string;
}

export interface StudyGradingResult {
  score: number;
  summary?: string;
  items: GradingDiffItem[];
  note?: string;
  handwriting?: StudyHandwritingSummary;
  comment?: string;
  transcript?: string;
}

interface StudyViewProps {
  taskTitle?: string;
  groupName?: string;
  promptText?: string;
  demoAudioUrl?: string | null;
  capabilityKey?: StepCapabilityKey;
  practiceMode?: PracticeMode;
  quotaExceeded?: boolean;
  circuitBroken?: boolean;
  remainingSeconds?: number | null;
  remainingPhotos?: number | null;
  unreadableIndices?: number[];
  status?: GradingOutcomeStatus;
  gradingResult?: StudyGradingResult | null;
  submitError?: string | null;
}

const props = withDefaults(defineProps<StudyViewProps>(), {
  taskTitle: '',
  groupName: '',
  promptText: '',
  demoAudioUrl: null,
  capabilityKey: undefined,
  practiceMode: undefined,
  quotaExceeded: false,
  circuitBroken: false,
  remainingSeconds: null,
  remainingPhotos: null,
  unreadableIndices: () => [],
  status: 'idle',
  gradingResult: null,
  submitError: null,
});

const emit = defineEmits<{
  'submit-voice': [payload: VoiceReciteSubmitPayload];
  'submit-vision': [payload: VisionGradingSubmitPayload];
  'save-draft': [payload: Record<string, unknown>];
  'defer-task': [];
  'manual-override': [score: number];
  'self-check': [result: 'mastered' | 'review'];
  'next-task': [];
  'media-active': [active: boolean];
  retry: [];
}>();

const route = useRoute();
const { t } = useI18n();

const activeCapability = computed<StepCapabilityKey>(() => {
  const fromProp = props.capabilityKey;
  if (fromProp) {
    return fromProp;
  }
  const fromQuery = typeof route.query.capability === 'string' ? route.query.capability : '';
  if (fromQuery === 'vision_dictation' || fromQuery === 'vision_blanks') {
    return fromQuery;
  }
  if (typeof route.query.mode === 'string' && route.query.mode === 'vision') {
    return 'vision_dictation';
  }
  return 'voice_recite';
});

const isVoiceStep = computed(() => activeCapability.value === 'voice_recite');

const activePracticeMode = computed<PracticeMode>(() => {
  if (props.practiceMode) {
    return props.practiceMode;
  }
  return route.query.practice === 'free' ? 'free' : 'planned';
});

const displayTaskTitle = computed(() => {
  if (props.taskTitle) {
    return props.taskTitle;
  }
  if (typeof route.query.title === 'string' && route.query.title.trim()) {
    return route.query.title.trim();
  }
  return isVoiceStep.value ? t('study.defaultVoiceTitle') : t('study.defaultVisionTitle');
});

const isFallbackActive = computed(
  () =>
    props.quotaExceeded ||
    props.circuitBroken ||
    route.query.fallback === 'quota' ||
    route.query.fallback === 'circuit'
);

const elapsedSec = ref(0);
const isMediaActive = ref(false);
const activeLock = ref<StepRunnerLockEvent>({ level: 'L1', active: false });
const overrideSheetOpen = ref(false);
const deferConfirmed = ref(false);

let timerHandle: ReturnType<typeof setInterval> | null = null;

const formattedElapsed = computed(() => {
  const mins = Math.floor(elapsedSec.value / 60);
  const secs = elapsedSec.value % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
});

// Strict red line: manual override ONLY when 20 <= aiScore < 85
const canManualOverride = computed(() => {
  if (props.status !== 'graded' || !props.gradingResult) {
    return false;
  }
  const score = props.gradingResult.score;
  return score >= 20 && score < 85;
});

const scoreBadgeClasses = computed(() => {
  const score = props.gradingResult?.score ?? 0;
  if (props.status === 'manual_overridden' || score >= 85) {
    return 'border-emerald-200 bg-emerald-50 text-emerald-800';
  }
  if (score >= 20) {
    return 'border-amber-200 bg-amber-50 text-amber-800';
  }
  return 'border-rose-200 bg-rose-50 text-rose-800';
});

const handwritingGrade = computed(() => props.gradingResult?.handwriting?.grade ?? '');
const handwritingComment = computed(() => {
  const fromHandwriting = props.gradingResult?.handwriting?.comment;
  return fromHandwriting ?? props.gradingResult?.comment ?? '';
});
const showHandwritingInfo = computed(
  () => Boolean(handwritingGrade.value || handwritingComment.value)
);

// Non-blocking voice details. Raw AI transcript is hidden once the learner manually marks passed.
const voiceTranscript = computed(() => {
  if (!isVoiceStep.value || props.status === 'manual_overridden') {
    return '';
  }
  const raw = props.gradingResult?.transcript;
  return typeof raw === 'string' ? raw.trim() : '';
});

const voiceMistakeItems = computed<GradingDiffItem[]>(() => {
  if (!isVoiceStep.value || !props.gradingResult) {
    return [];
  }
  return props.gradingResult.items.filter((item) => item.status !== 'match');
});

const hasAccentHint = computed(() => {
  if (!isVoiceStep.value || !props.gradingResult) {
    return false;
  }
  return props.gradingResult.items.some(
    (item) => item.status !== 'match' && item.accentHint === true
  );
});

function diffStatusLabel(itemStatus: GradingDiffItem['status']): string {
  if (itemStatus === 'wrong') {
    return t('study.diffStatusWrong');
  }
  if (itemStatus === 'missing') {
    return t('study.diffStatusMissing');
  }
  if (itemStatus === 'extra') {
    return t('study.diffStatusExtra');
  }
  return t('study.diffStatusMatch');
}

function diffItemKey(item: GradingDiffItem, index: number): string {
  return `${item.status}_${item.label}_${item.expected ?? ''}_${item.actual ?? ''}_${index}`;
}

const capabilityLabel = computed(() => {
  if (activeCapability.value === 'vision_dictation') {
    return t('study.capabilityDictation');
  }
  if (activeCapability.value === 'vision_blanks') {
    return t('study.capabilityBlanks');
  }
  return t('study.capabilityVoice');
});

function getDiffItemClasses(itemStatus: GradingDiffItem['status']): string {
  if (itemStatus === 'match') {
    return 'border-emerald-200 bg-emerald-50 text-emerald-800';
  }
  if (itemStatus === 'wrong') {
    return 'border-rose-200 bg-rose-50 text-rose-800';
  }
  if (itemStatus === 'missing') {
    return 'border-amber-200 bg-amber-50 text-amber-800';
  }
  return 'border-slate-200 bg-slate-100 text-slate-700';
}

function handleLockChange(event: StepRunnerLockEvent): void {
  activeLock.value = event;
}

function handleMediaActive(active: boolean): void {
  isMediaActive.value = active;
  emit('media-active', active);
}

function handleVoiceSubmit(payload: VoiceReciteSubmitPayload): void {
  emit('submit-voice', payload);
}

function handleVoiceDraft(payload: VoiceReciteSubmitPayload): void {
  emit('save-draft', {
    capabilityKey: activeCapability.value,
    durationSec: payload.durationSec,
    rmsEnergy: payload.rmsEnergy,
    mimeType: payload.mimeType,
  });
}

function handleVisionSubmit(payload: VisionGradingSubmitPayload): void {
  emit('submit-vision', payload);
}

function handleVisionDraft(payload: VisionGradingSubmitPayload): void {
  emit('save-draft', {
    capabilityKey: activeCapability.value,
    photoCount: payload.count,
  });
}

function handleDeferToTail(): void {
  if (activeLock.value.level === 'L2' && activeLock.value.active) {
    return;
  }
  deferConfirmed.value = true;
  emit('defer-task');
}

function openOverrideSheet(): void {
  if (!canManualOverride.value) {
    return;
  }
  overrideSheetOpen.value = true;
}

function confirmManualOverride(): void {
  if (!props.gradingResult || !canManualOverride.value) {
    overrideSheetOpen.value = false;
    return;
  }
  const originalScore = props.gradingResult.score;
  overrideSheetOpen.value = false;
  emit('manual-override', originalScore);
}

function handleSelfCheck(result: 'mastered' | 'review'): void {
  emit('self-check', result);
}

function handleRetry(): void {
  emit('retry');
}

function handleNextTask(): void {
  emit('next-task');
}

onMounted(() => {
  timerHandle = setInterval(() => {
    if (document.visibilityState === 'visible' || isMediaActive.value) {
      elapsedSec.value += 1;
    }
  }, 1000);
});

onBeforeUnmount(() => {
  if (timerHandle !== null) {
    clearInterval(timerHandle);
    timerHandle = null;
  }
});
</script>

<template>
  <div class="space-y-4 overscroll-contain pb-10">
    <!-- Top status strip: mode pill, effective timer badge, defer-to-tail button -->
    <section
      class="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200/80 bg-white px-3 py-2 shadow-sm"
    >
      <div class="flex items-center gap-2">
        <span
          class="inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold"
          :class="
            activePracticeMode === 'free'
              ? 'border-sky-200 bg-sky-50 text-sky-800'
              : 'border-indigo-200 bg-indigo-50 text-indigo-800'
          "
        >
          {{ activePracticeMode === 'free' ? t('study.modeFree') : t('study.modePlanned') }}
        </span>

        <span
          class="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700 tabular-nums"
          :aria-label="t('study.timerLabel')"
        >
          <svg
            class="h-3 w-3 text-slate-500"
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
          <span>{{ formattedElapsed }}</span>
        </span>
      </div>

      <button
        v-if="activePracticeMode === 'planned'"
        type="button"
        class="inline-flex h-7 items-center rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs font-medium text-slate-600 transition hover:bg-slate-100 hover:text-slate-800 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
        :disabled="activeLock.level === 'L2' && activeLock.active"
        @click="handleDeferToTail"
      >
        {{ deferConfirmed ? t('study.deferredToTail') : t('study.deferToTail') }}
      </button>
    </section>

    <!-- Task title card -->
    <section class="rounded-2xl border border-slate-200/80 bg-white px-4 py-3 shadow-sm">
      <div class="flex items-start justify-between gap-2">
        <div class="min-w-0">
          <p v-if="props.groupName" class="truncate text-[11px] font-medium text-slate-500">
            {{ props.groupName }}
          </p>
          <h1 class="truncate text-base font-semibold text-slate-900">
            {{ displayTaskTitle }}
          </h1>
        </div>
        <span
          class="shrink-0 rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-600"
        >
          {{ capabilityLabel }}
        </span>
      </div>
    </section>

    <p v-if="props.submitError" role="alert" class="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700">{{ props.submitError }}</p>

    <!-- Self-check fallback card when quota exceeded or circuit breaker open -->
    <section
      v-if="isFallbackActive && status !== 'self_checked'"
      class="space-y-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 shadow-sm"
      role="status"
    >
      <div class="space-y-1">
        <h2 class="text-sm font-semibold text-amber-950">
          {{
            props.circuitBroken || route.query.fallback === 'circuit'
              ? t('study.fallbackCircuitTitle')
              : t('study.fallbackQuotaTitle')
          }}
        </h2>
        <p class="text-xs leading-relaxed text-amber-900">
          {{ t('study.fallbackDesc') }}
        </p>
      </div>

      <div class="space-y-2">
        <button
          type="button"
          class="inline-flex h-10 w-full items-center justify-center rounded-xl bg-emerald-600 px-4 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
          @click="handleSelfCheck('mastered')"
        >
          {{ t('study.selfCheckMastered') }}
        </button>
        <button
          type="button"
          class="inline-flex h-9 w-full items-center justify-center rounded-xl border border-amber-300 bg-white px-4 text-sm font-medium text-amber-900 transition hover:bg-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
          @click="handleSelfCheck('review')"
        >
          {{ t('study.selfCheckNeedsReview') }}
        </button>
      </div>
    </section>

    <!-- Active step runner -->
    <template v-else-if="status === 'idle' || status === 'submitting'">
      <VoiceReciteRunner
        v-if="isVoiceStep"
        :demo-audio-url="props.demoAudioUrl"
        :reference-text="props.promptText"
        :remaining-seconds="props.remainingSeconds"
        :submitting="status === 'submitting'"
        @lock-change="handleLockChange"
        @media-active="handleMediaActive"
        @submit="handleVoiceSubmit"
        @save-draft="handleVoiceDraft"
      />
      <VisionGradingRunner
        v-else
        :prompt-text="props.promptText"
        :unreadable-indices="props.unreadableIndices"
        :remaining-photos="props.remainingPhotos"
        :submitting="status === 'submitting'"
        @lock-change="handleLockChange"
        @submit="handleVisionSubmit"
        @save-draft="handleVisionDraft"
      />
    </template>

    <!-- Result card panel -->
    <section
      v-else
      class="space-y-4 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm"
    >
      <div class="flex items-start justify-between gap-3">
        <div>
          <p class="text-xs font-medium text-slate-500">{{ t('study.resultTitle') }}</p>
          <p class="mt-0.5 text-sm font-semibold text-slate-900">
            {{
              status === 'manual_overridden'
                ? t('study.resultManualOverridden')
                : status === 'self_checked'
                  ? t('study.resultSelfChecked')
                  : gradingResult?.summary || t('study.resultSummaryDefault')
            }}
          </p>
          <p
            v-if="props.gradingResult?.note && status !== 'manual_overridden'"
            class="mt-1 text-xs leading-relaxed text-slate-600"
          >
            {{ props.gradingResult.note }}
          </p>
        </div>

        <div
          v-if="gradingResult"
          class="inline-flex shrink-0 flex-col items-center rounded-xl border px-3 py-1.5"
          :class="scoreBadgeClasses"
        >
          <span class="text-xl font-semibold leading-none tabular-nums">
            {{ gradingResult.score }}%
          </span>
          <span class="mt-0.5 text-[10px] font-medium">
            {{
              status === 'manual_overridden'
                ? t('study.scoreBadgeManual')
                : t('study.scoreBadgeAi')
            }}
          </span>
        </div>
      </div>

      <!-- Diff / items summary -->
      <div v-if="gradingResult && gradingResult.items.length > 0" class="space-y-2">
        <p class="text-xs font-semibold text-slate-700">{{ t('study.diffSummaryTitle') }}</p>
        <div class="flex flex-wrap gap-1.5">
          <span
            v-for="(item, index) in gradingResult.items"
            :key="`${item.label}_${index}`"
            class="inline-flex items-center rounded-lg border px-2 py-1 text-xs font-medium"
            :class="getDiffItemClasses(item.status)"
          >
            {{ item.label }}
          </span>
        </div>
      </div>

      <!-- Actual heard transcript (voice only, hidden once manually marked passed) -->
      <div
        v-if="voiceTranscript"
        class="space-y-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5"
      >
        <p class="text-xs font-semibold text-slate-700">{{ t('study.transcriptLabel') }}</p>
        <p class="break-words text-xs leading-relaxed text-slate-600">{{ voiceTranscript }}</p>
      </div>

      <!-- Voice mistake breakdown with pinyin and accent hint -->
      <div v-if="voiceMistakeItems.length > 0" class="space-y-2">
        <p class="text-xs font-semibold text-slate-700">{{ t('study.wrongDetailTitle') }}</p>
        <ul class="space-y-1.5">
          <li
            v-for="(item, index) in voiceMistakeItems"
            :key="diffItemKey(item, index)"
            class="flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2"
            :class="getDiffItemClasses(item.status)"
          >
            <div class="flex min-w-0 flex-wrap items-center gap-1.5 text-xs">
              <template v-if="item.status !== 'extra' && (item.expected || item.expectedPinyin)">
                <span class="text-[11px] font-medium opacity-75">
                  {{ t('study.expectedLabel') }}
                </span>
                <span v-if="item.expected" class="font-semibold">{{ item.expected }}</span>
                <span
                  v-if="item.expectedPinyin"
                  class="rounded-md bg-white/70 px-1.5 py-0.5 text-[11px] font-medium"
                >
                  {{ item.expectedPinyin }}
                </span>
              </template>
              <span
                v-if="item.status === 'wrong' && item.expected && item.actual"
                class="text-[11px] opacity-70"
                aria-hidden="true"
              >
                →
              </span>
              <template v-if="item.status !== 'missing' && (item.actual || item.actualPinyin)">
                <span class="text-[11px] font-medium opacity-75">
                  {{ t('study.actualLabel') }}
                </span>
                <span v-if="item.actual" class="font-semibold">{{ item.actual }}</span>
                <span
                  v-if="item.actualPinyin"
                  class="rounded-md bg-white/70 px-1.5 py-0.5 text-[11px] font-medium"
                >
                  {{ item.actualPinyin }}
                </span>
              </template>
              <span
                v-if="!item.expected && !item.actual && !item.expectedPinyin && !item.actualPinyin"
              >
                {{ item.label }}
              </span>
            </div>
            <span class="rounded-full bg-white/80 px-2 py-0.5 text-[11px] font-semibold">
              {{ diffStatusLabel(item.status) }}
            </span>
          </li>
        </ul>
      </div>

      <!-- Accent-only hint (never affects score) -->
      <div
        v-if="hasAccentHint"
        class="space-y-2 rounded-xl border border-sky-200 bg-sky-50 px-3 py-2.5"
      >
        <div class="space-y-0.5">
          <p class="text-xs font-semibold text-sky-900">{{ t('study.accentHintTitle') }}</p>
          <p class="text-xs leading-relaxed text-sky-800">{{ t('study.accentHintDesc') }}</p>
        </div>
        <RouterLink
          to="/me/study-settings"
          class="inline-flex h-9 items-center justify-center rounded-xl border border-sky-300 bg-white px-3 text-xs font-semibold text-sky-900 transition hover:bg-sky-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
          @click.stop
        >
          {{ t('study.accentHintAction') }}
        </RouterLink>
      </div>

      <!-- Handwriting rating / comment (non-blocking) -->
      <div
        v-if="showHandwritingInfo"
        class="space-y-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5"
      >
        <p v-if="handwritingGrade" class="text-xs font-semibold text-slate-700">
          {{ t('study.handwritingGrade', { grade: handwritingGrade }) }}
        </p>
        <div v-if="handwritingComment" class="space-y-0.5">
          <p class="text-[11px] font-medium text-slate-500">
            {{ t('study.handwritingComment') }}
          </p>
          <p class="text-xs leading-relaxed text-slate-600">{{ handwritingComment }}</p>
        </div>
      </div>

      <!-- Manual override entry: strictly visible ONLY when 20 <= aiScore < 85 -->
      <div
        v-if="canManualOverride"
        class="rounded-xl border border-amber-200 bg-amber-50/70 p-3"
      >
        <p class="text-xs text-amber-900">{{ t('study.manualOverrideHint') }}</p>
        <button
          type="button"
          class="mt-2 inline-flex h-9 w-full items-center justify-center rounded-lg border border-amber-300 bg-white px-3 text-xs font-semibold text-amber-900 transition hover:bg-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
          @click="openOverrideSheet"
        >
          {{ t('study.manualOverrideBtn') }}
        </button>
      </div>

      <div class="space-y-2 pt-1">
        <button
          type="button"
          class="inline-flex h-10 w-full items-center justify-center rounded-xl bg-indigo-600 px-4 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
          @click="handleNextTask"
        >
          {{ t('study.nextTask') }}
        </button>
        <button
          type="button"
          class="inline-flex h-9 w-full items-center justify-center rounded-xl border border-slate-200 bg-white px-4 text-sm font-medium text-slate-700 transition hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
          @click="handleRetry"
        >
          {{ t('study.retryStep') }}
        </button>
      </div>
    </section>

    <!-- Manual override confirmation sheet (reuses AppSheet, zero raw overlays) -->
    <AppSheet
      :open="overrideSheetOpen"
      :title="t('study.manualOverrideSheetTitle')"
      @close="overrideSheetOpen = false"
    >
      <div class="space-y-4">
        <p class="text-sm leading-relaxed text-slate-700">
          {{ t('study.manualOverrideSheetDesc') }}
        </p>
        <div class="flex flex-col gap-2">
          <button
            type="button"
            class="inline-flex h-10 w-full items-center justify-center rounded-xl bg-emerald-600 px-4 text-sm font-semibold text-white transition hover:bg-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
            @click="confirmManualOverride"
          >
            {{ t('study.manualOverrideConfirm') }}
          </button>
          <button
            type="button"
            class="inline-flex h-9 w-full items-center justify-center rounded-xl border border-slate-200 bg-white px-4 text-sm font-medium text-slate-700 transition hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            @click="overrideSheetOpen = false"
          >
            {{ t('study.cancel') }}
          </button>
        </div>
      </div>
    </AppSheet>
  </div>
</template>
