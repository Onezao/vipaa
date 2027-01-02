<!-- /** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */ -->
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { ApiClientError } from '@/api/client';
import {
  generateTaskStepTts,
  getTaskStepTtsUrl,
  listGroupTasksTtsStatus,
  listTtsVoices,
  type TtsLocale,
  type TtsQuotaSummary,
  type TtsStatus,
  type TtsVoiceItem,
} from '@/api/tts';
import AppDialog from '@/components/ui/AppDialog.vue';
import AppSheet from '@/components/ui/AppSheet.vue';
import {
  useCreatorStore,
  type CapabilityKey,
  type CreatorTaskItem,
  type HotUpdateTaskPayload,
} from '@/stores/creator.store';

const AUDIO_URL_CACHE_TTL_MS = 150_000;
const TTS_POLL_INTERVAL_MS = 3_000;

interface CachedAudioUrl {
  url: string;
  expiresAtMs: number;
}

const route = useRoute();
const router = useRouter();
const { t, te } = useI18n();
const creatorStore = useCreatorStore();

const groupId = computed(() => String(route.params.groupId ?? ''));
const group = computed(() => creatorStore.groups.find((item) => item.id === groupId.value) ?? null);
const tasks = computed(() =>
  creatorStore.activeGroupTasks
    .filter((item) => item.task_group_id === groupId.value && item.status === 'ACTIVE')
    .sort((a, b) => a.sort_order - b.sort_order)
);

const sheetOpen = ref(false);
const editingTask = ref<CreatorTaskItem | null>(null);
const deleteTarget = ref<CreatorTaskItem | null>(null);
const largeDiffOpen = ref(false);
const feedbackError = ref('');

const formTitle = ref('');
const formContent = ref('');
const formCapability = ref<CapabilityKey>('voice_recite');
const formDurationSec = ref(60);

// Audio / TTS state (only active for ANCIENT_POETRY_RECITE / ENGLISH_RECITE)
const ttsLocale = computed<TtsLocale | null>(() => {
  const subCategory = group.value?.sub_category;
  if (subCategory === 'ANCIENT_POETRY_RECITE') {
    return 'zh-CN';
  }
  if (subCategory === 'ENGLISH_RECITE') {
    return 'en-US';
  }
  return null;
});
const isAudioSupported = computed(() => ttsLocale.value !== null);

const toastMessage = ref('');
const toastTone = ref<'success' | 'info' | 'error'>('info');
let toastTimer: ReturnType<typeof setTimeout> | null = null;

function showToast(
  message: string,
  tone: 'success' | 'info' | 'error' = 'info'
): void {
  toastMessage.value = message;
  toastTone.value = tone;
  if (toastTimer !== null) {
    clearTimeout(toastTimer);
  }
  toastTimer = setTimeout(() => {
    toastMessage.value = '';
    toastTimer = null;
  }, 3_500);
}

const voiceSheetOpen = ref(false);
const voiceSheetTask = ref<CreatorTaskItem | null>(null);
const voiceList = ref<TtsVoiceItem[]>([]);
const voiceQuota = ref<TtsQuotaSummary | null>(null);
const voiceLoading = ref(false);
const voiceSubmitting = ref(false);
const voiceError = ref('');
const selectedVoiceCode = ref('');

const playingTaskId = ref<string | null>(null);
const loadingAudioTaskId = ref<string | null>(null);
const audioUrlCache = new Map<string, CachedAudioUrl>();
let sharedAudio: HTMLAudioElement | null = null;
let activeAudioRequestToken = 0;

let pollTimer: ReturnType<typeof setTimeout> | null = null;
let isPollingRequestInFlight = false;
let isComponentUnmounted = false;

const hasGeneratingTask = computed(
  () =>
    isAudioSupported.value &&
    tasks.value.some((task) => getTaskTtsStatus(task) === 'GENERATING')
);

const isSameConfigGuardActive = computed(() => {
  const target = voiceSheetTask.value;
  if (!target || !selectedVoiceCode.value) {
    return false;
  }
  return (
    !target.tts_audio_stale &&
    Boolean(target.has_audio) &&
    Boolean(target.tts_voice_code) &&
    selectedVoiceCode.value === target.tts_voice_code
  );
});

const canConfirmVoiceGenerate = computed(() => {
  if (voiceLoading.value || voiceSubmitting.value) {
    return false;
  }
  if (!selectedVoiceCode.value) {
    return false;
  }
  if (isSameConfigGuardActive.value) {
    return false;
  }
  return true;
});

function getTaskTtsStatus(task: CreatorTaskItem): TtsStatus {
  return task.tts_status ?? 'NONE';
}

function resolveVoiceName(voiceCode: string | null | undefined): string {
  if (!voiceCode) {
    return t('create.audioVoices.UNKNOWN');
  }
  const key = `create.audioVoices.${voiceCode}`;
  return te(key) ? t(key) : t('create.audioVoices.UNKNOWN');
}

function resolveAudioErrorMessage(error: unknown): string {
  if (error instanceof ApiClientError) {
    const key = `create.audioErrors.${error.code}`;
    if (te(key)) {
      return t(key);
    }
    return error.message || t('create.audioErrors.DEFAULT');
  }
  if (error instanceof Error && error.message.length > 0) {
    return error.message;
  }
  return t('create.audioErrors.DEFAULT');
}

function buildAudioCacheKey(task: CreatorTaskItem): string {
  return `${task.id}:${task.step_id ?? ''}:${task.tts_voice_code ?? ''}:${task.tts_audio_duration_ms ?? ''}`;
}

function invalidateTaskAudioCache(taskId: string): void {
  const prefix = `${taskId}:`;
  for (const key of audioUrlCache.keys()) {
    if (key.startsWith(prefix)) {
      audioUrlCache.delete(key);
    }
  }
}

function getFreshCachedAudioUrl(task: CreatorTaskItem): string | null {
  const key = buildAudioCacheKey(task);
  const entry = audioUrlCache.get(key);
  if (!entry) {
    return null;
  }
  if (entry.expiresAtMs <= Date.now()) {
    audioUrlCache.delete(key);
    return null;
  }
  return entry.url;
}

function stopAudioPlayback(): void {
  activeAudioRequestToken += 1;
  loadingAudioTaskId.value = null;
  playingTaskId.value = null;
  if (sharedAudio) {
    sharedAudio.pause();
    sharedAudio.currentTime = 0;
  }
}

function ensureSharedAudio(): HTMLAudioElement {
  if (!sharedAudio) {
    const element = new Audio();
    element.preload = 'none';
    element.addEventListener('ended', () => {
      playingTaskId.value = null;
    });
    element.addEventListener('pause', () => {
      if (element.ended || element.paused) {
        playingTaskId.value = null;
      }
    });
    element.addEventListener('error', () => {
      if (playingTaskId.value !== null) {
        playingTaskId.value = null;
        showToast(t('create.audioPlayFailedToast'), 'error');
      }
    });
    sharedAudio = element;
  }
  return sharedAudio;
}

function handlePlayFailure(err: unknown): void {
  playingTaskId.value = null;
  if (err instanceof DOMException && err.name === 'NotAllowedError') {
    showToast(t('create.audioRetryPlayToast'), 'info');
    return;
  }
  if (
    typeof err === 'object' &&
    err !== null &&
    'name' in err &&
    (err as { name?: unknown }).name === 'NotAllowedError'
  ) {
    showToast(t('create.audioRetryPlayToast'), 'info');
    return;
  }
  showToast(t('create.audioPlayFailedToast'), 'error');
}

async function toggleTaskAudio(task: CreatorTaskItem): Promise<void> {
  if (!task.has_audio || !task.step_id) {
    return;
  }
  if (playingTaskId.value === task.id && sharedAudio && !sharedAudio.paused) {
    stopAudioPlayback();
    return;
  }

  // Always pause any currently playing task audio first
  stopAudioPlayback();
  const requestToken = activeAudioRequestToken;
  const cachedUrl = getFreshCachedAudioUrl(task);

  if (cachedUrl) {
    // Synchronous play inside user gesture handler for iOS Safari
    const audio = ensureSharedAudio();
    if (audio.src !== cachedUrl) {
      audio.src = cachedUrl;
    }
    playingTaskId.value = task.id;
    try {
      const playPromise = audio.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch((playError: unknown) => {
          if (requestToken !== activeAudioRequestToken) {
            return;
          }
          handlePlayFailure(playError);
        });
      }
    } catch (playError) {
      handlePlayFailure(playError);
    }
    return;
  }

  loadingAudioTaskId.value = task.id;
  try {
    const result = await getTaskStepTtsUrl(task.id, task.step_id);
    if (isComponentUnmounted || requestToken !== activeAudioRequestToken) {
      return;
    }
    if (!result.audio_url) {
      showToast(t('create.audioPlayFailedToast'), 'error');
      return;
    }
    audioUrlCache.set(buildAudioCacheKey(task), {
      url: result.audio_url,
      expiresAtMs: Date.now() + AUDIO_URL_CACHE_TTL_MS,
    });
    const audio = ensureSharedAudio();
    audio.src = result.audio_url;
    playingTaskId.value = task.id;
    try {
      await audio.play();
    } catch (playError) {
      if (requestToken !== activeAudioRequestToken) {
        return;
      }
      handlePlayFailure(playError);
    }
  } catch (err) {
    if (requestToken !== activeAudioRequestToken) {
      return;
    }
    showToast(resolveAudioErrorMessage(err), 'error');
  } finally {
    if (loadingAudioTaskId.value === task.id) {
      loadingAudioTaskId.value = null;
    }
  }
}

function patchSingleTaskAudio(
  taskId: string,
  patch: Partial<
    Pick<
      CreatorTaskItem,
      | 'tts_status'
      | 'has_audio'
      | 'tts_voice_code'
      | 'tts_audio_duration_ms'
      | 'tts_audio_stale'
    >
  >
): void {
  creatorStore.activeGroupTasks = creatorStore.activeGroupTasks.map((item) =>
    item.id === taskId ? { ...item, ...patch } : item
  );
}

function stopPolling(): void {
  if (pollTimer !== null) {
    clearTimeout(pollTimer);
    pollTimer = null;
  }
}

function scheduleNextPoll(): void {
  stopPolling();
  if (
    isComponentUnmounted ||
    !hasGeneratingTask.value ||
    (typeof document !== 'undefined' && document.hidden)
  ) {
    return;
  }
  pollTimer = setTimeout(() => {
    void pollTtsStatuses();
  }, TTS_POLL_INTERVAL_MS);
}

async function refreshTtsStatusesOnce(): Promise<void> {
  if (!groupId.value || !isAudioSupported.value || isPollingRequestInFlight) {
    return;
  }
  isPollingRequestInFlight = true;
  try {
    const previousByTaskId = new Map(
      tasks.value.map((task) => [task.id, getTaskTtsStatus(task)])
    );
    const items = await listGroupTasksTtsStatus(groupId.value);
    if (isComponentUnmounted) {
      return;
    }
    creatorStore.patchTasksTtsStatus(items);
    for (const item of items) {
      const prevStatus = previousByTaskId.get(item.task_id);
      if (prevStatus === 'GENERATING' && item.tts_status === 'READY') {
        invalidateTaskAudioCache(item.task_id);
        showToast(t('create.audioGenDoneToast'), 'success');
      } else if (prevStatus === 'GENERATING' && item.tts_status === 'FAILED') {
        showToast(t('create.audioGenFailedToast'), 'error');
      }
    }
  } catch {
    // Keep polling bounded and non-disruptive on transient network errors
  } finally {
    isPollingRequestInFlight = false;
  }
}

async function pollTtsStatuses(): Promise<void> {
  await refreshTtsStatusesOnce();
  scheduleNextPoll();
}

function handleVisibilityChange(): void {
  if (typeof document === 'undefined') {
    return;
  }
  if (document.hidden) {
    stopPolling();
    if (playingTaskId.value !== null) {
      stopAudioPlayback();
    }
    return;
  }
  if (hasGeneratingTask.value) {
    void pollTtsStatuses();
  }
}

async function openVoiceSheet(task: CreatorTaskItem): Promise<void> {
  const locale = ttsLocale.value;
  if (!locale) {
    return;
  }
  if (!task.step_id) {
    showToast(t('create.stepUnavailableHint'), 'error');
    return;
  }
  voiceSheetTask.value = task;
  voiceList.value = [];
  voiceQuota.value = null;
  voiceError.value = '';
  selectedVoiceCode.value = '';
  voiceSheetOpen.value = true;
  voiceLoading.value = true;

  try {
    const result = await listTtsVoices(locale);
    if (!voiceSheetOpen.value || voiceSheetTask.value?.id !== task.id) {
      return;
    }
    voiceList.value = result.voices ?? [];
    voiceQuota.value = result.quota ?? null;
    const defaultVoice =
      voiceList.value.find((voice) => voice.is_default && voice.enabled) ??
      voiceList.value.find((voice) => voice.enabled) ??
      null;
    selectedVoiceCode.value = defaultVoice?.voice_code ?? '';
  } catch (err) {
    if (voiceSheetTask.value?.id === task.id) {
      voiceError.value = resolveAudioErrorMessage(err) || t('create.audioVoiceLoadFailed');
    }
  } finally {
    voiceLoading.value = false;
  }
}

function closeVoiceSheet(): void {
  if (voiceSubmitting.value) {
    return;
  }
  voiceSheetOpen.value = false;
  voiceSheetTask.value = null;
  voiceError.value = '';
}

async function confirmVoiceGenerate(): Promise<void> {
  const target = voiceSheetTask.value;
  if (!target || !target.step_id || !canConfirmVoiceGenerate.value) {
    return;
  }
  voiceError.value = '';
  voiceSubmitting.value = true;
  try {
    const result = await generateTaskStepTts(
      target.id,
      target.step_id,
      selectedVoiceCode.value
    );
    if (result.mode === 'CACHE_HIT') {
      invalidateTaskAudioCache(target.id);
      if (playingTaskId.value === target.id) {
        stopAudioPlayback();
      }
      patchSingleTaskAudio(target.id, {
        tts_status: 'READY',
        has_audio: true,
        tts_voice_code: result.voice_code,
        tts_audio_duration_ms: result.audio_duration_ms,
        tts_audio_stale: false,
      });
      voiceSheetOpen.value = false;
      voiceSheetTask.value = null;
      showToast(t('create.audioPoolMatchedToast'), 'success');
      return;
    }
    patchSingleTaskAudio(target.id, {
      tts_status: 'GENERATING',
      has_audio: result.has_audio,
    });
    voiceSheetOpen.value = false;
    voiceSheetTask.value = null;
    showToast(t('create.audioGenStartedToast'), 'info');
    scheduleNextPoll();
  } catch (err) {
    const message = resolveAudioErrorMessage(err);
    voiceError.value = message;
    if (err instanceof ApiClientError && err.code === 'TTS_GENERATION_IN_PROGRESS') {
      patchSingleTaskAudio(target.id, { tts_status: 'GENERATING' });
      scheduleNextPoll();
    }
  } finally {
    voiceSubmitting.value = false;
  }
}

watch(hasGeneratingTask, (generating) => {
  if (generating) {
    scheduleNextPoll();
  } else {
    stopPolling();
  }
});

const capabilityOptions = computed<Array<{ value: CapabilityKey; label: string }>>(() => [
  { value: 'voice_recite', label: t('create.capabilityVoice') },
  { value: 'vision_dictation', label: t('create.capabilityDictation') },
  { value: 'vision_blanks', label: t('create.capabilityBlanks') },
]);

function openAddSheet(): void {
  editingTask.value = null;
  formTitle.value = '';
  formContent.value = '';
  formCapability.value = 'voice_recite';
  formDurationSec.value = 60;
  feedbackError.value = '';
  sheetOpen.value = true;
}

function extractTaskContent(payload?: Record<string, unknown> | null): string {
  if (!payload) {
    return '';
  }
  if (typeof payload.reference_text === 'string') {
    return payload.reference_text;
  }
  if (typeof payload.prompt === 'string') {
    return payload.prompt;
  }
  return '';
}

function openEditSheet(task: CreatorTaskItem): void {
  editingTask.value = task;
  formTitle.value = task.title;
  formContent.value = extractTaskContent(task.payload);
  formCapability.value = 'voice_recite';
  formDurationSec.value = task.estimated_duration_sec ?? 60;
  feedbackError.value = '';
  sheetOpen.value = true;
}

const editingMissingStepId = computed(
  () => editingTask.value !== null && !editingTask.value.step_id
);

onMounted(async () => {
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibilityChange);
  }
  if (!groupId.value) {
    return;
  }
  feedbackError.value = '';
  try {
    await creatorStore.fetchGroupTasks(groupId.value);
    if (hasGeneratingTask.value) {
      scheduleNextPoll();
    }
  } catch (err) {
    feedbackError.value = err instanceof Error ? err.message : t('create.loadFailed');
  }
});

onBeforeUnmount(() => {
  isComponentUnmounted = true;
  stopPolling();
  stopAudioPlayback();
  if (toastTimer !== null) {
    clearTimeout(toastTimer);
    toastTimer = null;
  }
  if (typeof document !== 'undefined') {
    document.removeEventListener('visibilitychange', handleVisibilityChange);
  }
  if (sharedAudio) {
    sharedAudio.removeAttribute('src');
    sharedAudio.load();
    sharedAudio = null;
  }
  audioUrlCache.clear();
});

function applyTaskUpdate(
  taskId: string,
  title: string,
  nextPayload: Record<string, unknown>
): void {
  const updatedIndex = creatorStore.activeGroupTasks.findIndex(
    (item) => item.id === taskId
  );
  if (updatedIndex === -1) {
    return;
  }
  const current = creatorStore.activeGroupTasks[updatedIndex];
  creatorStore.activeGroupTasks[updatedIndex] = {
    ...current,
    title,
    estimated_duration_sec: formDurationSec.value,
    payload: nextPayload,
    updated_at: new Date().toISOString(),
  };
}

async function submitTaskEdit(confirmLargeDiff: boolean): Promise<boolean> {
  const editing = editingTask.value;
  if (!editing || !groupId.value) {
    return false;
  }
  const title = formTitle.value.trim();
  if (!title) {
    return false;
  }
  const realStepId = editing.step_id;
  if (!realStepId) {
    feedbackError.value = t('create.stepUnavailableHint');
    return false;
  }
  const nextPayload: Record<string, unknown> = {
    ...(editing.payload ?? {}),
    reference_text: formContent.value.trim(),
  };
  const payload: HotUpdateTaskPayload = {
    step_id: realStepId,
    title,
    estimated_duration_sec: formDurationSec.value,
    payload: nextPayload,
  };
  if (confirmLargeDiff) {
    payload.confirm_large_diff = true;
  }
  await creatorStore.updateTask(groupId.value, editing.id, payload);
  applyTaskUpdate(editing.id, title, nextPayload);
  if (isAudioSupported.value) {
    await refreshTtsStatusesOnce();
  }
  return true;
}

function handleSheetClose(): void {
  if (largeDiffOpen.value) {
    return;
  }
  sheetOpen.value = false;
}

async function handleSaveTask(): Promise<void> {
  const title = formTitle.value.trim();
  if (!title || !groupId.value) {
    return;
  }
  feedbackError.value = '';
  try {
    if (editingTask.value) {
      if (!editingTask.value.step_id) {
        feedbackError.value = t('create.stepUnavailableHint');
        return;
      }
      try {
        const saved = await submitTaskEdit(false);
        if (saved) {
          sheetOpen.value = false;
        }
      } catch (err) {
        if (
          err instanceof ApiClientError &&
          err.code === 'LARGE_CONTENT_DIFF_CONFIRM_REQUIRED'
        ) {
          largeDiffOpen.value = true;
          return;
        }
        throw err;
      }
    } else {
      const createdPayload: Record<string, unknown> = {
        reference_text: formContent.value.trim(),
      };
      await creatorStore.batchAppendTasks(groupId.value, [
        {
          title,
          estimated_duration_sec: formDurationSec.value,
          capability_key: formCapability.value,
          payload: createdPayload,
        },
      ]);
      await creatorStore.fetchGroupTasks(groupId.value);
      sheetOpen.value = false;
    }
  } catch (err) {
    feedbackError.value = err instanceof Error ? err.message : t('create.loadFailed');
  }
}

function cancelLargeDiff(): void {
  largeDiffOpen.value = false;
}

async function confirmLargeDiffSave(): Promise<void> {
  if (creatorStore.loading) {
    return;
  }
  feedbackError.value = '';
  if (!groupId.value || !editingTask.value) {
    largeDiffOpen.value = false;
    return;
  }
  try {
    const saved = await submitTaskEdit(true);
    largeDiffOpen.value = false;
    if (saved) {
      sheetOpen.value = false;
    }
  } catch (err) {
    largeDiffOpen.value = false;
    feedbackError.value = err instanceof Error ? err.message : t('create.loadFailed');
  }
}

async function moveTask(index: number, delta: -1 | 1): Promise<void> {
  const targetIndex = index + delta;
  if (targetIndex < 0 || targetIndex >= tasks.value.length) {
    return;
  }
  const reordered = [...tasks.value];
  const [moved] = reordered.splice(index, 1);
  reordered.splice(targetIndex, 0, moved);
  const orderedIds = reordered.map((item) => item.id);
  try {
    await creatorStore.reorderTasks(groupId.value, orderedIds);
    const updatedOrder = new Map(orderedIds.map((id, idx) => [id, idx]));
    creatorStore.activeGroupTasks = creatorStore.activeGroupTasks.map((item) => {
      const nextOrder = updatedOrder.get(item.id);
      return nextOrder !== undefined ? { ...item, sort_order: nextOrder } : item;
    });
  } catch (err) {
    feedbackError.value = err instanceof Error ? err.message : t('create.loadFailed');
  }
}

async function confirmDelete(): Promise<void> {
  if (!deleteTarget.value) {
    return;
  }
  const deletingId = deleteTarget.value.id;
  try {
    await creatorStore.deleteTask(groupId.value, deletingId);
    if (playingTaskId.value === deletingId) {
      stopAudioPlayback();
    }
    invalidateTaskAudioCache(deletingId);
    deleteTarget.value = null;
  } catch (err) {
    feedbackError.value = err instanceof Error ? err.message : t('create.loadFailed');
    deleteTarget.value = null;
  }
}
</script>

<template>
  <div class="space-y-4">
    <!-- Group header & quick links -->
    <section class="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm">
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div class="min-w-0">
          <h2 class="truncate text-base font-semibold text-slate-900">
            {{ group?.title ?? t('create.tasksTitle') }}
          </h2>
          <p class="mt-0.5 text-xs text-slate-500">
            {{ t('create.taskCount', { count: tasks.length }) }}
          </p>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <button
            type="button"
            class="inline-flex h-8 items-center rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            @click="router.push({ name: 'creator-group-codes', params: { groupId } })"
          >
            {{ t('create.manageCodes') }}
          </button>
          <button
            type="button"
            class="inline-flex h-8 items-center rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            @click="router.push({ name: 'creator-group-preview', params: { groupId } })"
          >
            {{ t('create.previewGroup') }}
          </button>
          <button
            type="button"
            class="inline-flex h-8 items-center rounded-lg bg-indigo-600 px-2.5 text-xs font-semibold text-white transition hover:bg-indigo-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            @click="openAddSheet"
          >
            {{ t('create.addTask') }}
          </button>
        </div>
      </div>
    </section>

    <p
      v-if="feedbackError && !sheetOpen"
      class="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700"
      role="alert"
    >
      {{ feedbackError }}
    </p>

    <div
      v-if="toastMessage"
      role="status"
      aria-live="polite"
      class="rounded-xl border px-3.5 py-2.5 text-xs font-medium shadow-sm transition"
      :class="
        toastTone === 'success'
          ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
          : toastTone === 'error'
            ? 'border-rose-200 bg-rose-50 text-rose-700'
            : 'border-indigo-200 bg-indigo-50 text-indigo-800'
      "
    >
      {{ toastMessage }}
    </div>

    <!-- Task list -->
    <section
      v-if="tasks.length === 0"
      class="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center shadow-sm"
    >
      <p class="text-xs leading-relaxed text-slate-500">{{ t('create.emptyTasks') }}</p>
      <button
        type="button"
        class="mt-4 inline-flex h-9 items-center justify-center rounded-xl bg-indigo-600 px-4 text-xs font-semibold text-white transition hover:bg-indigo-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
        @click="openAddSheet"
      >
        {{ t('create.addTask') }}
      </button>
    </section>

    <ul v-else class="space-y-2.5">
      <li
        v-for="(task, index) in tasks"
        :key="task.id"
        class="rounded-2xl border p-3.5 shadow-sm"
        :class="
          isAudioSupported && getTaskTtsStatus(task) === 'FAILED'
            ? 'border-rose-200 border-l-4 border-l-rose-600 bg-rose-50/80'
            : isAudioSupported && task.tts_audio_stale
              ? 'border-amber-300 bg-amber-50/50'
              : 'border-slate-200/80 bg-white'
        "
      >
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0">
            <div class="flex items-center gap-1.5">
              <p class="truncate text-sm font-semibold text-slate-900">
                {{ index + 1 }}. {{ task.title }}
              </p>
              <button
                v-if="isAudioSupported && task.has_audio"
                type="button"
                class="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                :class="
                  playingTaskId === task.id
                    ? 'border-indigo-600 bg-indigo-600 text-white'
                    : 'border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100'
                "
                :aria-label="
                  playingTaskId === task.id
                    ? t('create.audioPauseAria')
                    : t('create.audioPlayAria')
                "
                :disabled="loadingAudioTaskId === task.id"
                @click="toggleTaskAudio(task)"
              >
                <svg
                  v-if="loadingAudioTaskId === task.id"
                  class="h-3.5 w-3.5 animate-spin"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  aria-hidden="true"
                >
                  <circle cx="12" cy="12" r="9" class="opacity-25" />
                  <path d="M21 12a9 9 0 0 0-9-9" class="opacity-90" />
                </svg>
                <svg
                  v-else-if="playingTaskId === task.id"
                  class="h-3.5 w-3.5 animate-pulse"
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
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                  <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                  <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
                </svg>
              </button>
              <span
                v-if="isAudioSupported && playingTaskId === task.id"
                class="text-[11px] font-medium text-indigo-700"
              >
                {{ t('create.audioPlayingLabel') }}
              </span>
            </div>
            <p v-if="task.estimated_duration_sec" class="mt-0.5 text-xs text-slate-500 tabular-nums">
              {{ t('create.previewDuration', { seconds: task.estimated_duration_sec }) }}
            </p>
            <p
              v-if="isAudioSupported && task.tts_audio_stale && getTaskTtsStatus(task) === 'READY'"
              class="mt-1 inline-flex items-center gap-1 rounded-lg bg-amber-100/80 px-2 py-0.5 text-[11px] font-medium text-amber-800"
            >
              {{ t('create.audioStaleTip') }}
            </p>
            <p
              v-else-if="isAudioSupported && getTaskTtsStatus(task) === 'FAILED'"
              class="mt-1 inline-flex flex-wrap items-center gap-1.5 text-[11px] font-medium text-rose-700"
            >
              <span>{{ t('create.audioFailed') }}</span>
              <span v-if="task.has_audio" class="text-slate-600">
                · {{ t('create.audioOldAvailable') }}
              </span>
            </p>
            <p
              v-else-if="isAudioSupported && getTaskTtsStatus(task) === 'GENERATING' && task.has_audio"
              class="mt-1 text-[11px] text-slate-600"
            >
              {{ t('create.audioOldAvailable') }}
            </p>
          </div>

          <div class="flex shrink-0 items-center gap-1">
            <button
              type="button"
              :disabled="index === 0"
              class="inline-flex h-7 items-center rounded-lg border border-slate-200 px-2 text-xs text-slate-600 transition hover:bg-slate-50 disabled:opacity-40"
              :aria-label="t('create.moveUp')"
              @click="moveTask(index, -1)"
            >
              {{ t('create.moveUp') }}
            </button>
            <button
              type="button"
              :disabled="index === tasks.length - 1"
              class="inline-flex h-7 items-center rounded-lg border border-slate-200 px-2 text-xs text-slate-600 transition hover:bg-slate-50 disabled:opacity-40"
              :aria-label="t('create.moveDown')"
              @click="moveTask(index, 1)"
            >
              {{ t('create.moveDown') }}
            </button>
          </div>
        </div>

        <div class="mt-3 flex flex-wrap items-center justify-end gap-2 border-t border-slate-100 pt-2.5">
          <template v-if="isAudioSupported">
            <button
              v-if="getTaskTtsStatus(task) === 'GENERATING'"
              type="button"
              disabled
              class="inline-flex h-7 items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-100 px-2.5 text-xs font-medium text-slate-500"
            >
              <svg
                class="h-3 w-3 animate-spin"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                aria-hidden="true"
              >
                <circle cx="12" cy="12" r="9" class="opacity-25" />
                <path d="M21 12a9 9 0 0 0-9-9" class="opacity-90" />
              </svg>
              {{ t('create.audioGenerating') }}
            </button>
            <button
              v-else-if="getTaskTtsStatus(task) === 'FAILED'"
              type="button"
              class="inline-flex h-7 items-center rounded-lg border border-rose-300 bg-white px-2.5 text-xs font-medium text-rose-700 transition hover:bg-rose-50"
              @click="openVoiceSheet(task)"
            >
              {{ t('create.audioRetryBtn') }}
            </button>
            <button
              v-else-if="getTaskTtsStatus(task) === 'READY'"
              type="button"
              class="inline-flex h-7 items-center rounded-lg px-2.5 text-xs font-medium transition"
              :class="
                task.tts_audio_stale
                  ? 'border border-amber-300 bg-white text-amber-800 hover:bg-amber-50'
                  : 'border border-indigo-200 bg-indigo-50/70 text-indigo-700 hover:bg-indigo-100'
              "
              @click="openVoiceSheet(task)"
            >
              {{ t('create.audioRegenBtn') }}
            </button>
            <button
              v-else
              type="button"
              class="inline-flex h-7 items-center rounded-lg border border-indigo-200 bg-indigo-50/70 px-2.5 text-xs font-medium text-indigo-700 transition hover:bg-indigo-100"
              @click="openVoiceSheet(task)"
            >
              {{ t('create.audioGenBtn') }}
            </button>
          </template>
          <button
            type="button"
            class="inline-flex h-7 items-center rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            @click="openEditSheet(task)"
          >
            {{ t('create.editTask') }}
          </button>
          <button
            type="button"
            class="inline-flex h-7 items-center rounded-lg border border-rose-200 bg-white px-2.5 text-xs font-medium text-rose-600 hover:bg-rose-50"
            @click="deleteTarget = task"
          >
            {{ t('create.deleteTask') }}
          </button>
        </div>
      </li>
    </ul>

    <!-- Add / Edit task sheet -->
    <AppSheet
      :open="sheetOpen"
      :title="editingTask ? t('create.editTask') : t('create.addTask')"
      @close="handleSheetClose"
    >
      <form class="space-y-4" @submit.prevent="handleSaveTask">
        <div class="space-y-1.5">
          <label class="block text-xs font-semibold text-slate-700">
            {{ t('create.taskTitleLabel') }}
          </label>
          <input
            v-model="formTitle"
            type="text"
            required
            :placeholder="t('create.taskTitlePlaceholder')"
            class="h-10 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-100"
          />
        </div>

        <div v-if="!editingTask" class="space-y-1.5">
          <span class="block text-xs font-semibold text-slate-700">
            {{ t('create.taskCapabilityLabel') }}
          </span>
          <div class="flex flex-wrap gap-2">
            <button
              v-for="option in capabilityOptions"
              :key="option.value"
              type="button"
              class="inline-flex h-8 items-center rounded-full border px-3 text-xs font-medium transition"
              :class="
                formCapability === option.value
                  ? 'border-indigo-600 bg-indigo-50 text-indigo-700'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              "
              @click="formCapability = option.value"
            >
              {{ option.label }}
            </button>
          </div>
        </div>

        <div class="space-y-1.5">
          <label class="block text-xs font-semibold text-slate-700">
            {{ t('create.taskContentLabel') }}
          </label>
          <textarea
            v-model="formContent"
            rows="3"
            :placeholder="t('create.taskContentPlaceholder')"
            class="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-100"
          />
        </div>

        <div class="space-y-1.5">
          <label class="block text-xs font-semibold text-slate-700">
            {{ t('create.taskDurationLabel') }}
          </label>
          <input
            v-model.number="formDurationSec"
            type="number"
            min="10"
            max="3600"
            class="h-10 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 tabular-nums focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-100"
          />
        </div>

        <p
          v-if="editingMissingStepId"
          class="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800"
        >
          {{ t('create.stepUnavailableHint') }}
        </p>

        <p
          v-if="feedbackError"
          class="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700"
          role="alert"
        >
          {{ feedbackError }}
        </p>

        <button
          type="submit"
          :disabled="creatorStore.loading || editingMissingStepId"
          class="inline-flex h-10 w-full items-center justify-center rounded-xl bg-indigo-600 text-sm font-semibold text-white transition hover:bg-indigo-700 disabled:opacity-50"
        >
          {{ t('create.saveTask') }}
        </button>
      </form>
    </AppSheet>

    <!-- Delete confirmation dialog -->
    <AppDialog
      :open="deleteTarget !== null"
      :title="t('create.deleteTaskTitle')"
      @close="deleteTarget = null"
    >
      <p class="text-sm text-slate-600">{{ t('create.deleteTaskDesc') }}</p>
      <template #footer>
        <button
          type="button"
          class="inline-flex h-9 items-center rounded-xl border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          @click="deleteTarget = null"
        >
          {{ t('me.cancelAction') }}
        </button>
        <button
          type="button"
          class="inline-flex h-9 items-center rounded-xl bg-rose-600 px-3.5 text-xs font-semibold text-white hover:bg-rose-700"
          @click="confirmDelete"
        >
          {{ t('create.deleteTaskConfirm') }}
        </button>
      </template>
    </AppDialog>

    <!-- Voice picker sheet -->
    <AppSheet
      :open="voiceSheetOpen"
      :title="t('create.audioVoicePickerTitle')"
      @close="closeVoiceSheet"
    >
      <div class="space-y-4">
        <p class="text-xs leading-relaxed text-slate-600">
          {{ t('create.audioVoicePickerHint') }}
        </p>

        <div
          v-if="voiceQuota"
          class="rounded-xl border px-3 py-2 text-xs font-medium"
          :class="
            voiceQuota.remaining_count > 0
              ? 'border-indigo-100 bg-indigo-50/70 text-indigo-800'
              : 'border-amber-200 bg-amber-50 text-amber-800'
          "
        >
          {{
            voiceQuota.remaining_count > 0
              ? t('create.audioQuotaLabel', {
                  remaining: voiceQuota.remaining_count,
                  limit: voiceQuota.daily_limit,
                })
              : t('create.audioQuotaEmpty')
          }}
        </div>

        <div v-if="voiceLoading" class="space-y-2 py-2" aria-busy="true">
          <div class="h-12 animate-pulse rounded-xl bg-slate-100" />
          <div class="h-12 animate-pulse rounded-xl bg-slate-100" />
        </div>

        <div
          v-else-if="voiceList.length === 0 && !voiceError"
          class="rounded-xl border border-dashed border-slate-300 bg-slate-50 px-3 py-5 text-center text-xs text-slate-500"
        >
          {{ t('create.audioVoiceEmpty') }}
        </div>

        <ul v-else class="space-y-2">
          <li v-for="voice in voiceList" :key="voice.voice_code">
            <button
              type="button"
              :disabled="!voice.enabled"
              class="flex w-full items-center justify-between rounded-xl border px-3.5 py-3 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
              :class="
                selectedVoiceCode === voice.voice_code
                  ? 'border-indigo-500 bg-indigo-50/60 text-indigo-900'
                  : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-50'
              "
              @click="selectedVoiceCode = voice.voice_code"
            >
              <span class="flex items-center gap-2 text-sm font-medium">
                <span>{{ resolveVoiceName(voice.voice_code) }}</span>
                <span
                  v-if="voice.is_default"
                  class="rounded-full bg-indigo-100 px-2 py-0.5 text-[11px] font-medium text-indigo-700"
                >
                  {{ t('create.audioVoiceDefaultTag') }}
                </span>
                <span
                  v-if="!voice.enabled"
                  class="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-500"
                >
                  {{ t('create.audioVoiceDisabledTag') }}
                </span>
              </span>
              <span
                class="flex h-4 w-4 shrink-0 items-center justify-center rounded-full border"
                :class="
                  selectedVoiceCode === voice.voice_code
                    ? 'border-indigo-600 bg-indigo-600'
                    : 'border-slate-300 bg-white'
                "
                aria-hidden="true"
              >
                <span
                  v-if="selectedVoiceCode === voice.voice_code"
                  class="h-1.5 w-1.5 rounded-full bg-white"
                />
              </span>
            </button>
          </li>
        </ul>

        <p
          v-if="isSameConfigGuardActive"
          class="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800"
        >
          {{ t('create.audioSameConfigTip') }}
        </p>

        <p
          v-if="voiceError"
          class="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700"
          role="alert"
        >
          {{ voiceError }}
        </p>

        <button
          type="button"
          :disabled="!canConfirmVoiceGenerate"
          class="inline-flex h-10 w-full items-center justify-center rounded-xl bg-indigo-600 text-sm font-semibold text-white transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
          @click="confirmVoiceGenerate"
        >
          {{
            voiceSubmitting
              ? t('create.audioVoiceSubmitting')
              : t('create.audioVoiceConfirm')
          }}
        </button>
      </div>
    </AppSheet>

    <!-- Large content change confirmation dialog -->
    <AppDialog
      :open="largeDiffOpen"
      :title="t('create.largeDiffTitle')"
      @close="cancelLargeDiff"
    >
      <p class="text-sm leading-relaxed text-slate-600">{{ t('create.largeDiffDesc') }}</p>
      <template #footer>
        <button
          type="button"
          class="inline-flex h-9 items-center rounded-xl border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          @click="cancelLargeDiff"
        >
          {{ t('me.cancelAction') }}
        </button>
        <button
          type="button"
          :disabled="creatorStore.loading"
          class="inline-flex h-9 items-center rounded-xl bg-indigo-600 px-3.5 text-xs font-semibold text-white transition hover:bg-indigo-700 disabled:opacity-50"
          @click="confirmLargeDiffSave"
        >
          {{ t('create.largeDiffConfirm') }}
        </button>
      </template>
    </AppDialog>
  </div>
</template>
