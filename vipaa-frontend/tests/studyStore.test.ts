/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { createPinia, setActivePinia } from 'pinia';
import { ApiClientError, type ApiClient, type RequestOptions } from '@/api/client';
import { i18n, resolveErrorMessage } from '@/i18n';
import { setVipaaApiClient } from '@/stores/apiClient';
import {
  generateIdempotencyKey,
  mapGradingResponse,
  normalizeUploadContentType,
  resolveUploadErrorMessage,
  uploadBlobToPresignedUrl,
  useStudyStore,
  type GradingApiResponse,
  type StatsOverview14,
  type StudyTaskDetail,
  type TodayQueue,
  type TodayQueueItem,
} from '@/stores/study.store';

interface RecordedCall {
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE' | 'REQUEST';
  path: string;
  body?: unknown;
  options?: RequestOptions;
}

function createMockApiClient(
  handler: (call: RecordedCall) => Promise<unknown>
): { client: ApiClient; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];

  const record = async <T>(call: RecordedCall): Promise<T> => {
    calls.push(call);
    return (await handler(call)) as T;
  };

  const client: ApiClient = {
    request<T>(path: string, options?: RequestOptions & { method?: string }): Promise<T> {
      return record<T>({
        method: 'REQUEST',
        path,
        body: options?.body,
        options,
      });
    },
    get<T>(path: string, options?: RequestOptions): Promise<T> {
      return record<T>({ method: 'GET', path, options });
    },
    post<T>(path: string, body?: unknown, options?: RequestOptions): Promise<T> {
      return record<T>({ method: 'POST', path, body, options });
    },
    patch<T>(path: string, body?: unknown, options?: RequestOptions): Promise<T> {
      return record<T>({ method: 'PATCH', path, body, options });
    },
    put<T>(path: string, body?: unknown, options?: RequestOptions): Promise<T> {
      return record<T>({ method: 'PUT', path, body, options });
    },
    delete<T>(path: string, options?: RequestOptions): Promise<T> {
      return record<T>({ method: 'DELETE', path, options });
    },
  };

  return { client, calls };
}

const sampleQueueItem = (overrides: Partial<TodayQueueItem> = {}): TodayQueueItem => ({
  taskId: 't1',
  taskGroupId: 'g1',
  taskGroupTitle: 'Poems',
  category: 'SPACED_REPETITION',
  title: 'Quiet Night Thought',
  sortOrder: 0,
  bucket: 'REVIEW',
  completedReviewRounds: 2,
  nextDueDate: '2026-12-31',
  isPinned: false,
  isDeferredToTail: false,
  ...overrides,
});

const sampleQueue = (overrides: Partial<TodayQueue> = {}): TodayQueue => ({
  studyDate: '2026-12-31',
  reviewItems: [sampleQueueItem()],
  newItems: [sampleQueueItem({ taskId: 't2', bucket: 'NEW', completedReviewRounds: 0 })],
  completedCount: 1,
  totalCount: 3,
  overflowReviewCount: 0,
  canExtraBatch: false,
  allPlannedCleared: false,
  effectiveStudySec: 240,
  dailyNewLimit: 2,
  dailyReviewLimit: 5,
  extraReviewSlots: 0,
  extraNewSlots: 0,
  totalDueReviewCount: 1,
  totalUnstartedNewCount: 2,
  ...overrides,
});

const sampleOverview = (): StatsOverview14 => ({
  today: '2026-12-31',
  current_streak_days: 6,
  today_effective_study_sec: 240,
  heatmap: [
    {
      date: '2026-12-31',
      effective_study_sec: 240,
      attempt_count: 2,
      all_planned_cleared: false,
      heatmap_level: 2,
    },
  ],
});

const sampleTaskDetail = (): StudyTaskDetail => ({
  taskId: 't1',
  taskGroupId: 'g1',
  taskGroupTitle: 'Poems',
  taskTitle: 'Quiet Night Thought',
  category: 'SPACED_REPETITION',
  capabilityKey: 'voice_recite',
  stepId: 'step_1',
  stepOrder: 0,
  promptText: '床前明月光',
});

const sampleGradingResponse = (
  overrides: Partial<GradingApiResponse> = {}
): GradingApiResponse => ({
  attemptId: 'att1',
  status: 'PASSED',
  score: 92,
  passed: true,
  hasMistakes: true,
  wrongItems: [],
  rawResult: {
    noSpeechDetected: false,
    ops: [
      { type: 'EQUAL', expected: '床前', actual: '床前' },
      { type: 'REPLACE', expected: '明月', actual: '明日' },
    ],
  },
  consumptionAmount: 5,
  progress: {
    progressOutcome: {
      outcome: 'ADVANCED_NEXT_ROUND',
      nextDueDate: '2027-01-03',
      nextIntervalDays: 3,
      canRestartReview: false,
    },
  },
  ...overrides,
});

interface FetchCall {
  url: string;
  init?: RequestInit;
}

const originalFetch = globalThis.fetch;
let fetchCalls: FetchCall[] = [];
let fetchStatus = 200;

function installFetchStub(): void {
  fetchCalls = [];
  fetchStatus = 200;
  globalThis.fetch = (async (
    input: RequestInfo | URL,
    init?: RequestInit
  ): Promise<Response> => {
    fetchCalls.push({ url: String(input), init });
    return { ok: fetchStatus >= 200 && fetchStatus < 300, status: fetchStatus } as Response;
  }) as typeof fetch;
}

function restoreFetchStub(): void {
  globalThis.fetch = originalFetch;
}

const MAX_AUDIO_BYTES = 10 * 1024 * 1024;
const MAX_PHOTO_BYTES = 4 * 1024 * 1024;

function fakeBlob(size: number, type: string): Blob {
  return { size, type } as unknown as Blob;
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

describe('useStudyStore', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    installFetchStub();
  });

  afterEach(() => {
    setVipaaApiClient(null);
    restoreFetchStub();
  });

  it('fetchHomeDashboard loads/study/today-queue and /stats/overview?days=14 and survives profile failure', async () => {
    const queue = sampleQueue();
    const overview = sampleOverview();

    const { client, calls } = createMockApiClient(async (call) => {
      if (call.path === '/api/vipaa/v1/study/today-queue') {
        return queue;
      }
      if (call.path === '/api/vipaa/v1/stats/overview') {
        return overview;
      }
      if (call.path === '/api/vipaa/v1/me/profile') {
        throw new ApiClientError('Profile missing', {
          status: 404,
          code: 'PROFILE_NOT_FOUND',
        });
      }
      throw new Error(`Unexpected path ${call.path}`);
    });
    setVipaaApiClient(client);

    const store = useStudyStore();
    await expect(store.fetchHomeDashboard()).resolves.toBeUndefined();

    expect(store.todayQueue).toEqual(queue);
    expect(store.overview).toEqual(overview);
    expect(store.error).toBeNull();
    expect(store.loading).toBe(false);
    expect(store.accountId).toBeNull();

    expect(calls[0]).toEqual({
      method: 'GET',
      path: '/api/vipaa/v1/study/today-queue',
      options: undefined,
    });
    expect(calls[1]).toEqual({
      method: 'GET',
      path: '/api/vipaa/v1/stats/overview',
      options: { query: { days: '14' } },
    });
    expect(calls[2]?.path).toBe('/api/vipaa/v1/me/profile');
  });

  it('fetchHomeDashboard absorbs failures and stores a localized error message', async () => {
    const { client } = createMockApiClient(async () => {
      throw new ApiClientError('Too many requests', {
        status: 429,
        code: 'RATE_LIMIT_EXCEEDED',
      });
    });
    setVipaaApiClient(client);

    const store = useStudyStore();
    await expect(store.fetchHomeDashboard()).resolves.toBeUndefined();

    expect(store.error).toBe(resolveErrorMessage('RATE_LIMIT_EXCEEDED'));
    expect(store.error).not.toBe('Too many requests');
    expect(store.loading).toBe(false);
  });

  it('fetchTaskDetail encodes the taskId, sets state, and throws on failure', async () => {
    const detail = sampleTaskDetail();
    const { client, calls } = createMockApiClient(async (call) => {
      if (call.path === '/api/vipaa/v1/study/tasks/t%2F1%202') {
        return detail;
      }
      throw new ApiClientError('Task does not exist', {
        status: 404,
        code: 'TASK_NOT_FOUND',
      });
    });
    setVipaaApiClient(client);

    const store = useStudyStore();
    const loaded = await store.fetchTaskDetail('t/1 2');
    expect(loaded).toEqual(detail);
    expect(store.taskDetail).toEqual(detail);
    expect(calls[0]?.path).toBe('/api/vipaa/v1/study/tasks/t%2F1%202');

    await expect(store.fetchTaskDetail('missing')).rejects.toBeInstanceOf(ApiClientError);
    expect(store.error).toBe(resolveErrorMessage('TASK_NOT_FOUND'));
    expect(store.loading).toBe(false);
  });

  it('submitVoiceCheck presigns, uploads, checks, maps result, and reuses idempotency key on retry', async () => {
    const audioBlob = new Blob(['audio-bytes'], {
      type: 'audio/mp4;codecs=mp4a.40.2',
    });
    let checkAttempts = 0;

    const { client, calls } = createMockApiClient(async (call) => {
      if (call.path === '/api/vipaa/v1/media/presign-upload') {
        return { media_key: 'audio/2026/key.m4a', upload_url: 'https://upload.example/put' };
      }
      if (call.path === '/api/vipaa/v1/recite/check') {
        checkAttempts += 1;
        if (checkAttempts === 1) {
          throw new ApiClientError('Network request failed', {
            status: 0,
            code: 'NETWORK_ERROR',
          });
        }
        return sampleGradingResponse();
      }
      throw new Error(`Unexpected path ${call.path}`);
    });
    setVipaaApiClient(client);

    const store = useStudyStore();
    const input = {
      taskId: 't1',
      stepId: 'step_1',
      practiceMode: 'PLANNED' as const,
      locale: 'zh-CN' as const,
      audioBlob,
    };

    await expect(store.submitVoiceCheck(input)).rejects.toBeInstanceOf(ApiClientError);
    expect(store.errorMessage).toBe(resolveErrorMessage('NETWORK_ERROR'));
    expect(store.sessionStatus).toBe('idle');

    const result = await store.submitVoiceCheck(input);

    expect(calls[0]).toEqual({
      method: 'POST',
      path: '/api/vipaa/v1/media/presign-upload',
      body: {
        purpose: 'RECITE_AUDIO',
        content_type: 'audio/mp4',
        size_bytes: audioBlob.size,
      },
      options: undefined,
    });
    expect(fetchCalls).toHaveLength(2);
    expect(fetchCalls[0]?.url).toBe('https://upload.example/put');
    expect(fetchCalls[0]?.init).toEqual({
      method: 'PUT',
      body: audioBlob,
      headers: { 'Content-Type': 'audio/mp4' },
      credentials: 'omit',
      mode: 'cors',
    });

    const checkCalls = calls.filter((call) => call.path === '/api/vipaa/v1/recite/check');
    expect(checkCalls).toHaveLength(2);
    const firstBody = checkCalls[0]?.body as Record<string, unknown>;
    const secondBody = checkCalls[1]?.body as Record<string, unknown>;
    expect(firstBody).toEqual({
      task_id: 't1',
      step_id: 'step_1',
      practice_mode: 'PLANNED',
      locale: 'zh-CN',
      idempotency_key: store.getIdempotencyKey(),
      media_key: 'audio/2026/key.m4a',
    });
    expect(secondBody.idempotency_key).toBe(firstBody.idempotency_key);

    expect(result.attemptId).toBe('att1');
    expect(result.status).toBe('PASSED');
    expect(result.score).toBe(92);
    expect(result.passed).toBe(true);
    expect(result.items).toEqual([
      {
        label: '床前',
        status: 'match',
        kind: 'match',
        expected: '床前',
        actual: '床前',
      },
      {
        label: '明月',
        status: 'wrong',
        kind: 'replace',
        expected: '明月',
        actual: '明日',
      },
    ]);
    expect(result.progressOutcome).toBe('ADVANCED_NEXT_ROUND');
    expect(result.nextDueDate).toBe('2027-01-03');
    expect(result.nextIntervalDays).toBe(3);
    expect(result.canRestartReview).toBe(false);
    expect(result.noSpeechDetected).toBe(false);
    expect(store.result).toEqual(result);
    expect(store.sessionStatus).toBe('graded');
    expect(store.errorMessage).toBeNull();

    store.resetSession();
    expect(store.result).toBeNull();
    expect(store.errorMessage).toBeNull();
    expect(store.sessionStatus).toBe('idle');

    await store.submitVoiceCheck(input);
    const rotatedBody = calls[calls.length - 1]?.body as Record<string, unknown>;
    expect(rotatedBody.idempotency_key).not.toBe(firstBody.idempotency_key);
  });

  it('submitVoiceCheck presigns and uploads with the magic-byte MIME when blob.type disagrees', async () => {
    const oggBytes = new Uint8Array([0x4f, 0x67, 0x67, 0x53, 0x02, 0x00, 0x00, 0x00]);
    const audioBlob = new Blob([oggBytes], { type: 'audio/mp4' });

    const { client, calls } = createMockApiClient(async (call) => {
      if (call.path === '/api/vipaa/v1/media/presign-upload') {
        return {
          media_key: 'audio/2026/key.ogg',
          upload_url: 'https://upload.example/put-ogg',
        };
      }
      if (call.path === '/api/vipaa/v1/recite/check') {
        return sampleGradingResponse();
      }
      throw new Error(`Unexpected path ${call.path}`);
    });
    setVipaaApiClient(client);
    const store = useStudyStore();

    await store.submitVoiceCheck({
      taskId: 't1',
      stepId: 'step_1',
      practiceMode: 'PLANNED',
      locale: 'zh-CN',
      audioBlob,
    });

    expect(calls[0]).toEqual({
      method: 'POST',
      path: '/api/vipaa/v1/media/presign-upload',
      body: {
        purpose: 'RECITE_AUDIO',
        content_type: 'audio/ogg',
        size_bytes: audioBlob.size,
      },
      options: undefined,
    });
    expect(fetchCalls).toHaveLength(1);
    expect(fetchCalls[0]?.url).toBe('https://upload.example/put-ogg');
    expect(fetchCalls[0]?.init).toEqual({
      method: 'PUT',
      body: audioBlob,
      headers: { 'Content-Type': 'audio/ogg' },
      credentials: 'omit',
      mode: 'cors',
    });
  });

  it('submitVoiceCheck local validation rejects empty, oversized, and untyped audio before any API call', async () => {
    const { client, calls } = createMockApiClient(async () => ({ ok: true }));
    setVipaaApiClient(client);
    const store = useStudyStore();

    const base = {
      taskId: 't1',
      stepId: 'step_1',
      practiceMode: 'PLANNED' as const,
      locale: 'zh-CN' as const,
    };

    await expect(
      store.submitVoiceCheck({ ...base, audioBlob: new Blob([], { type: 'audio/mp4' }) })
    ).rejects.toThrow('MEDIA_EMPTY');
    expect(store.errorMessage).toBe(resolveErrorMessage('MEDIA_EMPTY'));

    await expect(
      store.submitVoiceCheck({
        ...base,
        audioBlob: fakeBlob(MAX_AUDIO_BYTES + 1, 'audio/mp4'),
      })
    ).rejects.toThrow('MEDIA_SIZE_EXCEEDED');
    expect(store.errorMessage).toBe(resolveErrorMessage('MEDIA_SIZE_EXCEEDED'));

    await expect(
      store.submitVoiceCheck({ ...base, audioBlob: new Blob(['abc'], { type: '' }) })
    ).rejects.toThrow('UNSUPPORTED_MEDIA_TYPE');
    expect(store.errorMessage).toBe(resolveErrorMessage('UNSUPPORTED_MEDIA_TYPE'));

    expect(calls).toHaveLength(0);
    expect(store.sessionStatus).toBe('idle');
  });

  it('submitVoiceCheck localizes 429 and 503 errors instead of showing raw backend messages', async () => {
    const audioBlob = new Blob(['audio-bytes'], { type: 'audio/mpeg' });
    let mode: '429' | '503' = '429';

    const { client } = createMockApiClient(async () => {
      if (mode === '429') {
        throw new ApiClientError('Daily AI quota exceeded', {
          status: 429,
          code: 'AI_DAILY_QUOTA_EXCEEDED',
        });
      }
      throw new ApiClientError('AI grading service is temporarily unavailable', {
        status: 503,
        code: 'AI_CIRCUIT_BREAKER_OPEN',
      });
    });
    setVipaaApiClient(client);
    const store = useStudyStore();
    const input = {
      taskId: 't1',
      stepId: 'step_1',
      practiceMode: 'PLANNED' as const,
      locale: 'zh-CN' as const,
      audioBlob,
    };

    await expect(store.submitVoiceCheck(input)).rejects.toBeInstanceOf(ApiClientError);
    expect(store.errorMessage).toBe(resolveErrorMessage('AI_DAILY_QUOTA_EXCEEDED'));
    expect(store.errorMessage).not.toBe('Daily AI quota exceeded');

    mode = '503';
    await expect(store.submitVoiceCheck(input)).rejects.toBeInstanceOf(ApiClientError);
    expect(store.errorMessage).toBe(resolveErrorMessage('AI_CIRCUIT_BREAKER_OPEN'));
    expect(store.errorMessage).not.toBe('AI grading service is temporarily unavailable');
    expect(store.sessionStatus).toBe('idle');
  });

  it('submitVisionCheck presigns each photo in order and posts media_keys to the blanks endpoint', async () => {
    const photo1 = new Blob(['photo-1'], { type: 'image/jpeg' });
    const photo2 = new Blob(['photo-2'], { type: 'image/png; charset=binary' });
    let presignIndex = 0;

    const { client, calls } = createMockApiClient(async (call) => {
      if (call.path === '/api/vipaa/v1/media/presign-upload') {
        presignIndex += 1;
        return {
          media_key: `vision/photo-${presignIndex}`,
          upload_url: `https://upload.example/photo-${presignIndex}`,
        };
      }
      if (call.path === '/api/vipaa/v1/vision/blanks/check') {
        return sampleGradingResponse({
          rawResult: {
            items: [
              { index: 1, expected: '床前', recognized: '床前', isCorrect: true },
              { index: 2, expected: '明月', recognized: '', isCorrect: false },
              { index: 3, expected: '光', recognized: '广', isCorrect: false },
            ],
            handwriting: { overallGrade: 'A', clarity: 4, neatness: 5, alignment: 3 },
            comment: '工整',
          },
          progress: {
            progressOutcome: {
              outcome: 'MASTERED',
              nextDueDate: null,
              nextIntervalDays: null,
              canRestartReview: false,
            },
          },
        });
      }
      throw new Error(`Unexpected path ${call.path}`);
    });
    setVipaaApiClient(client);
    const store = useStudyStore();

    const result = await store.submitVisionCheck({
      taskId: 't2',
      stepId: 'step_2',
      capabilityKey: 'vision_blanks',
      practiceMode: 'FREE',
      locale: 'en-US',
      photos: [photo1, photo2],
    });

    const presignCalls = calls.filter(
      (call) => call.path === '/api/vipaa/v1/media/presign-upload'
    );
    expect(presignCalls).toEqual([
      {
        method: 'POST',
        path: '/api/vipaa/v1/media/presign-upload',
        body: {
          purpose: 'VISION_PHOTO',
          content_type: 'image/jpeg',
          size_bytes: photo1.size,
        },
        options: undefined,
      },
      {
        method: 'POST',
        path: '/api/vipaa/v1/media/presign-upload',
        body: {
          purpose: 'VISION_PHOTO',
          content_type: 'image/png',
          size_bytes: photo2.size,
        },
        options: undefined,
      },
    ]);
    expect(fetchCalls.map((call) => call.url)).toEqual([
      'https://upload.example/photo-1',
      'https://upload.example/photo-2',
    ]);
    expect(fetchCalls[1]?.init?.headers).toEqual({ 'Content-Type': 'image/png' });

    const checkCall = calls.find((call) => call.path === '/api/vipaa/v1/vision/blanks/check');
    expect(checkCall?.body).toEqual({
      task_id: 't2',
      step_id: 'step_2',
      practice_mode: 'FREE',
      locale: 'en-US',
      idempotency_key: store.getIdempotencyKey(),
      media_keys: ['vision/photo-1', 'vision/photo-2'],
    });
    expect(result.items).toEqual([
      { label: '床前', status: 'match' },
      { label: '明月', status: 'missing' },
      { label: '光→广', status: 'wrong' },
    ]);
    expect(result.handwriting).toEqual({ grade: 'A', clarity: 4, neatness: 5, alignment: 3 });
    expect(result.comment).toBe('工整');
    expect(result.progressOutcome).toBe('MASTERED');
    expect(result.nextDueDate).toBeNull();
    expect(store.sessionStatus).toBe('graded');
    expect(store.unreadableIndices).toEqual([]);
  });

  it('submitVisionCheck uses the dictation endpoint and handles 422 blurry with key rotation', async () => {
    const photo = new Blob(['photo'], { type: 'image/jpeg' });
    let checkAttempts = 0;

    const { client, calls } = createMockApiClient(async (call) => {
      if (call.path === '/api/vipaa/v1/media/presign-upload') {
        return { media_key: 'vision/key-1', upload_url: 'https://upload.example/photo' };
      }
      if (call.path === '/api/vipaa/v1/vision/dictation/check') {
        checkAttempts += 1;
        if (checkAttempts === 1) {
          throw new ApiClientError('IMAGE_UNREADABLE_BLURRY', {
            status: 422,
            code: 'IMAGE_UNREADABLE_BLURRY',
            details: {
              error: {
                code: 'IMAGE_UNREADABLE_BLURRY',
                message: 'IMAGE_UNREADABLE_BLURRY',
                details: { unreadableIndices: [2], blurryCount: 1 },
              },
            },
          });
        }
        return sampleGradingResponse({
          rawResult: {
            items: [{ index: 1, expected: '床前', recognized: '床前', isCorrect: true }],
          },
        });
      }
      throw new Error(`Unexpected path ${call.path}`);
    });
    setVipaaApiClient(client);
    const store = useStudyStore();
    const input = {
      taskId: 't3',
      stepId: 'step_3',
      capabilityKey: 'vision_dictation' as const,
      practiceMode: 'PLANNED' as const,
      locale: 'zh-CN' as const,
      photos: [photo],
    };

    await expect(store.submitVisionCheck(input)).rejects.toBeInstanceOf(ApiClientError);

    expect(store.unreadableIndices).toEqual([2]);
    expect(store.sessionStatus).toBe('idle');
    expect(store.errorMessage).toBe(i18n.global.t('study.visionBlurryHint'));

    const firstCheck = calls.find(
      (call) => call.path === '/api/vipaa/v1/vision/dictation/check'
    );
    const firstCheckBody = firstCheck?.body as Record<string, unknown>;
    const firstKey = firstCheckBody.idempotency_key;
    expect(typeof firstKey).toBe('string');
    expect(store.getIdempotencyKey()).not.toBe(firstKey);

    const result = await store.submitVisionCheck(input);
    expect(result.attemptId).toBe('att1');

    const dictationCalls = calls.filter(
      (call) => call.path === '/api/vipaa/v1/vision/dictation/check'
    );
    expect(dictationCalls).toHaveLength(2);
    const secondBody = dictationCalls[1]?.body as Record<string, unknown>;
    expect(secondBody.idempotency_key).not.toBe(firstKey);
    expect(secondBody.idempotency_key).toBe(store.getIdempotencyKey());
    expect(store.unreadableIndices).toEqual([]);
    expect(store.sessionStatus).toBe('graded');
  });

  it('submitVisionCheck validates photo count, empties, size, and content type locally', async () => {
    const { client, calls } = createMockApiClient(async () => ({ ok: true }));
    setVipaaApiClient(client);
    const store = useStudyStore();

    const base = {
      taskId: 't2',
      stepId: 'step_2',
      capabilityKey: 'vision_dictation' as const,
      practiceMode: 'PLANNED' as const,
      locale: 'zh-CN' as const,
    };

    await expect(store.submitVisionCheck({ ...base, photos: [] })).rejects.toThrow(
      'INVALID_PHOTO_COUNT'
    );
    expect(store.errorMessage).toBe(resolveErrorMessage('INVALID_PHOTO_COUNT'));

    await expect(
      store.submitVisionCheck({
        ...base,
        photos: [
          new Blob(['1'], { type: 'image/jpeg' }),
          new Blob(['2'], { type: 'image/jpeg' }),
          new Blob(['3'], { type: 'image/jpeg' }),
          new Blob(['4'], { type: 'image/jpeg' }),
        ],
      })
    ).rejects.toThrow('INVALID_PHOTO_COUNT');

    await expect(
      store.submitVisionCheck({ ...base, photos: [new Blob([], { type: 'image/jpeg' })] })
    ).rejects.toThrow('MEDIA_EMPTY');
    expect(store.errorMessage).toBe(resolveErrorMessage('MEDIA_EMPTY'));

    await expect(
      store.submitVisionCheck({
        ...base,
        photos: [fakeBlob(MAX_PHOTO_BYTES + 1, 'image/png')],
      })
    ).rejects.toThrow('MEDIA_SIZE_EXCEEDED');
    expect(store.errorMessage).toBe(resolveErrorMessage('MEDIA_SIZE_EXCEEDED'));

    await expect(
      store.submitVisionCheck({
        ...base,
        photos: [new Blob(['x'], { type: '' })],
      })
    ).rejects.toThrow('UNSUPPORTED_MEDIA_TYPE');

    expect(calls).toHaveLength(0);
  });

  it('submitManualOverride flips status on success and keeps graded status on failure', async () => {
    let shouldFail = false;
    const { client, calls } = createMockApiClient(async () => {
      if (shouldFail) {
        throw new ApiClientError('Forbidden', { status: 403, code: 'FORBIDDEN' });
      }
      return { ok: true };
    });
    setVipaaApiClient(client);
    const store = useStudyStore();
    store.sessionStatus = 'graded';

    await store.submitManualOverride('att/1');
    expect(calls[0]).toEqual({
      method: 'POST',
      path: '/api/vipaa/v1/attempts/att%2F1/manual-override',
      body: { reason: 'manual_override' },
      options: undefined,
    });
    expect(store.sessionStatus).toBe('manual_overridden');
    expect(store.errorMessage).toBeNull();

    store.sessionStatus = 'graded';
    shouldFail = true;
    await expect(store.submitManualOverride('att1')).rejects.toBeInstanceOf(ApiClientError);
    expect(store.sessionStatus).toBe('graded');
    expect(store.errorMessage).toBe(resolveErrorMessage('FORBIDDEN'));
  });

  it('deferTask and requestExtraBatch call their endpoints and update state', async () => {
    const extraQueue = sampleQueue({
      addedReviewCount: 2,
      addedNewCount: 1,
      canExtraBatch: false,
    });

    const { client, calls } = createMockApiClient(async (call) => {
      if (call.path === '/api/vipaa/v1/study/queue/extra-batch') {
        return extraQueue;
      }
      return { ok: true };
    });
    setVipaaApiClient(client);
    const store = useStudyStore();

    await store.deferTask('t1', 'g1');
    expect(calls[0]).toEqual({
      method: 'POST',
      path: '/api/vipaa/v1/study/tasks/t1/defer-tail',
      body: { task_group_id: 'g1' },
      options: undefined,
    });

    const queue = await store.requestExtraBatch();
    expect(calls[1]).toEqual({
      method: 'POST',
      path: '/api/vipaa/v1/study/queue/extra-batch',
      body: undefined,
      options: undefined,
    });
    expect(queue).toEqual(extraQueue);
    expect(store.todayQueue).toEqual(extraQueue);

    setVipaaApiClient(
      createMockApiClient(async () => {
        throw new ApiClientError('Too many requests', {
          status: 429,
          code: 'RATE_LIMIT_EXCEEDED',
        });
      }).client
    );
    await expect(store.deferTask('t1', 'g1')).rejects.toBeInstanceOf(ApiClientError);
    expect(store.errorMessage).toBe(resolveErrorMessage('RATE_LIMIT_EXCEEDED'));
    await expect(store.requestExtraBatch()).rejects.toBeInstanceOf(ApiClientError);
    expect(store.error).toBe(resolveErrorMessage('RATE_LIMIT_EXCEEDED'));
  });

  it('ensureAccountId caches the profile account_id and returns null on failure', async () => {
    let shouldFail = false;
    const { client, calls } = createMockApiClient(async () => {
      if (shouldFail) {
        throw new ApiClientError('Unauthorized', { status: 401, code: 'UNAUTHORIZED' });
      }
      return { profile: { account_id: 'acc001' } };
    });
    setVipaaApiClient(client);
    const store = useStudyStore();

    const first = await store.ensureAccountId();
    const second = await store.ensureAccountId();
    expect(first).toBe('acc001');
    expect(second).toBe('acc001');
    expect(store.accountId).toBe('acc001');
    expect(calls).toHaveLength(1);
    expect(calls[0]).toEqual({
      method: 'GET',
      path: '/api/vipaa/v1/me/profile',
      options: undefined,
    });

    setActivePinia(createPinia());
    setVipaaApiClient(
      createMockApiClient(async () => {
        shouldFail = true;
        if (shouldFail) {
          throw new ApiClientError('Unauthorized', { status: 401, code: 'UNAUTHORIZED' });
        }
        return null;
      }).client
    );
    const failingStore = useStudyStore();
    await expect(failingStore.ensureAccountId()).resolves.toBeNull();
    expect(failingStore.accountId).toBeNull();
  });

  it('submitVoiceCheck rejects concurrent calls while submitting without duplicate requests', async () => {
    const audioBlob = new Blob(['audio-bytes'], { type: 'audio/mpeg' });
    const checkDeferred = createDeferred<GradingApiResponse>();
    const { client, calls } = createMockApiClient(async (call) => {
      if (call.path === '/api/vipaa/v1/media/presign-upload') {
        return { media_key: 'audio/key', upload_url: 'https://upload.example/put' };
      }
      if (call.path === '/api/vipaa/v1/recite/check') {
        return checkDeferred.promise;
      }
      throw new Error(`Unexpected path ${call.path}`);
    });
    setVipaaApiClient(client);
    const store = useStudyStore();
    const input = {
      taskId: 't1',
      stepId: 'step_1',
      practiceMode: 'PLANNED' as const,
      locale: 'zh-CN' as const,
      audioBlob,
    };

    const first = store.submitVoiceCheck(input);
    await flushMicrotasks();
    expect(store.sessionStatus).toBe('submitting');
    expect(
      calls.filter((call) => call.path === '/api/vipaa/v1/media/presign-upload')
    ).toHaveLength(1);
    expect(calls.filter((call) => call.path === '/api/vipaa/v1/recite/check')).toHaveLength(1);

    await expect(store.submitVoiceCheck(input)).rejects.toThrow('SUBMISSION_IN_PROGRESS');
    expect(
      calls.filter((call) => call.path === '/api/vipaa/v1/media/presign-upload')
    ).toHaveLength(1);
    expect(calls.filter((call) => call.path === '/api/vipaa/v1/recite/check')).toHaveLength(1);
    expect(store.sessionStatus).toBe('submitting');

    checkDeferred.resolve(sampleGradingResponse());
    await expect(first).resolves.toMatchObject({ attemptId: 'att1' });
    expect(store.sessionStatus).toBe('graded');
  });

  it('submitVisionCheck rejects concurrent calls while submitting', async () => {
    const photo = new Blob(['photo'], { type: 'image/jpeg' });
    const checkDeferred = createDeferred<GradingApiResponse>();
    const { client, calls } = createMockApiClient(async (call) => {
      if (call.path === '/api/vipaa/v1/media/presign-upload') {
        return { media_key: 'vision/key', upload_url: 'https://upload.example/photo' };
      }
      if (call.path === '/api/vipaa/v1/vision/dictation/check') {
        return checkDeferred.promise;
      }
      throw new Error(`Unexpected path ${call.path}`);
    });
    setVipaaApiClient(client);
    const store = useStudyStore();
    const input = {
      taskId: 't2',
      stepId: 'step_2',
      capabilityKey: 'vision_dictation' as const,
      practiceMode: 'PLANNED' as const,
      locale: 'zh-CN' as const,
      photos: [photo],
    };

    const first = store.submitVisionCheck(input);
    await flushMicrotasks();
    expect(store.sessionStatus).toBe('submitting');

    await expect(store.submitVisionCheck(input)).rejects.toThrow('SUBMISSION_IN_PROGRESS');
    expect(
      calls.filter((call) => call.path === '/api/vipaa/v1/media/presign-upload')
    ).toHaveLength(1);
    expect(
      calls.filter((call) => call.path === '/api/vipaa/v1/vision/dictation/check')
    ).toHaveLength(1);

    checkDeferred.resolve(sampleGradingResponse());
    await expect(first).resolves.toMatchObject({ attemptId: 'att1' });
    expect(store.sessionStatus).toBe('graded');
  });

  it('submitManualOverride ignores calls when not graded or already in flight', async () => {
    const overrideDeferred = createDeferred<unknown>();
    let overrideCalls = 0;
    const { client, calls } = createMockApiClient(async (call) => {
      if (call.path.endsWith('/manual-override')) {
        overrideCalls += 1;
        return overrideDeferred.promise;
      }
      throw new Error(`Unexpected path ${call.path}`);
    });
    setVipaaApiClient(client);
    const store = useStudyStore();

    await store.submitManualOverride('att1');
    expect(calls).toHaveLength(0);

    store.sessionStatus = 'graded';
    const first = store.submitManualOverride('att1');
    await store.submitManualOverride('att1');
    expect(overrideCalls).toBe(1);

    overrideDeferred.resolve({ ok: true });
    await first;
    expect(store.sessionStatus).toBe('manual_overridden');

    await store.submitManualOverride('att1');
    expect(overrideCalls).toBe(1);
  });

  it('rotateIdempotencyKey changes the next submission key and is ignored while submitting', async () => {
    const audioBlob = new Blob(['audio-bytes'], { type: 'audio/mpeg' });
    let checkDeferred = createDeferred<GradingApiResponse>();
    const { client, calls } = createMockApiClient(async (call) => {
      if (call.path === '/api/vipaa/v1/media/presign-upload') {
        return { media_key: 'audio/key', upload_url: 'https://upload.example/put' };
      }
      if (call.path === '/api/vipaa/v1/recite/check') {
        return checkDeferred.promise;
      }
      throw new Error(`Unexpected path ${call.path}`);
    });
    setVipaaApiClient(client);
    const store = useStudyStore();
    const input = {
      taskId: 't1',
      stepId: 'step_1',
      practiceMode: 'PLANNED' as const,
      locale: 'zh-CN' as const,
      audioBlob,
    };

    const first = store.submitVoiceCheck(input);
    await flushMicrotasks();
    const firstCheck = calls.find((call) => call.path === '/api/vipaa/v1/recite/check');
    const firstKey = (firstCheck?.body as Record<string, unknown>).idempotency_key;
    expect(typeof firstKey).toBe('string');

    store.rotateIdempotencyKey();
    expect(store.getIdempotencyKey()).toBe(firstKey);

    checkDeferred.resolve(sampleGradingResponse());
    await first;

    store.rotateIdempotencyKey();
    const rotatedKey = store.getIdempotencyKey();
    expect(rotatedKey).not.toBe(firstKey);

    store.sessionStatus = 'idle';
    checkDeferred = createDeferred<GradingApiResponse>();
    const second = store.submitVoiceCheck(input);
    await flushMicrotasks();
    const secondCheck = calls.filter((call) => call.path === '/api/vipaa/v1/recite/check')[1];
    const secondBody = secondCheck?.body as Record<string, unknown>;
    expect(secondBody.idempotency_key).toBe(rotatedKey);

    checkDeferred.resolve(sampleGradingResponse({ attemptId: 'att2' }));
    await second;
  });

  it('does not commit a delayed submit result after resetSession or another task load', async () => {
    const audioBlob = new Blob(['audio-bytes'], { type: 'audio/mpeg' });
    const checkDeferred = createDeferred<GradingApiResponse>();
    const otherDetail = { ...sampleTaskDetail(), taskId: 't2', taskTitle: 'Other Task' };
    const { client } = createMockApiClient(async (call) => {
      if (call.path === '/api/vipaa/v1/media/presign-upload') {
        return { media_key: 'audio/key', upload_url: 'https://upload.example/put' };
      }
      if (call.path === '/api/vipaa/v1/recite/check') {
        return checkDeferred.promise;
      }
      if (call.path === '/api/vipaa/v1/study/tasks/t2') {
        return otherDetail;
      }
      throw new Error(`Unexpected path ${call.path}`);
    });
    setVipaaApiClient(client);
    const store = useStudyStore();
    const input = {
      taskId: 't1',
      stepId: 'step_1',
      practiceMode: 'PLANNED' as const,
      locale: 'zh-CN' as const,
      audioBlob,
    };

    const pending = store.submitVoiceCheck(input);
    await flushMicrotasks();
    expect(store.sessionStatus).toBe('submitting');

    store.resetSession();
    await store.fetchTaskDetail('t2');
    expect(store.taskDetail?.taskId).toBe('t2');

    checkDeferred.resolve(sampleGradingResponse({ attemptId: 'stale' }));
    await expect(pending).resolves.toMatchObject({ attemptId: 'stale' });
    expect(store.result).toBeNull();
    expect(store.sessionStatus).toBe('idle');
    expect(store.errorMessage).toBeNull();
    expect(store.taskDetail?.taskId).toBe('t2');
  });

  it('does not overwrite new session error or status when a stale submission rejects', async () => {
    const audioBlob = new Blob(['audio-bytes'], { type: 'audio/mpeg' });
    const checkDeferred = createDeferred<GradingApiResponse>();
    const otherDetail = { ...sampleTaskDetail(), taskId: 't2', taskTitle: 'Other Task' };
    const { client } = createMockApiClient(async (call) => {
      if (call.path === '/api/vipaa/v1/media/presign-upload') {
        return { media_key: 'audio/key', upload_url: 'https://upload.example/put' };
      }
      if (call.path === '/api/vipaa/v1/recite/check') {
        return checkDeferred.promise;
      }
      if (call.path === '/api/vipaa/v1/study/tasks/t2') {
        return otherDetail;
      }
      throw new Error(`Unexpected path ${call.path}`);
    });
    setVipaaApiClient(client);
    const store = useStudyStore();
    const input = {
      taskId: 't1',
      stepId: 'step_1',
      practiceMode: 'PLANNED' as const,
      locale: 'zh-CN' as const,
      audioBlob,
    };

    const pending = store.submitVoiceCheck(input);
    await flushMicrotasks();

    store.resetSession();
    await store.fetchTaskDetail('t2');

    const staleError = new ApiClientError('Network request failed', {
      status: 0,
      code: 'NETWORK_ERROR',
    });
    checkDeferred.reject(staleError);
    await expect(pending).rejects.toBe(staleError);
    expect(store.sessionStatus).toBe('idle');
    expect(store.errorMessage).toBeNull();
    expect(store.result).toBeNull();
    expect(store.taskDetail?.taskId).toBe('t2');
  });

  it('does not flip status when manual override completes after the session changed', async () => {
    const overrideDeferred = createDeferred<unknown>();
    const { client } = createMockApiClient(async () => overrideDeferred.promise);
    setVipaaApiClient(client);
    const store = useStudyStore();
    store.sessionStatus = 'graded';

    const pending = store.submitManualOverride('att1');
    store.resetSession();
    overrideDeferred.resolve({ ok: true });
    await pending;
    expect(store.sessionStatus).toBe('idle');
  });

  it('fetchTaskDetail ignores stale responses so the latest task detail wins', async () => {
    const firstDeferred = createDeferred<StudyTaskDetail>();
    const secondDetail = { ...sampleTaskDetail(), taskId: 't2', taskTitle: 'Second Task' };
    const { client } = createMockApiClient(async (call) => {
      if (call.path === '/api/vipaa/v1/study/tasks/t1') {
        return firstDeferred.promise;
      }
      if (call.path === '/api/vipaa/v1/study/tasks/t2') {
        return secondDetail;
      }
      throw new Error(`Unexpected path ${call.path}`);
    });
    setVipaaApiClient(client);
    const store = useStudyStore();

    const first = store.fetchTaskDetail('t1');
    const second = store.fetchTaskDetail('t2');
    await second;
    firstDeferred.resolve(sampleTaskDetail());
    await first;
    expect(store.taskDetail?.taskId).toBe('t2');
  });
});

describe('study store pure helpers', () => {
  it('normalizeUploadContentType strips parameters, trims, and lowercases', () => {
    expect(normalizeUploadContentType(' Audio/MP4;codecs=mp4a.40.2 ')).toBe('audio/mp4');
    expect(normalizeUploadContentType('IMAGE/PNG')).toBe('image/png');
    expect(normalizeUploadContentType('   ')).toBe('');
  });

  it('uploadBlobToPresignedUrl PUTs with normalized contentType and throws on non-2xx', async () => {
    const calls: FetchCall[] = [];
    const blob = new Blob(['data'], { type: 'image/jpeg' });
    const okFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init });
      return { ok: true, status: 200 } as Response;
    }) as typeof fetch;

    await uploadBlobToPresignedUrl(
      'https://upload.example/ok',
      blob,
      'image/jpeg',
      okFetch
    );
    expect(calls[0]?.url).toBe('https://upload.example/ok');
    expect(calls[0]?.init).toEqual({
      method: 'PUT',
      body: blob,
      headers: { 'Content-Type': 'image/jpeg' },
      credentials: 'omit',
      mode: 'cors',
    });

    const failingFetch = (async () => ({ ok: false, status: 403 }) as Response) as typeof fetch;
    await expect(
      uploadBlobToPresignedUrl('https://upload.example/bad', blob, 'image/jpeg', failingFetch)
    ).rejects.toThrow('MEDIA_UPLOAD_FAILED');
  });

  it('generateIdempotencyKey returns distinct non-empty keys and resolveUploadErrorMessage localizes', () => {
    const first = generateIdempotencyKey();
    const second = generateIdempotencyKey();
    expect(first.length).toBeGreaterThan(0);
    expect(second).not.toBe(first);

    expect(resolveUploadErrorMessage(new Error('MEDIA_SIZE_EXCEEDED'))).toBe(
      resolveErrorMessage('MEDIA_SIZE_EXCEEDED')
    );
    expect(
      resolveUploadErrorMessage(
        new ApiClientError('Too many requests', {
          status: 429,
          code: 'RATE_LIMIT_EXCEEDED',
        })
      )
    ).toBe(resolveErrorMessage('RATE_LIMIT_EXCEEDED'));
    expect(resolveUploadErrorMessage(new Error('something else'))).toBe(
      resolveErrorMessage('UNKNOWN')
    );
  });

  it('mapGradingResponse maps voice ops, noSpeechDetected, and progress metadata', () => {
    const voiceBody = sampleGradingResponse({
      rawResult: {
        noSpeechDetected: true,
        ops: [
          { type: 'EQUAL', expected: '床前', actual: '床前' },
          { type: 'REPLACE', expected: '明月', actual: '明日' },
          { type: 'DELETE', expected: '光' },
          { type: 'INSERT', actual: '啊' },
          { type: 'UNKNOWN_OP', expected: '忽略' },
        ],
      },
      progress: {
        progressOutcome: {
          outcome: 'CONSOLIDATED_ROLLBACK',
          nextDueDate: '2027-01-02',
          nextIntervalDays: 1,
          countsTowardPlan: true,
          planBucket: 'REVIEW',
          canRestartReview: true,
        },
      },
    });

    const mapped = mapGradingResponse(voiceBody, 'voice_recite');
    expect(mapped.items).toEqual([
      {
        label: '床前',
        status: 'match',
        kind: 'match',
        expected: '床前',
        actual: '床前',
      },
      {
        label: '明月',
        status: 'wrong',
        kind: 'replace',
        expected: '明月',
        actual: '明日',
      },
      { label: '光', status: 'missing', kind: 'delete', expected: '光' },
      { label: '啊', status: 'extra', kind: 'insert', actual: '啊' },
    ]);
    expect(mapped.transcript).toBeUndefined();
    expect(mapped.noSpeechDetected).toBe(true);
    expect(mapped.progressOutcome).toBe('CONSOLIDATED_ROLLBACK');
    expect(mapped.nextDueDate).toBe('2027-01-02');
    expect(mapped.nextIntervalDays).toBe(1);
    expect(mapped.canRestartReview).toBe(true);
    expect(mapped.handwriting).toBeUndefined();
    expect(mapped.comment).toBeUndefined();
  });

  it('mapGradingResponse maps vision items, handwriting, and comment', () => {
    const visionBody = sampleGradingResponse({
      rawResult: {
        items: [
          { index: 1, expected: 'A', recognized: 'A', isCorrect: true },
          { index: 2, expected: 'B', recognized: '   ', isCorrect: false },
          { index: 3, expected: 'C', recognized: 'D', isCorrect: false },
        ],
        handwriting: { overallGrade: 'B', clarity: 4, neatness: 3, alignment: 5 },
        comment: '注意间距',
      },
      progress: undefined,
    });

    const mapped = mapGradingResponse(visionBody, 'vision_dictation');
    expect(mapped.items).toEqual([
      { label: 'A', status: 'match' },
      { label: 'B', status: 'missing' },
      { label: 'C→D', status: 'wrong' },
    ]);
    expect(mapped.handwriting).toEqual({
      grade: 'B',
      clarity: 4,
      neatness: 3,
      alignment: 5,
    });
    expect(mapped.comment).toBe('注意间距');
    expect(mapped.progressOutcome).toBeNull();
    expect(mapped.nextDueDate).toBeNull();
    expect(mapped.nextIntervalDays).toBeNull();
    expect(mapped.canRestartReview).toBe(false);
  });

  it('mapGradingResponse maps voice transcript and detailed pinyin/accent op metadata', () => {
    const voiceBody = sampleGradingResponse({
      rawResult: {
        transcription: '床前明月光，疑是地上霜',
        ops: [
          {
            type: 'EQUAL',
            expected: '床前',
            actual: '床前',
            expectedPinyin: 'chuang qian',
            actualPinyin: 'chuang qian',
            toleranceType: null,
          },
          {
            type: 'REPLACE',
            expected: '明',
            actual: '民',
            expectedPinyin: 'ming',
            actualPinyin: 'min',
            accentHint: true,
            toleranceType: null,
          },
          {
            type: 'REPLACE',
            expected: '月',
            actual: '乐',
            expected_pinyin: 'yue',
            actual_pinyin: 'le',
            accent_hint: false,
          },
          { type: 'DELETE', expected: '光', expectedPinyin: 'guang' },
          { type: 'INSERT', actual: '啊', actualPinyin: 'a' },
        ],
      },
    });

    const mapped = mapGradingResponse(voiceBody, 'voice_recite');
    expect(mapped.transcript).toBe('床前明月光，疑是地上霜');
    expect(mapped.items).toEqual([
      {
        label: '床前',
        status: 'match',
        kind: 'match',
        expected: '床前',
        actual: '床前',
        expectedPinyin: 'chuang qian',
        actualPinyin: 'chuang qian',
        toleranceType: null,
      },
      {
        label: '明',
        status: 'wrong',
        kind: 'replace',
        expected: '明',
        actual: '民',
        expectedPinyin: 'ming',
        actualPinyin: 'min',
        accentHint: true,
        toleranceType: null,
      },
      {
        label: '月',
        status: 'wrong',
        kind: 'replace',
        expected: '月',
        actual: '乐',
        expectedPinyin: 'yue',
        actualPinyin: 'le',
        accentHint: false,
      },
      {
        label: '光',
        status: 'missing',
        kind: 'delete',
        expected: '光',
        expectedPinyin: 'guang',
      },
      {
        label: '啊',
        status: 'extra',
        kind: 'insert',
        actual: '啊',
        actualPinyin: 'a',
      },
    ]);
  });

  it('mapGradingResponse falls back to rawResult.details and transcript when ops/transcription are absent', () => {
    const voiceBody = sampleGradingResponse({
      rawResult: {
        transcript: 'hello world',
        details: [
          {
            status: 'REPLACE',
            expected_token: 'hello',
            actual_token: 'hallo',
            expected_phonetic: 'hello',
            actual_phonetic: 'hallo',
          },
        ],
      },
    });

    const mapped = mapGradingResponse(voiceBody, 'voice_recite');
    expect(mapped.transcript).toBe('hello world');
    expect(mapped.items).toEqual([
      {
        label: 'hello',
        status: 'wrong',
        kind: 'replace',
        expected: 'hello',
        actual: 'hallo',
        expectedPinyin: 'hello',
        actualPinyin: 'hallo',
      },
    ]);
  });

  it('mapGradingResponse returns empty items for empty rawResult and unknown outcomes', () => {
    const emptyBody: GradingApiResponse = {
      attemptId: 'att-empty',
      status: 'PASSED',
      score: 100,
      passed: true,
      hasMistakes: false,
      wrongItems: [],
      rawResult: {},
      progress: {
        progressOutcome: { outcome: 'SOMETHING_ELSE' },
      },
    };

    const voiceMapped = mapGradingResponse(emptyBody, 'voice_recite');
    expect(voiceMapped.items).toEqual([]);
    expect(voiceMapped.progressOutcome).toBeNull();
    expect(voiceMapped.nextDueDate).toBeNull();
    expect(voiceMapped.nextIntervalDays).toBeNull();

    const visionMapped = mapGradingResponse(emptyBody, 'vision_blanks');
    expect(visionMapped.items).toEqual([]);
    expect(visionMapped.handwriting).toBeUndefined();
    expect(visionMapped.comment).toBeUndefined();
  });
});
