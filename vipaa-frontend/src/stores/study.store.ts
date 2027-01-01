/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ref } from 'vue';
import { defineStore } from 'pinia';
import { ApiClientError } from '@/api/client';
import { StudyTimerEngine } from '@/composables/useStudyTimer';
import { i18n, resolveErrorMessage } from '@/i18n';
import {
  normalizeUploadContentType,
  resolveAudioUploadMimeType,
} from '@/utils/mediaPreprocessor';
import { getVipaaApiClient } from './apiClient';

export { normalizeUploadContentType };

export type StudyCategory = 'SPACED_REPETITION' | 'ONE_TIME';
export type StudyBucket = 'REVIEW' | 'NEW';
export type StudyCapabilityKey = 'voice_recite' | 'vision_dictation' | 'vision_blanks';
export type StudyPracticeMode = 'PLANNED' | 'FREE';
export type StudyLocale = 'zh-CN' | 'en-US';
export type StudySessionStatus = 'idle' | 'submitting' | 'graded' | 'manual_overridden';
export type StudyDiffStatus = 'match' | 'wrong' | 'missing' | 'extra';

export type StudyProgressOutcome =
  | 'ONE_TIME_MASTERED'
  | 'FIRST_LEARN_DONE'
  | 'NOT_PASSED_RETRY'
  | 'ADVANCED_NEXT_ROUND'
  | 'MASTERED'
  | 'CONSOLIDATED_ROLLBACK'
  | 'FREE_PRACTICE_RECORDED'
  | 'MASTERED_FREE_PRACTICE';

export interface TodayQueueItem {
  taskId: string;
  taskGroupId: string;
  taskGroupTitle: string;
  category: StudyCategory;
  title: string;
  sortOrder: number;
  bucket: StudyBucket;
  completedReviewRounds: number;
  nextDueDate: string | null;
  isPinned: boolean;
  isDeferredToTail: boolean;
}

export interface TodayQueue {
  studyDate: string;
  reviewItems: TodayQueueItem[];
  newItems: TodayQueueItem[];
  completedCount: number;
  totalCount: number;
  overflowReviewCount: number;
  canExtraBatch: boolean;
  allPlannedCleared: boolean;
  effectiveStudySec: number;
  dailyNewLimit: number;
  dailyReviewLimit: number;
  extraReviewSlots: number;
  extraNewSlots: number;
  totalDueReviewCount: number;
  totalUnstartedNewCount: number;
  addedReviewCount?: number;
  addedNewCount?: number;
}

export interface StudyTaskDetail {
  taskId: string;
  taskGroupId: string;
  taskGroupTitle: string;
  taskTitle: string;
  category: StudyCategory;
  capabilityKey: StudyCapabilityKey;
  stepId: string;
  stepOrder: number;
  promptText: string;
}

export interface StatsOverviewHeatmapCell {
  date: string;
  effective_study_sec: number;
  attempt_count: number;
  all_planned_cleared: boolean;
  heatmap_level: 0 | 1 | 2 | 3;
}

export interface StatsOverview14 {
  today: string;
  current_streak_days: number;
  today_effective_study_sec: number;
  heatmap: StatsOverviewHeatmapCell[];
}

export type StudyDiffKind = 'replace' | 'delete' | 'insert' | 'match';

export interface StudyGradingDiffItem {
  label: string;
  status: StudyDiffStatus;
  kind?: StudyDiffKind;
  expected?: string;
  actual?: string;
  expectedPinyin?: string;
  actualPinyin?: string;
  accentHint?: boolean;
  toleranceType?: string | null;
}

export interface StudyHandwritingAssessment {
  grade?: string;
  clarity?: number;
  neatness?: number;
  alignment?: number;
}

export interface StudyGradingResult {
  attemptId: string;
  status: 'PASSED' | 'FAILED';
  score: number;
  passed: boolean;
  summary?: string;
  note?: string;
  items: StudyGradingDiffItem[];
  rawResult: Record<string, unknown>;
  progressOutcome: StudyProgressOutcome | null;
  nextDueDate: string | null;
  nextIntervalDays: number | null;
  canRestartReview: boolean;
  handwriting?: StudyHandwritingAssessment;
  comment?: string;
  noSpeechDetected?: boolean;
  transcript?: string;
}

export interface GradingProgressOutcome {
  outcome?: string;
  nextDueDate?: string | null;
  nextIntervalDays?: number | null;
  countsTowardPlan?: boolean;
  planBucket?: string | null;
  canRestartReview?: boolean;
}

export interface GradingApiResponse {
  attemptId: string;
  status: 'PASSED' | 'FAILED';
  score: number;
  passed: boolean;
  hasMistakes: boolean;
  wrongItems: Array<Record<string, unknown>>;
  rawResult: Record<string, unknown>;
  consumptionAmount?: number;
  progress?: {
    progressOutcome?: GradingProgressOutcome;
  };
}

export interface PresignUploadResponse {
  media_key: string;
  upload_url: string;
  expires_in_sec?: number;
  placeholder_id?: string | null;
}

export interface SubmitVoiceCheckInput {
  taskId: string;
  stepId: string;
  practiceMode: StudyPracticeMode;
  locale: StudyLocale;
  audioBlob: Blob;
}

export interface SubmitVisionCheckInput {
  taskId: string;
  stepId: string;
  capabilityKey: 'vision_dictation' | 'vision_blanks';
  practiceMode: StudyPracticeMode;
  locale: StudyLocale;
  photos: Blob[];
}

const MAX_AUDIO_BYTES = 10 * 1024 * 1024;
const MAX_PHOTO_BYTES = 4 * 1024 * 1024;
const MIN_PHOTO_COUNT = 1;
const MAX_PHOTO_COUNT = 3;

const PROGRESS_OUTCOMES: readonly StudyProgressOutcome[] = [
  'ONE_TIME_MASTERED',
  'FIRST_LEARN_DONE',
  'NOT_PASSED_RETRY',
  'ADVANCED_NEXT_ROUND',
  'MASTERED',
  'CONSOLIDATED_ROLLBACK',
  'FREE_PRACTICE_RECORDED',
  'MASTERED_FREE_PRACTICE',
];

export async function uploadBlobToPresignedUrl(
  uploadUrl: string,
  blob: Blob,
  contentType: string,
  fetchImpl?: typeof fetch
): Promise<void> {
  const doFetch: typeof fetch =
    fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  const response = await doFetch(uploadUrl, {
    method: 'PUT',
    body: blob,
    headers: { 'Content-Type': contentType },
    credentials: 'omit',
    mode: 'cors',
  });
  if (!response.ok) {
    throw new Error('MEDIA_UPLOAD_FAILED');
  }
}

export function generateIdempotencyKey(): string {
  if (
    typeof globalThis.crypto !== 'undefined' &&
    typeof globalThis.crypto.randomUUID === 'function'
  ) {
    return globalThis.crypto.randomUUID();
  }
  const timestamp = Date.now().toString(36);
  const randomBytes = new Uint8Array(8);
  if (
    typeof globalThis.crypto !== 'undefined' &&
    typeof globalThis.crypto.getRandomValues === 'function'
  ) {
    globalThis.crypto.getRandomValues(randomBytes);
  } else {
    for (let i = 0; i < randomBytes.length; i += 1) {
      randomBytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const randomHex = Array.from(randomBytes, (byte) =>
    byte.toString(16).padStart(2, '0')
  ).join('');
  return `idem_${timestamp}_${randomHex}`;
}

function isStudyProgressOutcome(value: unknown): value is StudyProgressOutcome {
  return (
    typeof value === 'string' &&
    (PROGRESS_OUTCOMES as readonly string[]).includes(value)
  );
}

const VOICE_OP_MAPPING: Record<string, { status: StudyDiffStatus; kind: StudyDiffKind }> = {
  EQUAL: { status: 'match', kind: 'match' },
  MATCH: { status: 'match', kind: 'match' },
  REPLACE: { status: 'wrong', kind: 'replace' },
  WRONG: { status: 'wrong', kind: 'replace' },
  DELETE: { status: 'missing', kind: 'delete' },
  MISSING: { status: 'missing', kind: 'delete' },
  INSERT: { status: 'extra', kind: 'insert' },
  EXTRA: { status: 'extra', kind: 'insert' },
};

function readOptionalString(
  record: Record<string, unknown>,
  keys: readonly string[]
): string | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string') {
      return value;
    }
  }
  return undefined;
}

function readOptionalToleranceType(
  record: Record<string, unknown>
): string | null | undefined {
  for (const key of ['toleranceType', 'tolerance_type'] as const) {
    if (!(key in record)) {
      continue;
    }
    const value = record[key];
    if (typeof value === 'string') {
      return value;
    }
    if (value === null) {
      return null;
    }
  }
  return undefined;
}

function readOptionalAccentHint(record: Record<string, unknown>): boolean | undefined {
  if (record.accentHint === true || record.accent_hint === true) {
    return true;
  }
  if (typeof record.accentHint === 'boolean' || typeof record.accent_hint === 'boolean') {
    return false;
  }
  return undefined;
}

function collectVoiceOps(rawResult: Record<string, unknown>): unknown[] {
  const ops = rawResult.ops;
  if (Array.isArray(ops) && ops.length > 0) {
    return ops;
  }
  const details = rawResult.details;
  if (Array.isArray(details)) {
    return details;
  }
  return Array.isArray(ops) ? ops : [];
}

function parseVoiceDiffItems(rawResult: Record<string, unknown>): StudyGradingDiffItem[] {
  const ops = collectVoiceOps(rawResult);
  const items: StudyGradingDiffItem[] = [];
  for (const op of ops) {
    if (!op || typeof op !== 'object') {
      continue;
    }
    const record = op as Record<string, unknown>;
    const rawTypeSource =
      typeof record.type === 'string'
        ? record.type
        : typeof record.status === 'string'
          ? record.status
          : '';
    const rawType = rawTypeSource.toUpperCase();
    const mapping = VOICE_OP_MAPPING[rawType];
    if (!mapping) {
      continue;
    }
    const expected = readOptionalString(record, ['expected', 'expected_token', 'expectedToken']);
    const actual = readOptionalString(record, ['actual', 'actual_token', 'actualToken']);
    const expectedPinyin = readOptionalString(record, [
      'expectedPinyin',
      'expected_pinyin',
      'expected_phonetic',
    ]);
    const actualPinyin = readOptionalString(record, [
      'actualPinyin',
      'actual_pinyin',
      'actual_phonetic',
    ]);
    const accentHint = readOptionalAccentHint(record);
    const toleranceType = readOptionalToleranceType(record);
    items.push({
      label: expected ?? actual ?? '',
      status: mapping.status,
      kind: mapping.kind,
      ...(expected !== undefined ? { expected } : {}),
      ...(actual !== undefined ? { actual } : {}),
      ...(expectedPinyin !== undefined ? { expectedPinyin } : {}),
      ...(actualPinyin !== undefined ? { actualPinyin } : {}),
      ...(accentHint !== undefined ? { accentHint } : {}),
      ...(toleranceType !== undefined ? { toleranceType } : {}),
    });
  }
  return items;
}

function readNonEmptyString(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  return typeof value === 'string' && value.trim().length > 0 ? value : undefined;
}

function resolveVoiceTranscript(rawResult: Record<string, unknown>): string | undefined {
  return (
    readNonEmptyString(rawResult, 'transcription') ??
    readNonEmptyString(rawResult, 'transcript')
  );
}

function parseVisionDiffItems(rawResult: Record<string, unknown>): StudyGradingDiffItem[] {
  const rawItems = rawResult.items;
  if (!Array.isArray(rawItems)) {
    return [];
  }
  const items: StudyGradingDiffItem[] = [];
  for (const rawItem of rawItems) {
    if (!rawItem || typeof rawItem !== 'object') {
      continue;
    }
    const record = rawItem as Record<string, unknown>;
    const expected =
      record.expected === undefined || record.expected === null
        ? ''
        : String(record.expected);
    const recognized =
      typeof record.recognized === 'string'
        ? record.recognized
        : record.recognized === undefined || record.recognized === null
          ? ''
          : String(record.recognized);
    if (record.isCorrect === true) {
      items.push({ label: expected, status: 'match' });
    } else if (recognized.trim().length === 0) {
      items.push({ label: expected, status: 'missing' });
    } else {
      items.push({ label: `${expected}→${recognized}`, status: 'wrong' });
    }
  }
  return items;
}

function parseHandwriting(
  rawResult: Record<string, unknown>
): StudyHandwritingAssessment | undefined {
  const source = rawResult.handwriting;
  if (!source || typeof source !== 'object') {
    return undefined;
  }
  const record = source as Record<string, unknown>;
  const handwriting: StudyHandwritingAssessment = {};
  if (typeof record.overallGrade === 'string') {
    handwriting.grade = record.overallGrade;
  }
  if (typeof record.clarity === 'number') {
    handwriting.clarity = record.clarity;
  }
  if (typeof record.neatness === 'number') {
    handwriting.neatness = record.neatness;
  }
  if (typeof record.alignment === 'number') {
    handwriting.alignment = record.alignment;
  }
  return handwriting;
}

export function mapGradingResponse(
  body: GradingApiResponse,
  capabilityKey: StudyCapabilityKey
): StudyGradingResult {
  const rawResult: Record<string, unknown> =
    body.rawResult && typeof body.rawResult === 'object' ? body.rawResult : {};
  const progressOutcomeRaw = body.progress?.progressOutcome;
  const progressOutcome = isStudyProgressOutcome(progressOutcomeRaw?.outcome)
    ? progressOutcomeRaw.outcome
    : null;
  const nextDueDate =
    typeof progressOutcomeRaw?.nextDueDate === 'string'
      ? progressOutcomeRaw.nextDueDate
      : null;
  const nextIntervalDays =
    typeof progressOutcomeRaw?.nextIntervalDays === 'number'
      ? progressOutcomeRaw.nextIntervalDays
      : null;
  const canRestartReview = progressOutcomeRaw?.canRestartReview === true;
  const isVoice = capabilityKey === 'voice_recite';
  const items = isVoice
    ? parseVoiceDiffItems(rawResult)
    : parseVisionDiffItems(rawResult);
  const transcript = isVoice ? resolveVoiceTranscript(rawResult) : undefined;
  const handwriting = parseHandwriting(rawResult);
  const comment =
    typeof rawResult.comment === 'string' ? rawResult.comment : undefined;

  return {
    attemptId: body.attemptId,
    status: body.status,
    score: body.score,
    passed: body.passed,
    summary: '',
    items,
    rawResult,
    progressOutcome,
    nextDueDate,
    nextIntervalDays,
    canRestartReview,
    ...(isVoice ? { noSpeechDetected: rawResult.noSpeechDetected === true } : {}),
    ...(transcript !== undefined ? { transcript } : {}),
    ...(handwriting ? { handwriting } : {}),
    ...(comment !== undefined ? { comment } : {}),
  };
}

export function resolveUploadErrorMessage(error: unknown): string {
  if (error instanceof ApiClientError && error.code) {
    return resolveErrorMessage(error.code);
  }
  if (error instanceof Error && error.message.length > 0) {
    const code = error.message;
    if (i18n.global.te(`errors.${code}`)) {
      return resolveErrorMessage(code);
    }
  }
  return resolveErrorMessage('UNKNOWN');
}

function isBlurryError(error: unknown): boolean {
  return (
    error instanceof ApiClientError &&
    error.status === 422 &&
    error.code === 'IMAGE_UNREADABLE_BLURRY'
  );
}

function extractUnreadableIndices(details: unknown): number[] {
  if (!details || typeof details !== 'object') {
    return [];
  }
  const root = details as Record<string, unknown>;
  const errorField = root.error;
  const container =
    errorField && typeof errorField === 'object'
      ? (errorField as Record<string, unknown>)
      : root;
  const nested = container.details;
  const target =
    nested && typeof nested === 'object' ? (nested as Record<string, unknown>) : container;
  const indices = target.unreadableIndices;
  if (!Array.isArray(indices)) {
    return [];
  }
  return indices.filter(
    (value): value is number => typeof value === 'number' && Number.isInteger(value)
  );
}

function createLocalValidationError(code: string): Error {
  return new Error(code);
}

export const useStudyStore = defineStore('study', () => {
  const todayQueue = ref<TodayQueue | null>(null);
  const overview = ref<StatsOverview14 | null>(null);
  const taskDetail = ref<StudyTaskDetail | null>(null);
  const sessionStatus = ref<StudySessionStatus>('idle');
  const result = ref<StudyGradingResult | null>(null);
  const errorMessage = ref<string | null>(null);
  const unreadableIndices = ref<number[]>([]);
  const loading = ref(false);
  const error = ref<string | null>(null);
  const accountId = ref<string | null>(null);

  // Non-reactive, bound to one immutable media payload until reset/rotation.
  let idempotencyKey = '';
  let sessionGeneration = 0;
  let manualOverrideGeneration: number | null = null;

  function getIdempotencyKey(): string {
    return idempotencyKey;
  }

  function rotateIdempotencyKey(): void {
    if (sessionStatus.value === 'submitting') {
      return;
    }
    idempotencyKey = generateIdempotencyKey();
  }

  async function fetchTodayQueue(): Promise<TodayQueue> {
    loading.value = true;
    error.value = null;
    try {
      const api = getVipaaApiClient();
      const queue = await api.get<TodayQueue>('/api/vipaa/v1/study/today-queue');
      todayQueue.value = queue;
      return queue;
    } catch (caughtError) {
      error.value = resolveUploadErrorMessage(caughtError);
      throw caughtError;
    } finally {
      loading.value = false;
    }
  }

  async function fetchHomeDashboard(): Promise<void> {
    loading.value = true;
    error.value = null;
    try {
      const api = getVipaaApiClient();
      const [, stats] = await Promise.all([
        fetchTodayQueue(),
        api.get<StatsOverview14>('/api/vipaa/v1/stats/overview', {
          query: { days: '14' },
        }),
      ]);
      overview.value = stats;
    } catch (caughtError) {
      error.value = resolveUploadErrorMessage(caughtError);
    } finally {
      loading.value = false;
    }
    await flushPendingHeartbeats();
  }

  async function fetchTaskDetail(taskId: string): Promise<StudyTaskDetail> {
    sessionGeneration += 1;
    const generation = sessionGeneration;
    loading.value = true;
    error.value = null;
    try {
      const api = getVipaaApiClient();
      const detail = await api.get<StudyTaskDetail>(
        `/api/vipaa/v1/study/tasks/${encodeURIComponent(taskId)}`
      );
      if (generation === sessionGeneration) {
        taskDetail.value = detail;
      }
      return detail;
    } catch (caughtError) {
      if (generation === sessionGeneration) {
        error.value = resolveUploadErrorMessage(caughtError);
      }
      throw caughtError;
    } finally {
      loading.value = false;
    }
  }

  async function ensureAccountId(): Promise<string | null> {
    if (accountId.value) {
      return accountId.value;
    }
    try {
      const api = getVipaaApiClient();
      const response = await api.get<{
        profile?: { account_id?: unknown };
      }>('/api/vipaa/v1/me/profile');
      const resolved = response?.profile?.account_id;
      if (typeof resolved === 'string' && resolved.length > 0) {
        accountId.value = resolved;
        return resolved;
      }
      return null;
    } catch {
      return null;
    }
  }

  async function flushPendingHeartbeats(): Promise<void> {
    try {
      const resolvedAccountId = await ensureAccountId();
      if (!resolvedAccountId) {
        return;
      }
      const api = getVipaaApiClient();
      const engine = new StudyTimerEngine({
        accountId: resolvedAccountId,
        sendHeartbeat: async (payload) => {
          try {
            await api.post('/api/vipaa/v1/study/heartbeat', {
              batch_id: payload.batchId,
              study_date: payload.studyDate,
              delta_sec: payload.deltaSec,
            });
            return { status: 200 };
          } catch (caughtError) {
            if (caughtError instanceof ApiClientError) {
              return { status: caughtError.status };
            }
            return { status: 0 };
          }
        },
      });
      await engine.flushPendingQueue();
    } catch {
      // Best-effort: queued heartbeats remain in storage for a later retry.
    }
  }

  function beginSubmissionValidationFailure(code: string): Error {
    sessionStatus.value = 'idle';
    errorMessage.value = resolveErrorMessage(code);
    return createLocalValidationError(code);
  }

  async function submitVoiceCheck(input: SubmitVoiceCheckInput): Promise<StudyGradingResult> {
    if (sessionStatus.value === 'submitting') {
      throw createLocalValidationError('SUBMISSION_IN_PROGRESS');
    }

    errorMessage.value = null;
    unreadableIndices.value = [];

    if (!input.audioBlob || input.audioBlob.size === 0) {
      throw beginSubmissionValidationFailure('MEDIA_EMPTY');
    }
    if (input.audioBlob.size > MAX_AUDIO_BYTES) {
      throw beginSubmissionValidationFailure('MEDIA_SIZE_EXCEEDED');
    }
    const contentType = await resolveAudioUploadMimeType(input.audioBlob);
    if (!contentType) {
      throw beginSubmissionValidationFailure('UNSUPPORTED_MEDIA_TYPE');
    }

    sessionStatus.value = 'submitting';
    const generation = sessionGeneration;
    if (!idempotencyKey) {
      idempotencyKey = generateIdempotencyKey();
    }
    const requestKey = idempotencyKey;

    try {
      const api = getVipaaApiClient();
      const presign = await api.post<PresignUploadResponse>(
        '/api/vipaa/v1/media/presign-upload',
        {
          purpose: 'RECITE_AUDIO',
          content_type: contentType,
          size_bytes: input.audioBlob.size,
        }
      );
      await uploadBlobToPresignedUrl(presign.upload_url, input.audioBlob, contentType);
      const response = await api.post<GradingApiResponse>('/api/vipaa/v1/recite/check', {
        task_id: input.taskId,
        step_id: input.stepId,
        practice_mode: input.practiceMode,
        locale: input.locale,
        idempotency_key: requestKey,
        media_key: presign.media_key,
      });
      const mapped = mapGradingResponse(response, 'voice_recite');
      if (generation === sessionGeneration) {
        result.value = mapped;
        sessionStatus.value = 'graded';
      }
      return mapped;
    } catch (caughtError) {
      if (generation === sessionGeneration) {
        sessionStatus.value = 'idle';
        errorMessage.value = resolveUploadErrorMessage(caughtError);
        if (isBlurryError(caughtError)) {
          idempotencyKey = generateIdempotencyKey();
        }
      }
      throw caughtError;
    }
  }

  async function submitVisionCheck(input: SubmitVisionCheckInput): Promise<StudyGradingResult> {
    if (sessionStatus.value === 'submitting') {
      throw createLocalValidationError('SUBMISSION_IN_PROGRESS');
    }

    errorMessage.value = null;
    unreadableIndices.value = [];

    if (
      !Array.isArray(input.photos) ||
      input.photos.length < MIN_PHOTO_COUNT ||
      input.photos.length > MAX_PHOTO_COUNT
    ) {
      throw beginSubmissionValidationFailure('INVALID_PHOTO_COUNT');
    }
    for (const photo of input.photos) {
      if (!photo || photo.size === 0) {
        throw beginSubmissionValidationFailure('MEDIA_EMPTY');
      }
      if (photo.size > MAX_PHOTO_BYTES) {
        throw beginSubmissionValidationFailure('MEDIA_SIZE_EXCEEDED');
      }
      if (!normalizeUploadContentType(photo.type)) {
        throw beginSubmissionValidationFailure('UNSUPPORTED_MEDIA_TYPE');
      }
    }

    sessionStatus.value = 'submitting';
    const generation = sessionGeneration;
    if (!idempotencyKey) {
      idempotencyKey = generateIdempotencyKey();
    }
    const requestKey = idempotencyKey;

    try {
      const api = getVipaaApiClient();
      const mediaKeys: string[] = [];
      for (const photo of input.photos) {
        const contentType = normalizeUploadContentType(photo.type);
        const presign = await api.post<PresignUploadResponse>(
          '/api/vipaa/v1/media/presign-upload',
          {
            purpose: 'VISION_PHOTO',
            content_type: contentType,
            size_bytes: photo.size,
          }
        );
        await uploadBlobToPresignedUrl(presign.upload_url, photo, contentType);
        mediaKeys.push(presign.media_key);
      }
      const endpoint =
        input.capabilityKey === 'vision_blanks'
          ? '/api/vipaa/v1/vision/blanks/check'
          : '/api/vipaa/v1/vision/dictation/check';
      const response = await api.post<GradingApiResponse>(endpoint, {
        task_id: input.taskId,
        step_id: input.stepId,
        practice_mode: input.practiceMode,
        locale: input.locale,
        idempotency_key: requestKey,
        media_keys: mediaKeys,
      });
      const mapped = mapGradingResponse(response, input.capabilityKey);
      if (generation === sessionGeneration) {
        result.value = mapped;
        sessionStatus.value = 'graded';
      }
      return mapped;
    } catch (caughtError) {
      if (generation === sessionGeneration) {
        sessionStatus.value = 'idle';
        if (isBlurryError(caughtError)) {
          unreadableIndices.value = extractUnreadableIndices(
            caughtError instanceof ApiClientError ? caughtError.details : undefined
          );
          errorMessage.value = i18n.global.t('study.visionBlurryHint');
          idempotencyKey = generateIdempotencyKey();
        } else {
          errorMessage.value = resolveUploadErrorMessage(caughtError);
        }
      }
      throw caughtError;
    }
  }

  function resetSession(): void {
    sessionGeneration += 1;
    result.value = null;
    errorMessage.value = null;
    unreadableIndices.value = [];
    sessionStatus.value = 'idle';
    idempotencyKey = generateIdempotencyKey();
  }

  async function submitManualOverride(attemptId: string): Promise<void> {
    if (sessionStatus.value !== 'graded') {
      return;
    }
    const generation = sessionGeneration;
    if (manualOverrideGeneration === generation) {
      return;
    }
    manualOverrideGeneration = generation;
    errorMessage.value = null;
    try {
      const api = getVipaaApiClient();
      await api.post(
        `/api/vipaa/v1/attempts/${encodeURIComponent(attemptId)}/manual-override`,
        { reason: 'manual_override' }
      );
      if (generation === sessionGeneration) {
        sessionStatus.value = 'manual_overridden';
      }
    } catch (caughtError) {
      if (generation === sessionGeneration) {
        sessionStatus.value = 'graded';
        errorMessage.value = resolveUploadErrorMessage(caughtError);
      }
      throw caughtError;
    } finally {
      if (manualOverrideGeneration === generation) {
        manualOverrideGeneration = null;
      }
    }
  }

  async function deferTask(taskId: string, taskGroupId: string): Promise<void> {
    errorMessage.value = null;
    try {
      const api = getVipaaApiClient();
      await api.post(
        `/api/vipaa/v1/study/tasks/${encodeURIComponent(taskId)}/defer-tail`,
        { task_group_id: taskGroupId }
      );
    } catch (caughtError) {
      errorMessage.value = resolveUploadErrorMessage(caughtError);
      throw caughtError;
    }
  }

  async function requestExtraBatch(): Promise<TodayQueue> {
    error.value = null;
    try {
      const api = getVipaaApiClient();
      const queue = await api.post<TodayQueue>('/api/vipaa/v1/study/queue/extra-batch');
      todayQueue.value = queue;
      return queue;
    } catch (caughtError) {
      error.value = resolveUploadErrorMessage(caughtError);
      throw caughtError;
    }
  }

  return {
    todayQueue,
    overview,
    taskDetail,
    sessionStatus,
    result,
    errorMessage,
    unreadableIndices,
    loading,
    error,
    accountId,
    fetchTodayQueue,
    fetchHomeDashboard,
    fetchTaskDetail,
    ensureAccountId,
    flushPendingHeartbeats,
    submitVoiceCheck,
    submitVisionCheck,
    resetSession,
    submitManualOverride,
    deferTask,
    requestExtraBatch,
    getIdempotencyKey,
    rotateIdempotencyKey,
  };
});
