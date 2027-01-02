/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError } from '@topeetop/shared-core';
import type { FastifyInstance } from 'fastify';
import { createMediaHubApp, type MediaHubAppDeps } from '../../src/app.js';
import type {
  ClientAppRow,
  GetTtsJobResponse,
  MatchBatchResponse,
  SubmitTtsJobResponse,
  VoiceCatalogItem,
} from '../../src/types/index.js';
import type { ExecuteAsyncTtsJobResult } from '../../src/services/MediaHubTtsService.js';

const ACTIVE_APP: ClientAppRow = {
  id: 'app123456789',
  app_code: 'vipaa_prod',
  env: 'PROD',
  key_hash: 'a'.repeat(64),
  callback_secret_current_ref: 'vipaa_prod_v2',
  callback_secret_previous_ref: 'vipaa_prod_v1',
  allowed_callback_hosts: ['api.vipaa.topee.top'],
  daily_budget_fen: 5000,
  status: 'ACTIVE',
  created_at: '2027-01-01T00:00:00.000Z',
  updated_at: '2027-01-01T00:00:00.000Z',
};

const VALID_APP_KEY = 'mh_live_valid_app_key_001';
const DISABLED_APP_KEY = 'mh_live_disabled_app_key_002';
const INTERNAL_PSK = 'relay_super_secret_psk_2027';

interface TestHarness {
  app: FastifyInstance;
  authenticateApp: jest.Mock<Promise<ClientAppRow>, [string]>;
  listPublicVoices: jest.Mock<Promise<VoiceCatalogItem[]>, [string | undefined]>;
  matchBatch: jest.Mock<Promise<MatchBatchResponse>, [ClientAppRow, unknown]>;
  submitTtsJob: jest.Mock<Promise<SubmitTtsJobResponse>, [ClientAppRow, unknown]>;
  getJobStatus: jest.Mock<Promise<GetTtsJobResponse>, [ClientAppRow, string]>;
  executeAsyncTtsJob: jest.Mock<
    Promise<ExecuteAsyncTtsJobResult>,
    [string, string | undefined]
  >;
  checkDatabaseHealth: jest.Mock<Promise<boolean>, []>;
}

async function createTestHarness(
  overrides: Partial<MediaHubAppDeps> = {},
): Promise<TestHarness> {
  const authenticateApp = jest.fn<Promise<ClientAppRow>, [string]>(
    async (apiKey: string) => {
      if (apiKey === VALID_APP_KEY) {
        return ACTIVE_APP;
      }
      if (apiKey === DISABLED_APP_KEY) {
        throw new ApiError(
          'Client application is disabled',
          403,
          'CLIENT_APP_DISABLED',
        );
      }
      throw new ApiError('Invalid application API key', 401, 'UNAUTHORIZED_APP');
    },
  );

  const listPublicVoices = jest.fn<
    Promise<VoiceCatalogItem[]>,
    [string | undefined]
  >(async (locale) => {
    const all: VoiceCatalogItem[] = [
      {
        voice_code: 'ZH_FEMALE_STANDARD',
        locale: 'zh-CN',
        is_default: true,
        primary_provider: 'DASHSCOPE',
      },
      {
        voice_code: 'EN_FEMALE_STANDARD',
        locale: 'en-US',
        is_default: true,
        primary_provider: 'GOOGLE',
      },
    ];
    return locale ? all.filter((v) => v.locale === locale) : all;
  });

  const matchBatch = jest.fn<
    Promise<MatchBatchResponse>,
    [ClientAppRow, unknown]
  >(async () => ({
    items: [
      {
        item_id: 'step-1',
        content_hash: 'e3b0c442'.repeat(8),
        matched: true,
        asset_id: 'ast987654321',
        audio_url: 'https://img.topee.top/audio/shared/e3b0c442_v1.mp3',
        audio_duration_sec: 6.4,
      },
      {
        item_id: 'step-2',
        content_hash: '9f86d081'.repeat(8),
        matched: false,
      },
    ],
  }));

  const submitTtsJob = jest.fn<
    Promise<SubmitTtsJobResponse>,
    [ClientAppRow, unknown]
  >();

  const getJobStatus = jest.fn<
    Promise<GetTtsJobResponse>,
    [ClientAppRow, string]
  >(async (_app, jobId) => ({
    job_id: jobId,
    business_ref: 'vipaa:step:abc123def456',
    status: 'SUCCEEDED',
    asset_id: 'ast555666777',
    content_hash: '9f86d081'.repeat(8),
    audio_url: 'https://img.topee.top/audio/shared/9f86d081_v1.mp3',
    error_code: null,
    usage: {
      provider: 'DASHSCOPE',
      is_cache_hit: false,
      audio_duration_sec: 8.25,
      input_char_count: 32,
      input_tokens: 45,
      output_tokens: 198,
    },
    expires_at: '2027-01-02T15:48:00.000Z',
    completed_at: '2027-01-02T15:45:12.400Z',
  }));

  const executeAsyncTtsJob = jest.fn<
    Promise<ExecuteAsyncTtsJobResult>,
    [string, string | undefined]
  >(async (jobId) => ({
    jobId,
    status: 'SUCCEEDED',
    assetId: 'ast555666777',
    audioUrl: 'https://img.topee.top/audio/shared/9f86d081_v1.mp3',
    callbackDelivered: true,
  }));

  const checkDatabaseHealth = jest.fn<Promise<boolean>, []>(async () => true);

  const app = await createMediaHubApp({
    authAndBudgetService: { authenticateApp },
    voiceRoutingService: { listPublicVoices },
    mediaHubTtsService: {
      matchBatch,
      submitTtsJob,
      getJobStatus,
      executeAsyncTtsJob,
    },
    internalPsks: [INTERNAL_PSK],
    checkDatabaseHealth,
    logger: false,
    ...overrides,
  });

  return {
    app,
    authenticateApp,
    listPublicVoices,
    matchBatch,
    submitTtsJob,
    getJobStatus,
    executeAsyncTtsJob,
    checkDatabaseHealth,
  };
}

describe('Media Hub HTTP & Internal Worker Routes', () => {
  let harness: TestHarness;

  beforeEach(async () => {
    harness = await createTestHarness();
  });

  afterEach(async () => {
    await harness.app.close();
  });

  describe('GET /health', () => {
    it('returns ok status with connected database', async () => {
      const response = await harness.app.inject({
        method: 'GET',
        url: '/health',
      });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({
        status: 'ok',
        service: 'media-hub',
        schema: 'audio',
        db: 'connected',
      });
    });

    it('returns degraded status when database health check fails', async () => {
      harness.checkDatabaseHealth.mockRejectedValueOnce(
        new Error('PG connection timeout'),
      );

      const response = await harness.app.inject({
        method: 'GET',
        url: '/health',
      });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({
        status: 'degraded',
        service: 'media-hub',
        schema: 'audio',
        db: 'error',
      });
    });
  });

  describe('X-App-Key authentication guard (401 / 403)', () => {
    it('rejects requests without X-App-Key with 401 UNAUTHORIZED_APP', async () => {
      const response = await harness.app.inject({
        method: 'GET',
        url: '/api/media-hub/v1/voices',
      });

      expect(response.statusCode).toBe(401);
      expect(response.json()).toEqual({
        error: {
          code: 'UNAUTHORIZED_APP',
          message: 'Missing X-App-Key authentication header',
        },
      });
    });

    it('rejects requests with invalid X-App-Key with 401 UNAUTHORIZED_APP', async () => {
      const response = await harness.app.inject({
        method: 'GET',
        url: '/api/media-hub/v1/voices',
        headers: { 'x-app-key': 'wrong-key' },
      });

      expect(response.statusCode).toBe(401);
      expect(response.json()).toEqual({
        error: {
          code: 'UNAUTHORIZED_APP',
          message: 'Invalid application API key',
        },
      });
    });

    it('rejects disabled client apps with 403 CLIENT_APP_DISABLED', async () => {
      const response = await harness.app.inject({
        method: 'GET',
        url: '/api/media-hub/v1/voices',
        headers: { 'x-app-key': DISABLED_APP_KEY },
      });

      expect(response.statusCode).toBe(403);
      expect(response.json()).toEqual({
        error: {
          code: 'CLIENT_APP_DISABLED',
          message: 'Client application is disabled',
        },
      });
    });
  });

  describe('GET /api/media-hub/v1/voices', () => {
    it('returns filtered logical voices for locale=zh-CN', async () => {
      const response = await harness.app.inject({
        method: 'GET',
        url: '/api/media-hub/v1/voices?locale=zh-CN',
        headers: { 'x-app-key': VALID_APP_KEY },
      });

      expect(response.statusCode).toBe(200);
      expect(harness.listPublicVoices).toHaveBeenCalledWith('zh-CN');
      expect(response.json()).toEqual({
        voices: [
          {
            voice_code: 'ZH_FEMALE_STANDARD',
            locale: 'zh-CN',
            is_default: true,
            primary_provider: 'DASHSCOPE',
          },
        ],
      });
    });

    it('rejects invalid locale or unexpected query keys with 400 VALIDATION_ERROR', async () => {
      const invalidLocale = await harness.app.inject({
        method: 'GET',
        url: '/api/media-hub/v1/voices?locale=fr-FR',
        headers: { 'x-app-key': VALID_APP_KEY },
      });
      expect(invalidLocale.statusCode).toBe(400);
      expect(invalidLocale.json().error.code).toBe('VALIDATION_ERROR');

      const unknownQuery = await harness.app.inject({
        method: 'GET',
        url: '/api/media-hub/v1/voices?locale=en-US&extra=1',
        headers: { 'x-app-key': VALID_APP_KEY },
      });
      expect(unknownQuery.statusCode).toBe(400);
      expect(unknownQuery.json().error.code).toBe('VALIDATION_ERROR');
    });
  });

  describe('POST /api/media-hub/v1/tts/match-batch', () => {
    it('returns matched/unmatched batch results with HTTP 200', async () => {
      const response = await harness.app.inject({
        method: 'POST',
        url: '/api/media-hub/v1/tts/match-batch',
        headers: { 'x-app-key': VALID_APP_KEY },
        payload: {
          items: [
            {
              item_id: 'step-1',
              text: '床前明月光',
              locale: 'zh-CN',
              voice_code: 'ZH_FEMALE_STANDARD',
            },
            {
              item_id: 'step-2',
              text: 'Hello world.',
              locale: 'en-US',
              voice_code: 'EN_FEMALE_STANDARD',
            },
          ],
        },
      });

      expect(response.statusCode).toBe(200);
      expect(harness.matchBatch).toHaveBeenCalledTimes(1);
      expect(response.json().items).toHaveLength(2);
      expect(response.json().items[0].matched).toBe(true);
      expect(response.json().items[1].matched).toBe(false);
    });

    it('rejects empty batch, oversized batch (>300), and unknown fields with 400', async () => {
      const emptyBatch = await harness.app.inject({
        method: 'POST',
        url: '/api/media-hub/v1/tts/match-batch',
        headers: { 'x-app-key': VALID_APP_KEY },
        payload: { items: [] },
      });
      expect(emptyBatch.statusCode).toBe(400);
      expect(emptyBatch.json().error.code).toBe('VALIDATION_ERROR');

      const oversizedItems = Array.from({ length: 301 }, (_, idx) => ({
        item_id: `item-${idx}`,
        text: 'hello',
        locale: 'en-US',
        voice_code: 'EN_FEMALE_STANDARD',
      }));
      const oversizedBatch = await harness.app.inject({
        method: 'POST',
        url: '/api/media-hub/v1/tts/match-batch',
        headers: { 'x-app-key': VALID_APP_KEY },
        payload: { items: oversizedItems },
      });
      expect(oversizedBatch.statusCode).toBe(400);
      expect(oversizedBatch.json().error.code).toBe('VALIDATION_ERROR');

      const extraField = await harness.app.inject({
        method: 'POST',
        url: '/api/media-hub/v1/tts/match-batch',
        headers: { 'x-app-key': VALID_APP_KEY },
        payload: {
          items: [
            {
              text: 'hello',
              locale: 'en-US',
              voice_code: 'EN_FEMALE_STANDARD',
            },
          ],
          unexpected: true,
        },
      });
      expect(extraField.statusCode).toBe(400);
      expect(extraField.json().error.code).toBe('VALIDATION_ERROR');
    });
  });

  describe('POST /api/media-hub/v1/tts/jobs', () => {
    it('returns HTTP 200 with snake_case CACHE_HIT payload on shared library hit', async () => {
      const cacheHitResponse: SubmitTtsJobResponse = {
        job_id: 'job123456789',
        business_ref: 'vipaa:step:abc123def456',
        status: 'CACHE_HIT',
        asset_id: 'ast987654321',
        content_hash: 'e3b0c442'.repeat(8),
        audio_url: 'https://img.topee.top/audio/shared/e3b0c442_v1.mp3',
        usage: {
          provider: 'DASHSCOPE',
          is_cache_hit: true,
          audio_duration_sec: 6.4,
          input_char_count: 24,
          input_tokens: 0,
          output_tokens: 0,
        },
      };
      harness.submitTtsJob.mockResolvedValueOnce(cacheHitResponse);

      const response = await harness.app.inject({
        method: 'POST',
        url: '/api/media-hub/v1/tts/jobs',
        headers: { 'x-app-key': VALID_APP_KEY },
        payload: {
          text: '床前明月光，疑是地上霜。',
          locale: 'zh-CN',
          voice_code: 'ZH_FEMALE_STANDARD',
          business_ref: 'vipaa:step:abc123def456',
          callback_url:
            'https://api.vipaa.topee.top/api/vipaa/v1/internal/callbacks/media-hub',
        },
      });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual(cacheHitResponse);
    });

    it('returns HTTP 202 with snake_case QUEUED payload on cache miss', async () => {
      const queuedResponse: SubmitTtsJobResponse = {
        job_id: 'job223456789',
        business_ref: 'vipaa:step:abc123def456',
        status: 'QUEUED',
        content_hash: '9f86d081'.repeat(8),
        expires_at: '2027-01-02T15:48:00.000Z',
      };
      harness.submitTtsJob.mockResolvedValueOnce(queuedResponse);

      const response = await harness.app.inject({
        method: 'POST',
        url: '/api/media-hub/v1/tts/jobs',
        headers: { 'x-app-key': VALID_APP_KEY },
        payload: {
          text: '举头望明月，低头思故乡。',
          locale: 'zh-CN',
          voice_code: 'ZH_FEMALE_STANDARD',
          business_ref: 'vipaa:step:abc123def456',
        },
      });

      expect(response.statusCode).toBe(202);
      expect(response.json()).toEqual(queuedResponse);
    });

    it('rejects strict schema violations with 400 VALIDATION_ERROR', async () => {
      const response = await harness.app.inject({
        method: 'POST',
        url: '/api/media-hub/v1/tts/jobs',
        headers: { 'x-app-key': VALID_APP_KEY },
        payload: {
          text: 'Hello',
          locale: 'en-US',
          voice_code: 'EN_FEMALE_STANDARD',
          provider: 'GOOGLE', // Unknown strict field
        },
      });

      expect(response.statusCode).toBe(400);
      expect(response.json().error.code).toBe('VALIDATION_ERROR');
    });

    it('maps service ApiError (e.g. 429 DAILY_BUDGET_EXCEEDED) to standard error envelope', async () => {
      harness.submitTtsJob.mockRejectedValueOnce(
        new ApiError(
          'Daily TTS budget limit exceeded for scope',
          429,
          'DAILY_BUDGET_EXCEEDED',
        ),
      );

      const response = await harness.app.inject({
        method: 'POST',
        url: '/api/media-hub/v1/tts/jobs',
        headers: { 'x-app-key': VALID_APP_KEY },
        payload: {
          text: 'Hello world',
          locale: 'en-US',
          voice_code: 'EN_FEMALE_STANDARD',
        },
      });

      expect(response.statusCode).toBe(429);
      expect(response.json()).toEqual({
        error: {
          code: 'DAILY_BUDGET_EXCEEDED',
          message: 'Daily TTS budget limit exceeded for scope',
        },
      });
    });
  });

  describe('GET /api/media-hub/v1/tts/jobs/:jobId', () => {
    it('returns snake_case job status and usage', async () => {
      const response = await harness.app.inject({
        method: 'GET',
        url: '/api/media-hub/v1/tts/jobs/job223456789',
        headers: { 'x-app-key': VALID_APP_KEY },
      });

      expect(response.statusCode).toBe(200);
      expect(harness.getJobStatus).toHaveBeenCalledWith(
        ACTIVE_APP,
        'job223456789',
      );
      expect(response.json()).toMatchObject({
        job_id: 'job223456789',
        status: 'SUCCEEDED',
        asset_id: 'ast555666777',
        usage: {
          provider: 'DASHSCOPE',
          is_cache_hit: false,
          audio_duration_sec: 8.25,
          input_char_count: 32,
          input_tokens: 45,
          output_tokens: 198,
        },
      });
    });

    it('returns 404 TTS_JOB_NOT_FOUND when job does not exist or belongs to another app', async () => {
      harness.getJobStatus.mockRejectedValueOnce(
        new ApiError('TTS job not found', 404, 'TTS_JOB_NOT_FOUND'),
      );

      const response = await harness.app.inject({
        method: 'GET',
        url: '/api/media-hub/v1/tts/jobs/job999999999',
        headers: { 'x-app-key': VALID_APP_KEY },
      });

      expect(response.statusCode).toBe(404);
      expect(response.json()).toEqual({
        error: {
          code: 'TTS_JOB_NOT_FOUND',
          message: 'TTS job not found',
        },
      });
    });
  });

  describe('POST /api/media-hub/v1/internal/tasks/tts', () => {
    it('rejects missing or invalid PSK with 401 INTERNAL_AUTH_FAILED', async () => {
      const missingPsk = await harness.app.inject({
        method: 'POST',
        url: '/api/media-hub/v1/internal/tasks/tts',
        payload: { jobId: 'job223456789' },
      });
      expect(missingPsk.statusCode).toBe(401);
      expect(missingPsk.json().error.code).toBe('INTERNAL_AUTH_FAILED');

      const wrongShortPsk = await harness.app.inject({
        method: 'POST',
        url: '/api/media-hub/v1/internal/tasks/tts',
        headers: { 'x-task-relay-psk': 'short' },
        payload: { jobId: 'job223456789' },
      });
      expect(wrongShortPsk.statusCode).toBe(401);
      expect(wrongShortPsk.json().error.code).toBe('INTERNAL_AUTH_FAILED');

      const wrongSameLengthPsk = await harness.app.inject({
        method: 'POST',
        url: '/api/media-hub/v1/internal/tasks/tts',
        headers: {
          authorization: `Bearer ${'x'.repeat(INTERNAL_PSK.length)}`,
        },
        payload: { jobId: 'job223456789' },
      });
      expect(wrongSameLengthPsk.statusCode).toBe(401);
      expect(wrongSameLengthPsk.json().error.code).toBe('INTERNAL_AUTH_FAILED');
    });

    it('accepts x-task-relay-psk with camelCase TaskRelay payload and returns HTTP 200', async () => {
      const response = await harness.app.inject({
        method: 'POST',
        url: '/api/media-hub/v1/internal/tasks/tts',
        headers: { 'x-task-relay-psk': INTERNAL_PSK },
        payload: {
          jobId: 'job223456789',
          contentHash: '9f86d081'.repeat(8),
          locale: 'zh-CN',
          voiceCode: 'ZH_FEMALE_STANDARD',
          text: '床前明月光',
        },
      });

      expect(response.statusCode).toBe(200);
      expect(harness.executeAsyncTtsJob).toHaveBeenCalledWith(
        'job223456789',
        '床前明月光',
      );
      expect(response.json()).toEqual({
        ok: true,
        job_id: 'job223456789',
        status: 'SUCCEEDED',
        asset_id: 'ast555666777',
        audio_url: 'https://img.topee.top/audio/shared/9f86d081_v1.mp3',
        callback_delivered: true,
      });
    });

    it('accepts Authorization: Bearer <psk> and snake_case { job_id } payload', async () => {
      harness.executeAsyncTtsJob.mockResolvedValueOnce({
        jobId: 'job333444555',
        status: 'CACHE_HIT',
        assetId: 'ast111222333',
        audioUrl: 'https://img.topee.top/audio/shared/abc_v1.mp3',
        callbackDelivered: true,
      });

      const response = await harness.app.inject({
        method: 'POST',
        url: '/api/media-hub/v1/internal/tasks/tts',
        headers: { authorization: `Bearer ${INTERNAL_PSK}` },
        payload: { job_id: 'job333444555' },
      });

      expect(response.statusCode).toBe(200);
      expect(harness.executeAsyncTtsJob).toHaveBeenCalledWith(
        'job333444555',
        undefined,
      );
      expect(response.json()).toEqual({
        ok: true,
        job_id: 'job333444555',
        status: 'CACHE_HIT',
        asset_id: 'ast111222333',
        audio_url: 'https://img.topee.top/audio/shared/abc_v1.mp3',
        callback_delivered: true,
      });
    });

    it('returns HTTP 200 even on terminal FAILED and ALREADY_FINALIZED to stop TaskRelay silent retries', async () => {
      harness.executeAsyncTtsJob.mockResolvedValueOnce({
        jobId: 'job_failed_01',
        status: 'FAILED',
        errorCode: 'PROVIDER_SYNTHESIS_FAILED',
        callbackDelivered: true,
      });

      const failedResponse = await harness.app.inject({
        method: 'POST',
        url: '/api/media-hub/v1/internal/tasks/tts',
        headers: { 'x-task-relay-psk': INTERNAL_PSK },
        payload: { jobId: 'job_failed_01' },
      });

      expect(failedResponse.statusCode).toBe(200);
      expect(failedResponse.json()).toEqual({
        ok: false,
        job_id: 'job_failed_01',
        status: 'FAILED',
        error_code: 'PROVIDER_SYNTHESIS_FAILED',
        callback_delivered: true,
      });

      harness.executeAsyncTtsJob.mockResolvedValueOnce({
        jobId: 'job_done_02',
        status: 'ALREADY_FINALIZED',
        assetId: 'ast555666777',
      });

      const finalizedResponse = await harness.app.inject({
        method: 'POST',
        url: '/api/media-hub/v1/internal/tasks/tts',
        headers: { 'x-task-relay-psk': INTERNAL_PSK },
        payload: { jobId: 'job_done_02' },
      });

      expect(finalizedResponse.statusCode).toBe(200);
      expect(finalizedResponse.json()).toEqual({
        ok: true,
        job_id: 'job_done_02',
        status: 'ALREADY_FINALIZED',
        asset_id: 'ast555666777',
      });
    });

    it('rejects strict validation failures on internal route with 400 VALIDATION_ERROR', async () => {
      const missingJobId = await harness.app.inject({
        method: 'POST',
        url: '/api/media-hub/v1/internal/tasks/tts',
        headers: { 'x-task-relay-psk': INTERNAL_PSK },
        payload: {},
      });
      expect(missingJobId.statusCode).toBe(400);
      expect(missingJobId.json().error.code).toBe('VALIDATION_ERROR');

      const extraField = await harness.app.inject({
        method: 'POST',
        url: '/api/media-hub/v1/internal/tasks/tts',
        headers: { 'x-task-relay-psk': INTERNAL_PSK },
        payload: { jobId: 'job123', injectedField: 'bad' },
      });
      expect(extraField.statusCode).toBe(400);
      expect(extraField.json().error.code).toBe('VALIDATION_ERROR');
    });
  });
});
