/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { DatabaseService } from '@topeetop/shared-core';
import type {
  AudioStorageUploader,
  MediaTaskEnqueuer,
  TtsProviderAdapter,
} from '../../src/adapters/types.js';
import {
  ClientAppMapper,
  DailyProviderCostMapper,
  GlobalAudioAssetMapper,
  MediaJobMapper,
  VoiceRouteMapper,
  type DbClient,
} from '../../src/db/index.js';
import {
  AppAuthAndBudgetService,
  type DnsLookupFn,
} from '../../src/services/AppAuthAndBudgetService.js';
import {
  MediaHubTtsService,
  type TransactionRunner,
} from '../../src/services/MediaHubTtsService.js';
import { VoiceRoutingService } from '../../src/services/VoiceRoutingService.js';
import { WebhookDispatcherService } from '../../src/services/WebhookDispatcherService.js';
import type {
  ClientAppRow,
  GlobalAudioAssetRow,
  MediaJobRow,
  TtsProviderCode,
  VoiceRouteRow,
} from '../../src/types/index.js';
import { computeAudioContentHash } from '../../src/utils/normalization.utils.js';

function createValidMp3Buffer(frameCount = 50): Buffer {
  // 50 MPEG-2 Layer3 24kHz mono frames = 50 * 0.024s = 1.20s exact
  const frames: Buffer[] = [];
  for (let i = 0; i < frameCount; i += 1) {
    const frame = Buffer.alloc(192, 0xaa);
    frame[0] = 0xff;
    frame[1] = 0xf3;
    frame[2] = (8 << 4) | (1 << 2);
    frame[3] = 3 << 6;
    frames.push(frame);
  }
  return Buffer.concat(frames);
}

function makeApp(overrides: Partial<ClientAppRow> = {}): ClientAppRow {
  return {
    id: 'app123456789',
    app_code: 'vipaa-prod',
    env: 'PROD',
    key_hash: 'a'.repeat(64),
    callback_secret_current_ref: 'vipaa_prod_v2',
    callback_secret_previous_ref: null,
    allowed_callback_hosts: ['api.vipaa.topee.top'],
    daily_budget_fen: 5000,
    status: 'ACTIVE',
    created_at: new Date('2027-01-01T00:00:00.000Z'),
    updated_at: new Date('2027-01-01T00:00:00.000Z'),
    ...overrides,
  };
}

function makeVoiceRoute(overrides: Partial<VoiceRouteRow> = {}): VoiceRouteRow {
  return {
    voice_code: 'ZH_FEMALE_STANDARD',
    locale: 'zh-CN',
    is_default: true,
    enabled: true,
    is_experimental: false,
    primary_provider: 'DASHSCOPE',
    provider_model: 'qwen-audio-3.1-tts-flash',
    provider_voice: 'longanhuan_v3.1',
    fallback_provider: null,
    provider_config: { format: 'mp3', sampleRate: 24000 },
    created_at: new Date('2027-01-01T00:00:00.000Z'),
    updated_at: new Date('2027-01-01T00:00:00.000Z'),
    ...overrides,
  };
}

function makeAsset(overrides: Partial<GlobalAudioAssetRow> = {}): GlobalAudioAssetRow {
  const hash = overrides.content_hash ?? computeAudioContentHash('床前明月光', 'zh-CN', 'ZH_FEMALE_STANDARD');
  return {
    id: 'ast123456789',
    content_hash: hash,
    revision: 1,
    locale: 'zh-CN',
    voice_code: 'ZH_FEMALE_STANDARD',
    normalized_text: '床前明月光',
    char_count: 5,
    status: 'GENERATING',
    provider: null,
    storage_key: null,
    public_url: null,
    audio_duration_sec: null,
    last_error_code: null,
    last_accessed_at: null,
    created_at: new Date('2027-01-02T15:00:00.000Z'),
    updated_at: new Date('2027-01-02T15:00:00.000Z'),
    ...overrides,
  };
}

function makeJob(overrides: Partial<MediaJobRow> = {}): MediaJobRow {
  const hash = overrides.content_hash ?? computeAudioContentHash('床前明月光', 'zh-CN', 'ZH_FEMALE_STANDARD');
  return {
    id: 'job123456789',
    asset_id: null,
    content_hash: hash,
    app_code: 'vipaa-prod',
    env: 'PROD',
    business_ref: 'vipaa:step:1',
    callback_url: 'https://api.vipaa.topee.top/callbacks/media-hub',
    callback_status: 'PENDING',
    callback_attempts: 0,
    trigger_mode: 'ASYNC_WORKER',
    status: 'QUEUED',
    locale: 'zh-CN',
    voice_code: 'ZH_FEMALE_STANDARD',
    provider: 'DASHSCOPE',
    input_char_count: 5,
    audio_duration_sec: null,
    input_tokens: null,
    output_tokens: null,
    reserved_cost_fen: 5,
    estimated_cost_fen: 0,
    error_code: null,
    stat_date: '2027-01-02',
    started_at: new Date('2027-01-02T15:00:00.000Z'),
    expires_at: new Date('2027-01-02T15:03:00.000Z'),
    completed_at: null,
    duration_ms: null,
    created_at: new Date('2027-01-02T15:00:00.000Z'),
    ...overrides,
  };
}

function buildTestHarness(options?: { now?: () => Date; dnsLookup?: DnsLookupFn }) {
  const mockDbBase = {
    executeQuery: jest.fn().mockResolvedValue([]),
  } as unknown as DatabaseService;

  const txClient: DbClient = {
    query: jest.fn().mockResolvedValue({ rows: [], rowCount: 0 }),
  };

  const db: TransactionRunner = {
    executeTx: jest.fn(async (cb) => cb(txClient)),
  };

  const clientAppMapper = new ClientAppMapper(mockDbBase);
  const dailyProviderCostMapper = new DailyProviderCostMapper(mockDbBase);
  const voiceRouteMapper = new VoiceRouteMapper(mockDbBase);
  const globalAudioAssetMapper = new GlobalAudioAssetMapper(mockDbBase);
  const mediaJobMapper = new MediaJobMapper(mockDbBase);

  const authAndBudgetService = new AppAuthAndBudgetService({
    clientAppMapper,
    dailyProviderCostMapper,
    globalProdDailyBudgetFen: 5000,
    dnsLookup: options?.dnsLookup ?? (async () => [{ address: '203.0.113.10', family: 4 }]),
  });

  const voiceRoutingService = new VoiceRoutingService({
    voiceRouteMapper,
  });

  const dashscopeAdapter: TtsProviderAdapter = {
    provider: 'DASHSCOPE',
    synthesize: jest.fn(),
  };
  const googleAdapter: TtsProviderAdapter = {
    provider: 'GOOGLE',
    synthesize: jest.fn(),
  };
  const providerAdapters = new Map<TtsProviderCode, TtsProviderAdapter>([
    ['DASHSCOPE', dashscopeAdapter],
    ['GOOGLE', googleAdapter],
  ]);

  const storageUploader: AudioStorageUploader = {
    upload: jest.fn(async (input) => ({
      storageKey: input.storageKey,
      publicUrl: `https://img.topee.top/${input.storageKey}`,
    })),
  };

  const taskEnqueuer: MediaTaskEnqueuer = {
    enqueueTtsJob: jest.fn().mockResolvedValue({ taskId: 'tr-1' }),
  };

  const webhookDispatcher = {
    dispatch: jest.fn().mockResolvedValue({ delivered: true, attempts: 1, lastStatusCode: 200 }),
  } as unknown as WebhookDispatcherService;

  const service = new MediaHubTtsService({
    db,
    globalAudioAssetMapper,
    mediaJobMapper,
    authAndBudgetService,
    voiceRoutingService,
    providerAdapters,
    storageUploader,
    taskEnqueuer,
    webhookDispatcher,
    now: options?.now ?? (() => new Date('2027-01-02T15:00:00.000Z')),
  });

  return {
    service,
    db,
    txClient,
    clientAppMapper,
    dailyProviderCostMapper,
    voiceRouteMapper,
    globalAudioAssetMapper,
    mediaJobMapper,
    authAndBudgetService,
    voiceRoutingService,
    dashscopeAdapter,
    googleAdapter,
    storageUploader,
    taskEnqueuer,
    webhookDispatcher,
  };
}

describe('MediaHubTtsService', () => {
  describe('matchBatch', () => {
    it('performs a single batch query for READY assets with zero synthesis or enqueue', async () => {
      const h = buildTestHarness();
      const hash1 = computeAudioContentHash('床前明月光', 'zh-CN', 'ZH_FEMALE_STANDARD');
      const hash2 = computeAudioContentHash('Apple.', 'en-US', 'EN_FEMALE_STANDARD');

      const findReadySpy = jest
        .spyOn(h.globalAudioAssetMapper, 'findReadyByContentHashes')
        .mockResolvedValue([
          makeAsset({
            id: 'ast111111111',
            content_hash: hash1,
            status: 'READY',
            public_url: `https://img.topee.top/audio/shared/${hash1}_v1.mp3`,
            audio_duration_sec: '3.25',
          }),
        ]);

      const result = await h.service.matchBatch(makeApp(), [
        { item_id: 'q1', text: '床前明月光', locale: 'zh-CN', voice_code: 'ZH_FEMALE_STANDARD' },
        { item_id: 'q2', text: 'Apple.', locale: 'en-US', voice_code: 'EN_FEMALE_STANDARD' },
      ]);

      expect(findReadySpy).toHaveBeenCalledTimes(1);
      expect(findReadySpy).toHaveBeenCalledWith([hash1, hash2]);
      expect(h.taskEnqueuer.enqueueTtsJob).not.toHaveBeenCalled();
      expect(result).toEqual({
        items: [
          {
            item_id: 'q1',
            content_hash: hash1,
            matched: true,
            asset_id: 'ast111111111',
            audio_url: `https://img.topee.top/audio/shared/${hash1}_v1.mp3`,
            audio_duration_sec: 3.25,
          },
          {
            item_id: 'q2',
            content_hash: hash2,
            matched: false,
          },
        ],
      });
    });

    it('rejects empty batch or >300 items with 400 INVALID_BATCH_SIZE', async () => {
      const h = buildTestHarness();
      await expect(h.service.matchBatch(makeApp(), [])).rejects.toMatchObject({
        statusCode: 400,
        errorCode: 'INVALID_BATCH_SIZE',
      });

      const tooMany = Array.from({ length: 301 }, (_, i) => ({
        text: `word ${i}`,
        locale: 'en-US',
        voice_code: 'EN_FEMALE_STANDARD',
      }));
      await expect(h.service.matchBatch(makeApp(), tooMany)).rejects.toMatchObject({
        statusCode: 400,
        errorCode: 'INVALID_BATCH_SIZE',
      });
    });
  });

  describe('submitTtsJob', () => {
    it('returns synchronous CACHE_HIT (200 shape) with zero budget reservation when READY asset exists', async () => {
      const h = buildTestHarness();
      const app = makeApp();
      const hash = computeAudioContentHash('床前明月光', 'zh-CN', 'ZH_FEMALE_STANDARD');

      jest.spyOn(h.voiceRoutingService, 'resolveRoute').mockResolvedValue(makeVoiceRoute());
      jest.spyOn(h.globalAudioAssetMapper, 'findByContentHash').mockResolvedValue(
        makeAsset({
          id: 'ast999999999',
          content_hash: hash,
          status: 'READY',
          provider: 'DASHSCOPE',
          public_url: `https://img.topee.top/audio/shared/${hash}_v1.mp3`,
          audio_duration_sec: 4.2,
        }),
      );
      jest.spyOn(h.mediaJobMapper, 'createCacheHitJob').mockResolvedValue(
        makeJob({
          id: 'job_hit_0001',
          asset_id: 'ast999999999',
          status: 'CACHE_HIT',
          reserved_cost_fen: 0,
        }),
      );
      const recordHitSpy = jest
        .spyOn(h.authAndBudgetService, 'recordCacheHitInTx')
        .mockResolvedValue({} as never);
      const reserveSpy = jest.spyOn(h.authAndBudgetService, 'reserveBudgetInTx');

      const res = await h.service.submitTtsJob(app, {
        text: '床前明月光',
        locale: 'zh-CN',
        voice_code: 'ZH_FEMALE_STANDARD',
        business_ref: 'vipaa:step:abc',
      });

      expect(res).toEqual({
        job_id: 'job_hit_0001',
        business_ref: 'vipaa:step:abc',
        status: 'CACHE_HIT',
        asset_id: 'ast999999999',
        content_hash: hash,
        audio_url: `https://img.topee.top/audio/shared/${hash}_v1.mp3`,
        usage: {
          provider: 'DASHSCOPE',
          is_cache_hit: true,
          audio_duration_sec: 4.2,
          input_char_count: 5,
          input_tokens: 0,
          output_tokens: 0,
        },
      });
      expect(reserveSpy).not.toHaveBeenCalled();
      expect(recordHitSpy).toHaveBeenCalledTimes(1);
      expect(h.taskEnqueuer.enqueueTtsJob).not.toHaveBeenCalled();
    });

    it('pivots to CACHE_HIT without reserving budget when concurrent upsert conflict reads READY asset', async () => {
      const h = buildTestHarness();
      const app = makeApp();
      const hash = computeAudioContentHash('床前明月光', 'zh-CN', 'ZH_FEMALE_STANDARD');

      jest.spyOn(h.voiceRoutingService, 'resolveRoute').mockResolvedValue(makeVoiceRoute());
      jest
        .spyOn(h.globalAudioAssetMapper, 'findByContentHash')
        // Pre-check sees null
        .mockResolvedValueOnce(null)
        // Inside TX after upsert conflict, sees READY!
        .mockResolvedValueOnce(
          makeAsset({
            id: 'ast_race_001',
            content_hash: hash,
            status: 'READY',
            provider: 'DASHSCOPE',
            public_url: `https://img.topee.top/audio/shared/${hash}_v1.mp3`,
            audio_duration_sec: 3.1,
          }),
        );
      jest
        .spyOn(h.globalAudioAssetMapper, 'upsertGeneratingPlaceholder')
        .mockResolvedValue(null);
      jest.spyOn(h.mediaJobMapper, 'createCacheHitJob').mockResolvedValue(
        makeJob({ id: 'job_race_hit', status: 'CACHE_HIT', asset_id: 'ast_race_001' }),
      );
      jest.spyOn(h.authAndBudgetService, 'recordCacheHitInTx').mockResolvedValue({} as never);
      const reserveSpy = jest.spyOn(h.authAndBudgetService, 'reserveBudgetInTx');

      const res = await h.service.submitTtsJob(app, {
        text: '床前明月光',
        locale: 'zh-CN',
        voice_code: 'ZH_FEMALE_STANDARD',
      });

      expect(res.status).toBe('CACHE_HIT');
      expect(reserveSpy).not.toHaveBeenCalled();
      expect(h.taskEnqueuer.enqueueTtsJob).not.toHaveBeenCalled();
    });

    it('reserves budget in short TX, creates QUEUED job (+180s expiry), and enqueues via TaskRelay', async () => {
      const h = buildTestHarness();
      const app = makeApp();
      const hash = computeAudioContentHash('床前明月光', 'zh-CN', 'ZH_FEMALE_STANDARD');

      jest.spyOn(h.voiceRoutingService, 'resolveRoute').mockResolvedValue(makeVoiceRoute());
      jest.spyOn(h.globalAudioAssetMapper, 'findByContentHash').mockResolvedValue(null);
      jest
        .spyOn(h.globalAudioAssetMapper, 'upsertGeneratingPlaceholder')
        .mockResolvedValue(makeAsset({ id: 'ast_new_0001', content_hash: hash }));
      const reserveSpy = jest
        .spyOn(h.authAndBudgetService, 'reserveBudgetInTx')
        .mockResolvedValue({} as never);
      jest.spyOn(h.mediaJobMapper, 'createQueuedJob').mockResolvedValue(
        makeJob({
          id: 'job_q_000001',
          content_hash: hash,
          expires_at: new Date('2027-01-02T15:03:00.000Z'),
        }),
      );

      const res = await h.service.submitTtsJob(app, {
        text: '床前明月光',
        locale: 'zh-CN',
        voice_code: 'ZH_FEMALE_STANDARD',
        business_ref: 'vipaa:step:99',
        callback_url: 'https://api.vipaa.topee.top/callbacks/media-hub',
      });

      expect(res).toEqual({
        job_id: 'job_q_000001',
        business_ref: 'vipaa:step:99',
        status: 'QUEUED',
        content_hash: hash,
        expires_at: '2027-01-02T15:03:00.000Z',
      });
      expect(reserveSpy).toHaveBeenCalledTimes(1);
      expect(h.taskEnqueuer.enqueueTtsJob).toHaveBeenCalledWith({
        jobId: 'job_q_000001',
        contentHash: hash,
        locale: 'zh-CN',
        voiceCode: 'ZH_FEMALE_STANDARD',
        text: '床前明月光',
      });
    });

    it('compensates enqueue failure by marking job FAILED, refunding reserved budget, marking asset FAILED, and throwing 503', async () => {
      const h = buildTestHarness();
      const app = makeApp();
      const hash = computeAudioContentHash('床前明月光', 'zh-CN', 'ZH_FEMALE_STANDARD');

      jest.spyOn(h.voiceRoutingService, 'resolveRoute').mockResolvedValue(makeVoiceRoute());
      jest.spyOn(h.globalAudioAssetMapper, 'findByContentHash').mockResolvedValue(null);
      jest
        .spyOn(h.globalAudioAssetMapper, 'upsertGeneratingPlaceholder')
        .mockResolvedValue(makeAsset({ id: 'ast_fail_001', content_hash: hash }));
      jest.spyOn(h.authAndBudgetService, 'reserveBudgetInTx').mockResolvedValue({} as never);
      jest.spyOn(h.mediaJobMapper, 'createQueuedJob').mockResolvedValue(
        makeJob({ id: 'job_enq_fail', content_hash: hash, reserved_cost_fen: 1 }),
      );
      (h.taskEnqueuer.enqueueTtsJob as jest.Mock).mockRejectedValue(
        new Error('TaskRelay down'),
      );

      const markFailedSpy = jest
        .spyOn(h.mediaJobMapper, 'markFailed')
        .mockResolvedValue(makeJob({ id: 'job_enq_fail', status: 'FAILED', error_code: 'TTS_ENQUEUE_FAILED' }));
      const refundSpy = jest
        .spyOn(h.authAndBudgetService, 'refundReservedBudgetInTx')
        .mockResolvedValue(null);
      const assetFailSpy = jest
        .spyOn(h.globalAudioAssetMapper, 'markFailedIfGenerating')
        .mockResolvedValue(null);

      await expect(
        h.service.submitTtsJob(app, {
          text: '床前明月光',
          locale: 'zh-CN',
          voice_code: 'ZH_FEMALE_STANDARD',
        }),
      ).rejects.toMatchObject({
        statusCode: 503,
        errorCode: 'TTS_ENQUEUE_FAILED',
      });

      expect(markFailedSpy).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'job_enq_fail', errorCode: 'TTS_ENQUEUE_FAILED' }),
        h.txClient,
      );
      expect(refundSpy).toHaveBeenCalledWith(
        app,
        { costDate: '2027-01-02', provider: 'DASHSCOPE', reservedCostFen: 1 },
        h.txClient,
      );
      expect(assetFailSpy).toHaveBeenCalledWith('ast_fail_001', 'TTS_ENQUEUE_FAILED', h.txClient);
    });
  });

  describe('getJobStatus', () => {
    it('lazily recovers expired (>180s) QUEUED/SYNTHESIZING jobs to FAILED (TTS_JOB_TIMEOUT) and refunds reserved budget', async () => {
      const h = buildTestHarness({
        now: () => new Date('2027-01-02T15:05:00.000Z'), // past expires_at 15:03:00
      });
      const app = makeApp();
      const expiredJob = makeJob({
        id: 'job_timeout1',
        status: 'SYNTHESIZING',
        reserved_cost_fen: 8,
        expires_at: new Date('2027-01-02T15:03:00.000Z'),
      });
      const timedOutJob = makeJob({
        ...expiredJob,
        status: 'FAILED',
        error_code: 'TTS_JOB_TIMEOUT',
        completed_at: new Date('2027-01-02T15:05:00.000Z'),
      });

      jest.spyOn(h.mediaJobMapper, 'findByIdAndAppCode').mockResolvedValue(expiredJob);
      const markTimeoutSpy = jest
        .spyOn(h.mediaJobMapper, 'markTimedOutIfExpired')
        .mockResolvedValue(timedOutJob);
      const refundSpy = jest
        .spyOn(h.authAndBudgetService, 'refundReservedBudgetInTx')
        .mockResolvedValue(null);
      jest
        .spyOn(h.globalAudioAssetMapper, 'findByContentHash')
        .mockResolvedValue(makeAsset({ id: 'ast_to_001', status: 'GENERATING' }));
      const assetFailSpy = jest
        .spyOn(h.globalAudioAssetMapper, 'markFailedIfGenerating')
        .mockResolvedValue(null);

      const res = await h.service.getJobStatus(app, 'job_timeout1');

      expect(res.status).toBe('FAILED');
      expect(res.error_code).toBe('TTS_JOB_TIMEOUT');
      expect(markTimeoutSpy).toHaveBeenCalledWith('job_timeout1', 'TTS_JOB_TIMEOUT', h.txClient);
      expect(refundSpy).toHaveBeenCalledWith(
        { app_code: 'vipaa-prod', env: 'PROD' },
        { costDate: '2027-01-02', provider: 'DASHSCOPE', reservedCostFen: 8 },
        h.txClient,
      );
      expect(assetFailSpy).toHaveBeenCalledWith('ast_to_001', 'TTS_JOB_TIMEOUT', h.txClient);
    });

    it('rejects cross-app job lookup (IDOR protection) with 404', async () => {
      const h = buildTestHarness();
      jest.spyOn(h.mediaJobMapper, 'findByIdAndAppCode').mockResolvedValue(null);

      await expect(
        h.service.getJobStatus(makeApp({ app_code: 'other-app' }), 'job123456789'),
      ).rejects.toMatchObject({ statusCode: 404, errorCode: 'TTS_JOB_NOT_FOUND' });
    });
  });

  describe('executeAsyncTtsJob', () => {
    it('synthesizes audio, validates MP3 frames, uploads immutable key, reconciles delta (actual - reserved), and dispatches webhook', async () => {
      const h = buildTestHarness({
        now: () => new Date('2027-01-02T15:00:04.000Z'),
      });
      const hash = computeAudioContentHash('床前明月光', 'zh-CN', 'ZH_FEMALE_STANDARD');
      const job = makeJob({
        id: 'job_worker_1',
        content_hash: hash,
        reserved_cost_fen: 5,
      });
      const asset = makeAsset({ id: 'ast_w_001', content_hash: hash, revision: 1, status: 'GENERATING' });

      jest.spyOn(h.mediaJobMapper, 'findById').mockResolvedValue(job);
      jest.spyOn(h.voiceRoutingService, 'resolveRoute').mockResolvedValue(makeVoiceRoute());
      jest.spyOn(h.globalAudioAssetMapper, 'findByContentHash').mockResolvedValue(asset);
      jest.spyOn(h.mediaJobMapper, 'markSynthesizing').mockResolvedValue({ ...job, status: 'SYNTHESIZING' });
      (h.dashscopeAdapter.synthesize as jest.Mock).mockResolvedValue({
        audioBuffer: createValidMp3Buffer(50), // exact 1.20s
        charCount: 5,
        inputTokens: 45,
        outputTokens: 198,
        estimatedCostFen: 3, // actual=3, reserved=5 => delta = -2
      });
      const markReadySpy = jest.spyOn(h.globalAudioAssetMapper, 'markReady').mockResolvedValue({
        ...asset,
        status: 'READY',
        provider: 'DASHSCOPE',
        storage_key: `audio/shared/${hash}_v1.mp3`,
        public_url: `https://img.topee.top/audio/shared/${hash}_v1.mp3`,
        audio_duration_sec: 1.2,
      });
      jest.spyOn(h.mediaJobMapper, 'markSucceeded').mockResolvedValue({
        ...job,
        status: 'SUCCEEDED',
        asset_id: asset.id,
        estimated_cost_fen: 3,
      });
      const settleDeltaSpy = jest
        .spyOn(h.authAndBudgetService, 'settleBudgetDeltaInTx')
        .mockResolvedValue(null);
      jest.spyOn(h.authAndBudgetService, 'getAppByCode').mockResolvedValue(makeApp());
      const updateCbSpy = jest
        .spyOn(h.mediaJobMapper, 'updateCallbackDelivery')
        .mockResolvedValue(null);

      const result = await h.service.executeAsyncTtsJob('job_worker_1');

      expect(result).toEqual({
        jobId: 'job_worker_1',
        status: 'SUCCEEDED',
        assetId: 'ast_w_001',
        audioUrl: `https://img.topee.top/audio/shared/${hash}_v1.mp3`,
        callbackDelivered: true,
      });
      expect(markReadySpy).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'ast_w_001',
          revision: 1,
          provider: 'DASHSCOPE',
          storageKey: `audio/shared/${hash}_v1.mp3`,
          audioDurationSec: 1.2,
        }),
        h.txClient,
      );
      expect(settleDeltaSpy).toHaveBeenCalledWith(
        { app_code: 'vipaa-prod', env: 'PROD' },
        {
          costDate: '2027-01-02',
          provider: 'DASHSCOPE',
          reservedCostFen: 5,
          actualCostFen: 3,
          inputCharCount: 5,
          inputTokens: 45,
          outputTokens: 198,
        },
        h.txClient,
      );
      expect(h.webhookDispatcher.dispatch).toHaveBeenCalledWith(
        expect.objectContaining({
          event: 'tts.job.completed',
          jobId: 'job_worker_1',
          secretRef: 'vipaa_prod_v2',
          payload: expect.objectContaining({
            status: 'SUCCEEDED',
            usage: {
              provider: 'DASHSCOPE',
              is_cache_hit: false,
              audio_duration_sec: 1.2,
              input_char_count: 5,
              input_tokens: 45,
              output_tokens: 198,
            },
          }),
        }),
      );
      expect(updateCbSpy).toHaveBeenCalledWith({
        id: 'job_worker_1',
        callbackStatus: 'DELIVERED',
        callbackAttempts: 1,
      });
    });

    it('omits input_tokens and output_tokens in Google TTS webhook usage', async () => {
      const h = buildTestHarness();
      const hash = computeAudioContentHash('watch', 'en-US', 'EN_FEMALE_STANDARD');
      const job = makeJob({
        id: 'job_google_1',
        content_hash: hash,
        locale: 'en-US',
        voice_code: 'EN_FEMALE_STANDARD',
        provider: 'GOOGLE',
        reserved_cost_fen: 2,
      });
      const asset = makeAsset({
        id: 'ast_g_001',
        content_hash: hash,
        locale: 'en-US',
        voice_code: 'EN_FEMALE_STANDARD',
        normalized_text: 'watch',
        revision: 1,
      });

      jest.spyOn(h.mediaJobMapper, 'findById').mockResolvedValue(job);
      jest.spyOn(h.voiceRoutingService, 'resolveRoute').mockResolvedValue(
        makeVoiceRoute({
          voice_code: 'EN_FEMALE_STANDARD',
          locale: 'en-US',
          primary_provider: 'GOOGLE',
          provider_model: 'google-tts-v1beta1',
          provider_voice: 'en-US-Neural2-C',
        }),
      );
      jest.spyOn(h.globalAudioAssetMapper, 'findByContentHash').mockResolvedValue(asset);
      jest.spyOn(h.mediaJobMapper, 'markSynthesizing').mockResolvedValue(job);
      (h.googleAdapter.synthesize as jest.Mock).mockResolvedValue({
        audioBuffer: createValidMp3Buffer(25), // 0.60s
        charCount: 5,
        estimatedCostFen: 1,
      });
      jest.spyOn(h.globalAudioAssetMapper, 'markReady').mockResolvedValue({
        ...asset,
        status: 'READY',
        provider: 'GOOGLE',
        public_url: `https://img.topee.top/audio/shared/${hash}_v1.mp3`,
        audio_duration_sec: 0.6,
      });
      jest.spyOn(h.mediaJobMapper, 'markSucceeded').mockResolvedValue({ ...job, status: 'SUCCEEDED' });
      jest.spyOn(h.authAndBudgetService, 'settleBudgetDeltaInTx').mockResolvedValue(null);
      jest.spyOn(h.authAndBudgetService, 'getAppByCode').mockResolvedValue(makeApp());
      jest.spyOn(h.mediaJobMapper, 'updateCallbackDelivery').mockResolvedValue(null);

      await h.service.executeAsyncTtsJob('job_google_1');

      const dispatchCall = (h.webhookDispatcher.dispatch as jest.Mock).mock.calls[0]?.[0] as {
        payload: { usage: Record<string, unknown> };
      };
      expect(dispatchCall.payload.usage).toEqual({
        provider: 'GOOGLE',
        is_cache_hit: false,
        audio_duration_sec: 0.6,
        input_char_count: 5,
      });
      expect('input_tokens' in dispatchCall.payload.usage).toBe(false);
      expect('output_tokens' in dispatchCall.payload.usage).toBe(false);
    });

    it('rejects corrupt/non-MPEG provider output without uploading to COS, marks FAILED, and refunds reserved budget', async () => {
      const h = buildTestHarness();
      const job = makeJob({ id: 'job_bad_mp3', reserved_cost_fen: 6 });
      const asset = makeAsset({ id: 'ast_bad_001', status: 'GENERATING' });

      jest.spyOn(h.mediaJobMapper, 'findById').mockResolvedValue(job);
      jest.spyOn(h.voiceRoutingService, 'resolveRoute').mockResolvedValue(makeVoiceRoute());
      jest.spyOn(h.globalAudioAssetMapper, 'findByContentHash').mockResolvedValue(asset);
      jest.spyOn(h.mediaJobMapper, 'markSynthesizing').mockResolvedValue(job);
      // Provider returns garbage non-MP3 bytes (e.g., HTML error page)
      (h.dashscopeAdapter.synthesize as jest.Mock).mockResolvedValue({
        audioBuffer: Buffer.from('<html>502 Bad Gateway</html>', 'utf8'),
        charCount: 5,
        inputTokens: 10,
        outputTokens: 20,
        estimatedCostFen: 1,
      });
      const markFailedSpy = jest
        .spyOn(h.mediaJobMapper, 'markFailed')
        .mockResolvedValue({ ...job, status: 'FAILED', error_code: 'INVALID_MP3_AUDIO' });
      const assetFailSpy = jest
        .spyOn(h.globalAudioAssetMapper, 'markFailedIfGenerating')
        .mockResolvedValue(null);
      const refundSpy = jest
        .spyOn(h.authAndBudgetService, 'refundReservedBudgetInTx')
        .mockResolvedValue(null);
      jest.spyOn(h.authAndBudgetService, 'getAppByCode').mockResolvedValue(makeApp());
      jest.spyOn(h.mediaJobMapper, 'updateCallbackDelivery').mockResolvedValue(null);

      const res = await h.service.executeAsyncTtsJob('job_bad_mp3');

      expect(res).toEqual({
        jobId: 'job_bad_mp3',
        status: 'FAILED',
        errorCode: 'INVALID_MP3_AUDIO',
        callbackDelivered: true,
      });
      // Must NOT pollute COS or mark READY
      expect(h.storageUploader.upload).not.toHaveBeenCalled();
      expect(markFailedSpy).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'job_bad_mp3', errorCode: 'INVALID_MP3_AUDIO' }),
        h.txClient,
      );
      expect(assetFailSpy).toHaveBeenCalledWith('ast_bad_001', 'INVALID_MP3_AUDIO', h.txClient);
      expect(refundSpy).toHaveBeenCalledWith(
        { app_code: 'vipaa-prod', env: 'PROD' },
        { costDate: '2027-01-02', provider: 'DASHSCOPE', reservedCostFen: 6 },
        h.txClient,
      );
    });

    it('rebuilds ARCHIVED asset with revision+1 into immutable _v2.mp3 path', async () => {
      const h = buildTestHarness();
      const hash = computeAudioContentHash('床前明月光', 'zh-CN', 'ZH_FEMALE_STANDARD');
      const job = makeJob({ id: 'job_rebuild1', content_hash: hash });
      const archivedAsset = makeAsset({
        id: 'ast_arch_001',
        content_hash: hash,
        status: 'ARCHIVED',
        revision: 1,
      });
      const bumpedAsset = makeAsset({
        id: 'ast_arch_001',
        content_hash: hash,
        status: 'GENERATING',
        revision: 2,
      });

      jest.spyOn(h.mediaJobMapper, 'findById').mockResolvedValue(job);
      jest.spyOn(h.voiceRoutingService, 'resolveRoute').mockResolvedValue(makeVoiceRoute());
      jest.spyOn(h.globalAudioAssetMapper, 'findByContentHash').mockResolvedValue(archivedAsset);
      jest.spyOn(h.mediaJobMapper, 'markSynthesizing').mockResolvedValue(job);
      jest
        .spyOn(h.globalAudioAssetMapper, 'upsertGeneratingPlaceholder')
        .mockResolvedValue(bumpedAsset);
      (h.dashscopeAdapter.synthesize as jest.Mock).mockResolvedValue({
        audioBuffer: createValidMp3Buffer(50),
        charCount: 5,
        inputTokens: 20,
        outputTokens: 80,
        estimatedCostFen: 2,
      });
      jest.spyOn(h.globalAudioAssetMapper, 'markReady').mockResolvedValue({
        ...bumpedAsset,
        status: 'READY',
        storage_key: `audio/shared/${hash}_v2.mp3`,
        public_url: `https://img.topee.top/audio/shared/${hash}_v2.mp3`,
        audio_duration_sec: 1.2,
      });
      jest.spyOn(h.mediaJobMapper, 'markSucceeded').mockResolvedValue({ ...job, status: 'SUCCEEDED' });
      jest.spyOn(h.authAndBudgetService, 'settleBudgetDeltaInTx').mockResolvedValue(null);
      jest.spyOn(h.authAndBudgetService, 'getAppByCode').mockResolvedValue(makeApp());
      jest.spyOn(h.mediaJobMapper, 'updateCallbackDelivery').mockResolvedValue(null);

      const res = await h.service.executeAsyncTtsJob('job_rebuild1');

      expect(res.status).toBe('SUCCEEDED');
      expect(res.audioUrl).toBe(`https://img.topee.top/audio/shared/${hash}_v2.mp3`);
      expect(h.storageUploader.upload).toHaveBeenCalledWith(
        expect.objectContaining({
          storageKey: `audio/shared/${hash}_v2.mp3`,
        }),
      );
    });

    it('handles secondary CACHE_HIT inside worker by refunding reserved budget and delivering CACHE_HIT webhook', async () => {
      const h = buildTestHarness();
      const hash = computeAudioContentHash('床前明月光', 'zh-CN', 'ZH_FEMALE_STANDARD');
      const job = makeJob({ id: 'job_sec_hit1', content_hash: hash, reserved_cost_fen: 4 });
      const readyAsset = makeAsset({
        id: 'ast_ready_99',
        content_hash: hash,
        status: 'READY',
        provider: 'DASHSCOPE',
        public_url: `https://img.topee.top/audio/shared/${hash}_v1.mp3`,
        audio_duration_sec: 2.4,
      });

      jest.spyOn(h.mediaJobMapper, 'findById').mockResolvedValue(job);
      jest.spyOn(h.voiceRoutingService, 'resolveRoute').mockResolvedValue(makeVoiceRoute());
      jest.spyOn(h.globalAudioAssetMapper, 'findByContentHash').mockResolvedValue(readyAsset);
      jest.spyOn(h.mediaJobMapper, 'markCacheHitFromQueue').mockResolvedValue({
        ...job,
        status: 'CACHE_HIT',
        asset_id: readyAsset.id,
      });
      const refundSpy = jest
        .spyOn(h.authAndBudgetService, 'refundReservedBudgetInTx')
        .mockResolvedValue(null);
      const recordHitSpy = jest
        .spyOn(h.authAndBudgetService, 'recordCacheHitInTx')
        .mockResolvedValue({} as never);
      jest.spyOn(h.authAndBudgetService, 'getAppByCode').mockResolvedValue(makeApp());
      jest.spyOn(h.mediaJobMapper, 'updateCallbackDelivery').mockResolvedValue(null);

      const res = await h.service.executeAsyncTtsJob('job_sec_hit1');

      expect(res).toEqual({
        jobId: 'job_sec_hit1',
        status: 'CACHE_HIT',
        assetId: 'ast_ready_99',
        audioUrl: `https://img.topee.top/audio/shared/${hash}_v1.mp3`,
        callbackDelivered: true,
      });
      expect(h.dashscopeAdapter.synthesize).not.toHaveBeenCalled();
      expect(refundSpy).toHaveBeenCalledWith(
        { app_code: 'vipaa-prod', env: 'PROD' },
        { costDate: '2027-01-02', provider: 'DASHSCOPE', reservedCostFen: 4 },
        h.txClient,
      );
      expect(recordHitSpy).toHaveBeenCalledTimes(1);
    });

    it('is idempotent on already-finalized jobs and concurrent terminal races (no double billing or duplicate webhooks)', async () => {
      const h = buildTestHarness();

      // Case 1: Job is already SUCCEEDED when TaskRelay retries
      jest.spyOn(h.mediaJobMapper, 'findById').mockResolvedValueOnce(
        makeJob({ id: 'job_done_001', status: 'SUCCEEDED', asset_id: 'ast_1' }),
      );
      const settleSpy = jest.spyOn(h.authAndBudgetService, 'settleBudgetDeltaInTx');

      const res1 = await h.service.executeAsyncTtsJob('job_done_001');
      expect(res1).toEqual({
        jobId: 'job_done_001',
        status: 'ALREADY_FINALIZED',
        assetId: 'ast_1',
      });
      expect(h.dashscopeAdapter.synthesize).not.toHaveBeenCalled();
      expect(settleSpy).not.toHaveBeenCalled();
      expect(h.webhookDispatcher.dispatch).not.toHaveBeenCalled();

      // Case 2: Stale worker loses markSucceeded race (returns null) -> MUST NOT call markReady, settleBudgetDeltaInTx, or webhook!
      const job2 = makeJob({ id: 'job_race_fin', status: 'QUEUED' });
      const asset2 = makeAsset({ id: 'ast_race_fin', status: 'GENERATING', revision: 1 });
      jest.spyOn(h.mediaJobMapper, 'findById').mockResolvedValueOnce(job2);
      jest.spyOn(h.voiceRoutingService, 'resolveRoute').mockResolvedValue(makeVoiceRoute());
      jest.spyOn(h.globalAudioAssetMapper, 'findByContentHash').mockResolvedValue(asset2);
      jest.spyOn(h.mediaJobMapper, 'markSynthesizing').mockResolvedValue(job2);
      (h.dashscopeAdapter.synthesize as jest.Mock).mockResolvedValue({
        audioBuffer: createValidMp3Buffer(25),
        charCount: 5,
        inputTokens: 10,
        outputTokens: 20,
        estimatedCostFen: 2,
      });
      const markReadySpy = jest.spyOn(h.globalAudioAssetMapper, 'markReady');
      jest.spyOn(h.mediaJobMapper, 'markSucceeded').mockResolvedValue(null);

      const res2 = await h.service.executeAsyncTtsJob('job_race_fin');
      expect(res2).toEqual({
        jobId: 'job_race_fin',
        status: 'ALREADY_FINALIZED',
        assetId: 'ast_race_fin',
      });
      expect(markReadySpy).not.toHaveBeenCalled();
      expect(settleSpy).not.toHaveBeenCalled();
      expect(h.webhookDispatcher.dispatch).not.toHaveBeenCalled();

      // Case 3: markSynthesizing returns null because job already timed out -> immediately returns ALREADY_FINALIZED without calling TTS!
      const job3 = makeJob({ id: 'job_already_to', status: 'QUEUED' });
      jest
        .spyOn(h.mediaJobMapper, 'findById')
        .mockResolvedValueOnce(job3)
        .mockResolvedValueOnce({ ...job3, status: 'FAILED', error_code: 'TTS_JOB_TIMEOUT' });
      jest.spyOn(h.globalAudioAssetMapper, 'findByContentHash').mockResolvedValue(asset2);
      jest.spyOn(h.mediaJobMapper, 'markSynthesizing').mockResolvedValueOnce(null);
      (h.dashscopeAdapter.synthesize as jest.Mock).mockClear();

      const res3 = await h.service.executeAsyncTtsJob('job_already_to');
      expect(res3).toEqual({
        jobId: 'job_already_to',
        status: 'ALREADY_FINALIZED',
        errorCode: 'TTS_JOB_TIMEOUT',
      });
      expect(h.dashscopeAdapter.synthesize).not.toHaveBeenCalled();
    });

    it('isolates post-terminal webhook errors without invoking settleJobFailure or throwing to TaskRelay', async () => {
      const h = buildTestHarness();
      const hash = computeAudioContentHash('床前明月光', 'zh-CN', 'ZH_FEMALE_STANDARD');
      const job = makeJob({ id: 'job_wh_err_1', content_hash: hash, reserved_cost_fen: 5 });
      const asset = makeAsset({ id: 'ast_wh_err_1', content_hash: hash, revision: 1 });

      jest.spyOn(h.mediaJobMapper, 'findById').mockResolvedValue(job);
      jest.spyOn(h.voiceRoutingService, 'resolveRoute').mockResolvedValue(makeVoiceRoute());
      jest.spyOn(h.globalAudioAssetMapper, 'findByContentHash').mockResolvedValue(asset);
      jest.spyOn(h.mediaJobMapper, 'markSynthesizing').mockResolvedValue(job);
      (h.dashscopeAdapter.synthesize as jest.Mock).mockResolvedValue({
        audioBuffer: createValidMp3Buffer(25),
        charCount: 5,
        inputTokens: 10,
        outputTokens: 20,
        estimatedCostFen: 2,
      });
      jest.spyOn(h.mediaJobMapper, 'markSucceeded').mockResolvedValue({ ...job, status: 'SUCCEEDED' });
      jest.spyOn(h.globalAudioAssetMapper, 'markReady').mockResolvedValue({
        ...asset,
        status: 'READY',
        public_url: `https://img.topee.top/audio/shared/${hash}_v1.mp3`,
        audio_duration_sec: 0.6,
      });
      jest.spyOn(h.authAndBudgetService, 'settleBudgetDeltaInTx').mockResolvedValue(null);
      // Simulate post-settlement unexpected crash in webhook lookup / delivery / bookkeeping
      jest.spyOn(h.authAndBudgetService, 'getAppByCode').mockRejectedValue(new Error('PG connection dropped'));
      const updateCbSpy = jest
        .spyOn(h.mediaJobMapper, 'updateCallbackDelivery')
        .mockRejectedValue(new Error('PG write failed'));
      const markFailedSpy = jest.spyOn(h.mediaJobMapper, 'markFailed');
      const refundSpy = jest.spyOn(h.authAndBudgetService, 'refundReservedBudgetInTx');

      const res = await h.service.executeAsyncTtsJob('job_wh_err_1');

      expect(res).toEqual({
        jobId: 'job_wh_err_1',
        status: 'SUCCEEDED',
        assetId: 'ast_wh_err_1',
        audioUrl: `https://img.topee.top/audio/shared/${hash}_v1.mp3`,
        callbackDelivered: false,
      });
      expect(updateCbSpy).toHaveBeenCalledWith({
        id: 'job_wh_err_1',
        callbackStatus: 'FAILED',
        callbackAttempts: 0,
      });
      expect(markFailedSpy).not.toHaveBeenCalled();
      expect(refundSpy).not.toHaveBeenCalled();
    });

    it('re-validates callback whitelist and DNS before webhook dispatch, blocking DNS rebinding to private IP', async () => {
      const h = buildTestHarness({
        dnsLookup: async () => [{ address: '169.254.169.254', family: 4 }],
      });
      const hash = computeAudioContentHash('床前明月光', 'zh-CN', 'ZH_FEMALE_STANDARD');
      const job = makeJob({ id: 'job_rebind_1', content_hash: hash, reserved_cost_fen: 5 });
      const asset = makeAsset({ id: 'ast_rebind_1', content_hash: hash, revision: 1 });

      jest.spyOn(h.mediaJobMapper, 'findById').mockResolvedValue(job);
      jest.spyOn(h.voiceRoutingService, 'resolveRoute').mockResolvedValue(makeVoiceRoute());
      jest.spyOn(h.globalAudioAssetMapper, 'findByContentHash').mockResolvedValue(asset);
      jest.spyOn(h.mediaJobMapper, 'markSynthesizing').mockResolvedValue(job);
      (h.dashscopeAdapter.synthesize as jest.Mock).mockResolvedValue({
        audioBuffer: createValidMp3Buffer(25),
        charCount: 5,
        inputTokens: 10,
        outputTokens: 20,
        estimatedCostFen: 2,
      });
      jest.spyOn(h.mediaJobMapper, 'markSucceeded').mockResolvedValue({ ...job, status: 'SUCCEEDED' });
      jest.spyOn(h.globalAudioAssetMapper, 'markReady').mockResolvedValue({
        ...asset,
        status: 'READY',
        public_url: `https://img.topee.top/audio/shared/${hash}_v1.mp3`,
        audio_duration_sec: 0.6,
      });
      jest.spyOn(h.authAndBudgetService, 'settleBudgetDeltaInTx').mockResolvedValue(null);
      jest.spyOn(h.authAndBudgetService, 'getAppByCode').mockResolvedValue(makeApp());
      const updateCbSpy = jest
        .spyOn(h.mediaJobMapper, 'updateCallbackDelivery')
        .mockResolvedValue(null);

      const res = await h.service.executeAsyncTtsJob('job_rebind_1');

      expect(res).toEqual({
        jobId: 'job_rebind_1',
        status: 'SUCCEEDED',
        assetId: 'ast_rebind_1',
        audioUrl: `https://img.topee.top/audio/shared/${hash}_v1.mp3`,
        callbackDelivered: false,
      });
      // Must NOT dispatch webhook when DNS resolves to cloud metadata IP!
      expect(h.webhookDispatcher.dispatch).not.toHaveBeenCalled();
      expect(updateCbSpy).toHaveBeenCalledWith({
        id: 'job_rebind_1',
        callbackStatus: 'FAILED',
        callbackAttempts: 0,
      });
    });
  });
});
