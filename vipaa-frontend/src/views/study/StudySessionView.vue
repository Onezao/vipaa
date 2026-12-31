<!-- /** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */ -->
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { ApiClientError } from '@/api/client';
import {
  STUDY_HEARTBEAT_INTERVAL_MS,
  StudyTimerEngine,
} from '@/composables/useStudyTimer';
import { getVipaaApiClient } from '@/stores/apiClient';
import { useStudyStore } from '@/stores/study.store';
import StudyView from '@/views/study/StudyView.vue';
import type { VoiceReciteSubmitPayload } from '@/views/study/VoiceReciteRunner.vue';
import type { VisionGradingSubmitPayload } from '@/views/study/VisionGradingRunner.vue';

type PracticeMode = 'planned' | 'free';

const route = useRoute();
const router = useRouter();
const { t, locale } = useI18n();
const studyStore = useStudyStore();

const taskId = computed(() => String(route.params.taskId ?? ''));
const practiceMode = computed<PracticeMode>(() =>
  route.query.practice === 'free' ? 'free' : 'planned'
);
const detail = computed(() => studyStore.taskDetail);

const isLoading = ref(true);
const loadError = ref<string | null>(null);
const localError = ref<string | null>(null);
const isSubmitting = ref(false);
const isOverriding = ref(false);

const displayStatus = computed(() =>
  isSubmitting.value ? 'submitting' : studyStore.sessionStatus
);

let timerEngine: StudyTimerEngine | null = null;
let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
let timerListenersAttached = false;
let isUnmounted = false;
let submitSeq = 0;
let overrideSeq = 0;

async function loadDetail(targetTaskId: string): Promise<void> {
  isLoading.value = true;
  loadError.value = null;
  localError.value = null;
  submitSeq += 1;
  isSubmitting.value = false;
  overrideSeq += 1;
  isOverriding.value = false;
  studyStore.resetSession();
  let loaded = false;
  try {
    await studyStore.fetchTaskDetail(targetTaskId);
    loaded = true;
  } catch (error) {
    if (taskId.value === targetTaskId) {
      stopTimerEngine();
      if (
        error instanceof ApiClientError &&
        (error.code === 'TASK_NOT_FOUND' || error.code === 'FORBIDDEN')
      ) {
        loadError.value = t('study.taskNotFound');
      } else {
        loadError.value = t('study.loadFailed');
      }
    }
  } finally {
    if (taskId.value === targetTaskId) {
      isLoading.value = false;
    }
  }
  if (loaded && taskId.value === targetTaskId && !isUnmounted) {
    void ensureTimerStarted(targetTaskId);
  }
}

function setupTimerEngine(accountId: string): void {
  timerEngine = new StudyTimerEngine({
    accountId,
    sendHeartbeat: async (payload, options) => {
      try {
        await getVipaaApiClient().request('/api/vipaa/v1/study/heartbeat', {
          method: 'POST',
          body: {
            batch_id: payload.batchId,
            study_date: payload.studyDate,
            delta_sec: payload.deltaSec,
          },
          ...(options?.keepalive ? { keepalive: true } : {}),
        });
        return { status: 200 };
      } catch (error) {
        if (error instanceof ApiClientError) {
          return { status: error.status };
        }
        return { status: 0 };
      }
    },
  });
  timerEngine.flushPendingQueue().catch(() => undefined);
  timerEngine.start();
}

function attachTimerListeners(): void {
  if (timerListenersAttached) {
    return;
  }
  document.addEventListener('visibilitychange', handleVisibilityChange);
  window.addEventListener('pagehide', handlePageHide);
  window.addEventListener('pointerdown', handleInteraction);
  window.addEventListener('keydown', handleInteraction);
  timerListenersAttached = true;
}

function detachTimerListeners(): void {
  if (!timerListenersAttached) {
    return;
  }
  document.removeEventListener('visibilitychange', handleVisibilityChange);
  window.removeEventListener('pagehide', handlePageHide);
  window.removeEventListener('pointerdown', handleInteraction);
  window.removeEventListener('keydown', handleInteraction);
  timerListenersAttached = false;
}

function startHeartbeatInterval(): void {
  if (heartbeatTimer !== null) {
    return;
  }
  heartbeatTimer = setInterval(() => {
    timerEngine?.tick();
    timerEngine?.flushHeartbeat().catch(() => undefined);
  }, STUDY_HEARTBEAT_INTERVAL_MS);
}

function clearHeartbeatInterval(): void {
  if (heartbeatTimer !== null) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
}

function stopTimerEngine(): void {
  clearHeartbeatInterval();
  detachTimerListeners();
  if (!timerEngine) {
    return;
  }
  const engine = timerEngine;
  timerEngine = null;
  engine.flushHeartbeat({ force: true, keepalive: true }).catch(() => undefined);
  engine.stop();
}

async function ensureTimerStarted(expectedTaskId: string): Promise<void> {
  if (timerEngine || isUnmounted) {
    return;
  }
  try {
    const resolvedAccountId = await studyStore.ensureAccountId();
    if (
      !resolvedAccountId ||
      isUnmounted ||
      timerEngine ||
      taskId.value !== expectedTaskId ||
      loadError.value ||
      !studyStore.taskDetail
    ) {
      return;
    }
    setupTimerEngine(resolvedAccountId);
    attachTimerListeners();
    startHeartbeatInterval();
  } catch {
    // Timer heartbeat is optional when account identity is unavailable.
  }
}

function handleVisibilityChange(): void {
  const hidden = document.visibilityState === 'hidden';
  timerEngine?.setVisibilityHidden(hidden);
  if (hidden) {
    timerEngine?.flushHeartbeat({ force: true, keepalive: true }).catch(() => undefined);
  }
}

function handlePageHide(): void {
  timerEngine?.flushHeartbeat({ force: true, keepalive: true }).catch(() => undefined);
}

function handleInteraction(): void {
  timerEngine?.recordInteraction();
}

function applyResultSummary(): void {
  const current = studyStore.result;
  if (!current) {
    return;
  }
  const outcome = current.progressOutcome;
  const date = current.nextDueDate ?? '';
  const days = current.nextIntervalDays ?? 1;
  let summary = '';
  let note = '';

  if (current.status === 'PASSED') {
    summary = t('study.resultPassed');
    if (outcome === 'FIRST_LEARN_DONE') {
      note = t('study.outcomeFirstLearn', { date });
    } else if (outcome === 'ADVANCED_NEXT_ROUND') {
      note = t('study.outcomeAdvanced', { date });
    } else if (outcome === 'MASTERED' || outcome === 'ONE_TIME_MASTERED') {
      note = t('study.outcomeMastered');
    } else if (outcome === 'CONSOLIDATED_ROLLBACK') {
      note = t('study.outcomeRollback', { days });
    }
  } else if (current.status === 'FAILED') {
    summary = t('study.resultFailed');
    if (current.noSpeechDetected) {
      note = t('study.voiceNoSpeech');
    } else if (outcome === 'NOT_PASSED_RETRY') {
      note = t('study.outcomeNotPassed');
    } else if (outcome === 'FREE_PRACTICE_RECORDED' || outcome === 'MASTERED_FREE_PRACTICE') {
      note = t('study.outcomeFreePractice');
    }
  }

  studyStore.result = { ...current, summary, note };
}

function resolveLocale(): 'zh-CN' | 'en-US' {
  return locale.value === 'en-US' ? 'en-US' : 'zh-CN';
}

function resolvePracticeMode(): 'PLANNED' | 'FREE' {
  return practiceMode.value === 'free' ? 'FREE' : 'PLANNED';
}

async function onSubmitVoice(payload: VoiceReciteSubmitPayload): Promise<void> {
  if (isSubmitting.value) {
    return;
  }
  const currentDetail = studyStore.taskDetail;
  if (!currentDetail) {
    return;
  }
  const requestSeq = ++submitSeq;
  const submittedTaskId = taskId.value;
  isSubmitting.value = true;
  localError.value = null;
  try {
    await timerEngine?.flushHeartbeat({ force: true }).catch(() => undefined);
    await studyStore.submitVoiceCheck({
      taskId: submittedTaskId,
      stepId: currentDetail.stepId,
      practiceMode: resolvePracticeMode(),
      locale: resolveLocale(),
      audioBlob: payload.audioBlob,
    });
    if (taskId.value === submittedTaskId && studyStore.result) {
      applyResultSummary();
    }
  } catch {
    if (!studyStore.errorMessage) {
      localError.value = t('study.submitFailed');
    }
  } finally {
    if (submitSeq === requestSeq) {
      isSubmitting.value = false;
    }
  }
}

async function onSubmitVision(payload: VisionGradingSubmitPayload): Promise<void> {
  if (isSubmitting.value) {
    return;
  }
  const currentDetail = studyStore.taskDetail;
  if (!currentDetail) {
    return;
  }
  const requestSeq = ++submitSeq;
  const submittedTaskId = taskId.value;
  isSubmitting.value = true;
  localError.value = null;
  try {
    await timerEngine?.flushHeartbeat({ force: true }).catch(() => undefined);
    await studyStore.submitVisionCheck({
      taskId: submittedTaskId,
      stepId: currentDetail.stepId,
      capabilityKey:
        currentDetail.capabilityKey === 'vision_blanks' ? 'vision_blanks' : 'vision_dictation',
      practiceMode: resolvePracticeMode(),
      locale: resolveLocale(),
      photos: payload.photos,
    });
    if (taskId.value === submittedTaskId && studyStore.result) {
      applyResultSummary();
    }
  } catch {
    if (!studyStore.errorMessage) {
      localError.value = t('study.submitFailed');
    }
  } finally {
    if (submitSeq === requestSeq) {
      isSubmitting.value = false;
    }
  }
}

async function onManualOverride(): Promise<void> {
  if (isOverriding.value) {
    return;
  }
  const current = studyStore.result;
  if (!current) {
    return;
  }
  const requestSeq = ++overrideSeq;
  isOverriding.value = true;
  localError.value = null;
  try {
    await studyStore.submitManualOverride(current.attemptId);
  } catch {
    if (!studyStore.errorMessage) {
      localError.value = t('study.manualOverrideFailed');
    }
  } finally {
    if (overrideSeq === requestSeq) {
      isOverriding.value = false;
    }
  }
}

function onRetry(): void {
  submitSeq += 1;
  isSubmitting.value = false;
  overrideSeq += 1;
  isOverriding.value = false;
  studyStore.resetSession();
  localError.value = null;
}

async function onDeferTask(): Promise<void> {
  const currentDetail = studyStore.taskDetail;
  if (!currentDetail) {
    return;
  }
  localError.value = null;
  try {
    await studyStore.deferTask(taskId.value, currentDetail.taskGroupId);
    await router.push('/home');
  } catch {
    if (!studyStore.errorMessage) {
      localError.value = t('study.deferFailed');
    }
  }
}

async function onNextTask(): Promise<void> {
  try {
    const queue = await studyStore.fetchTodayQueue();
    const nextItem = [...queue.reviewItems, ...queue.newItems].find(
      (item) => item.taskId !== taskId.value
    );
    if (nextItem) {
      await router.push({ name: 'study', params: { taskId: nextItem.taskId } });
      return;
    }
  } catch {
    // Fall through to Home when the queue cannot be refreshed.
  }
  await router.push('/home');
}

function onMediaActive(active: boolean): void {
  timerEngine?.setMediaActive(active);
}

function onSaveDraft(): void {
  if (studyStore.sessionStatus === 'submitting' || isSubmitting.value) {
    return;
  }
  studyStore.rotateIdempotencyKey();
}

function onSelfCheck(): void {
  // Self-check flow is deferred to a later iteration.
}

function goHome(): void {
  void router.push('/home');
}

watch(taskId, (nextTaskId, prevTaskId) => {
  if (!nextTaskId || nextTaskId === prevTaskId) {
    return;
  }
  void loadDetail(nextTaskId);
});

onMounted(() => {
  void loadDetail(taskId.value);
});

onBeforeUnmount(() => {
  isUnmounted = true;
  stopTimerEngine();
});
</script>

<template>
  <div>
    <div
      v-if="isLoading"
      class="flex flex-col items-center justify-center gap-3 rounded-2xl border border-slate-200/80 bg-white px-4 py-12 text-center shadow-sm"
      role="status"
      aria-busy="true"
    >
      <span
        class="h-6 w-6 animate-spin rounded-full border-2 border-indigo-200 border-t-indigo-600"
        aria-hidden="true"
      />
      <p class="text-xs text-slate-600">{{ t('study.loading') }}</p>
    </div>

    <section
      v-else-if="loadError"
      class="space-y-3 rounded-2xl border border-rose-200 bg-rose-50 p-4 shadow-sm"
      role="alert"
    >
      <p class="text-sm text-rose-700">{{ loadError }}</p>
      <button
        type="button"
        class="inline-flex h-10 w-full items-center justify-center rounded-xl bg-indigo-600 px-4 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
        @click="goHome"
      >
        {{ t('study.backHome') }}
      </button>
    </section>

    <StudyView
      v-else-if="detail"
      :key="detail.taskId"
      :task-title="detail.taskTitle"
      :group-name="detail.taskGroupTitle"
      :prompt-text="detail.promptText"
      :capability-key="detail.capabilityKey"
      :practice-mode="practiceMode"
      :unreadable-indices="studyStore.unreadableIndices"
      :status="displayStatus"
      :grading-result="studyStore.result"
      :submit-error="studyStore.errorMessage || localError"
      @submit-voice="onSubmitVoice"
      @submit-vision="onSubmitVision"
      @save-draft="onSaveDraft"
      @defer-task="onDeferTask"
      @manual-override="onManualOverride"
      @self-check="onSelfCheck"
      @next-task="onNextTask"
      @retry="onRetry"
      @media-active="onMediaActive"
    />
  </div>
</template>
