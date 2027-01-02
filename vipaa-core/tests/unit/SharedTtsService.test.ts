/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { DatabaseService } from '@topeetop/shared-core';
import {
  buildSharedTtsAudioKey,
  computeTtsContentHash,
  getDefaultVoice,
  listEnabledVoices,
  normalizeTtsStatus,
  normalizeTtsText,
  resolveVoice,
  SharedTtsService,
  TtsAudioAssetMapper,
  TtsGenerationJobMapper,
  TaskStepMapper,
  type DailyAiQuotaMapper,
  type MediaService,
  type QuotaAndBreakerService,
  type TtsAudioAssetRow,
  type TtsGenerationJobRow,
  type TtsJobCompletionHook,
} from '../../src/index.js';
import type { DbClient } from '../../src/db/BaseMapper.js';

function createMockDb(impl?: jest.Mock) {
  const executeQuery = impl ?? jest.fn().mockResolvedValue([]);
  const txClient: DbClient = {
    query: jest.fn(async (sql: string, params?: unknown[]) => {
      const rows = await executeQuery(sql, params);
      return { rows, rowCount: Array.isArray(rows) ? rows.length : 0 };
    }),
  };
  const db = {
    executeQuery,
    executeTx: jest.fn(async <T>(fn: (client: DbClient) => Promise<T>) => fn(txClient)),
  } as unknown as DatabaseService;

  return { db, executeQuery, txClient };
}

function makeAsset(overrides?: Partial<TtsAudioAssetRow>): TtsAudioAssetRow {
  const now = new Date('2027-01-02T10:00:00.000Z');
  return {
    id: 'AST000000001',
    content_hash: computeTtsContentHash('Hello world', 'en-US', 'EN_FEMALE_STANDARD'),
    locale: 'en-US',
    voice_code: 'EN_FEMALE_STANDARD',
    normalized_text: 'Hello world',
    char_count: 11,
    status: 'READY',
    audio_key: 'tts/shared/abc.mp3',
    audio_duration_ms: 1500,
    last_error_code: null,
    last_accessed_at: now,
    created_at: now,
    updated_at: now,
    ...overrides,
  };
}

function makeJob(overrides?: Partial<TtsGenerationJobRow>): TtsGenerationJobRow {
  const now = new Date('2027-01-02T10:00:00.000Z');
  return {
    id: 'JOB000000001',
    asset_id: 'AST000000001',
    content_hash: computeTtsContentHash('Hello world', 'en-US', 'EN_FEMALE_STANDARD'),
    source_module: 'M1_CONTENT',
    source_object_id: 'STP000000001',
    triggered_by_account_id: 'ACC000000001',
    trigger_mode: 'MANUAL_GENERATE',
    outcome_type: 'SYNTHESIZING',
    status: 'SYNTHESIZING',
    locale: 'en-US',
    voice_code: 'EN_FEMALE_STANDARD',
    char_count: 11,
    quota_consumed: true,
    estimated_cost_fen: 0,
    error_code: null,
    stat_date: '2027-01-02',
    started_at: now,
    expires_at: new Date(now.getTime() + 180_000),
    completed_at: null,
    duration_ms: null,
    created_at: now,
    ...overrides,
  };
}

describe('ttsHash.utils & voiceCatalog', () => {
  test('normalizes whitespace and NFKC width consistently', () => {
    expect(normalizeTtsText('  Ｈｅｌｌｏ\n\t  world  ')).toBe('Hello world');
  });

  test('computes deterministic hash sensitive to locale and voiceCode', () => {
    const h1 = computeTtsContentHash('你好   世界', 'zh-CN', 'ZH_FEMALE_STANDARD');
    const h2 = computeTtsContentHash('你好 世界', 'zh-CN', 'ZH_FEMALE_STANDARD');
    const h3 = computeTtsContentHash('你好 世界', 'zh-CN', 'ZH_MALE_STANDARD');
    const h4 = computeTtsContentHash('你好 世界', 'en-US', 'ZH_FEMALE_STANDARD');

    expect(h1).toBe(h2);
    expect(h1).toHaveLength(64);
    expect(h1).not.toBe(h3);
    expect(h1).not.toBe(h4);
    expect(buildSharedTtsAudioKey(h1)).toBe(`tts/shared/${h1}.mp3`);
  });

  test('maps legacy tts statuses cleanly', () => {
    expect(normalizeTtsStatus('DRAFT_ON_DEMAND')).toBe('NONE');
    expect(normalizeTtsStatus('DEFERRED_TOMORROW')).toBe('NONE');
    expect(normalizeTtsStatus('PENDING')).toBe('GENERATING');
    expect(normalizeTtsStatus('READY')).toBe('READY');
    expect(normalizeTtsStatus('FAILED')).toBe('FAILED');
  });

  test('resolves enabled voices and rejects disabled voices', () => {
    expect(getDefaultVoice('zh-CN').voiceCode).toBe('ZH_FEMALE_STANDARD');
    expect(getDefaultVoice('zh-CN').providerVoice).toBe('longanhuan_v3.1');
    expect(listEnabledVoices('zh-CN').map((v) => v.voiceCode)).toEqual([
      'ZH_FEMALE_STANDARD',
    ]);
    expect(resolveVoice('en-US', undefined).voiceCode).toBe('EN_FEMALE_STANDARD');
    expect(() => resolveVoice('zh-CN', 'ZH_MALE_STANDARD')).toThrow(
      /disabled or invalid/i,
    );
  });
});

describe('TTS Mappers & TaskStepMapper audio helpers', () => {
  test('TtsAudioAssetMapper upsertGeneratingPlaceholder includes FAILED/ARCHIVED guard', async () => {
    const { db, executeQuery } = createMockDb(jest.fn().mockResolvedValue([]));
    const mapper = new TtsAudioAssetMapper(db);

    const row = await mapper.upsertGeneratingPlaceholder({
      contentHash: 'a'.repeat(64),
      locale: 'zh-CN',
      voiceCode: 'ZH_FEMALE_STANDARD',
      normalizedText: '春眠不觉晓',
      charCount: 5,
    });

    expect(row).toBeNull();
    const [sql] = executeQuery.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('vipaa.tts_audio_assets');
    expect(sql).toContain("IN ('FAILED', 'ARCHIVED')");
  });

  test('TtsGenerationJobMapper createCacheHitJobsBatch uses single multi-row INSERT', async () => {
    const { db, executeQuery } = createMockDb(jest.fn().mockResolvedValue([makeJob()]));
    const mapper = new TtsGenerationJobMapper(db);

    await mapper.createCacheHitJobsBatch([
      {
        assetId: 'AST000000001',
        contentHash: 'a'.repeat(64),
        sourceModule: 'M1_CONTENT',
        sourceObjectId: 'STP000000001',
        triggeredByAccountId: 'ACC000000001',
        triggerMode: 'AUTO_MATCH',
        locale: 'zh-CN',
        voiceCode: 'ZH_FEMALE_STANDARD',
        charCount: 5,
        statDate: '2027-01-02',
      },
      {
        assetId: 'AST000000002',
        contentHash: 'b'.repeat(64),
        sourceModule: 'M1_CONTENT',
        sourceObjectId: 'STP000000002',
        triggeredByAccountId: 'ACC000000001',
        triggerMode: 'AUTO_MATCH',
        locale: 'zh-CN',
        voiceCode: 'ZH_FEMALE_STANDARD',
        charCount: 6,
        statDate: '2027-01-02',
      },
    ]);

    expect(executeQuery).toHaveBeenCalledTimes(1);
    const [sql] = executeQuery.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('INSERT INTO vipaa.tts_generation_jobs');
    expect(sql).toContain("'CACHE_HIT'");
    expect(sql).toContain('FALSE');
  });

  test('TtsGenerationJobMapper markSucceeded and markFailed guard against non-SYNTHESIZING rows', async () => {
    const { db, executeQuery } = createMockDb(jest.fn().mockResolvedValue([]));
    const mapper = new TtsGenerationJobMapper(db);

    await mapper.markSucceeded({ id: 'JOB000000001', estimatedCostFen: 2, durationMs: 300 });
    await mapper.markFailed({ id: 'JOB000000001', errorCode: 'TTS_UPSTREAM_ERROR' });

    const [succeededSql] = executeQuery.mock.calls[0] as [string, unknown[]];
    const [failedSql] = executeQuery.mock.calls[1] as [string, unknown[]];
    expect(succeededSql).toContain("AND status = 'SYNTHESIZING'");
    expect(failedSql).toContain("AND status = 'SYNTHESIZING'");
  });

  test('TaskStepMapper clearPendingJobOnFailure preserves tts_audio_asset_id', async () => {
    const { db, executeQuery } = createMockDb(jest.fn().mockResolvedValue([]));
    const mapper = new TaskStepMapper(db);

    await mapper.clearPendingJobOnFailure('STP000000001', 'JOB000000001');
    const [sql] = executeQuery.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('tts_pending_job_id = NULL');
    expect(sql).toContain("tts_status = 'FAILED'");
    expect(sql).not.toContain('tts_audio_asset_id = NULL');
  });

  test('TaskStepMapper clearAudioBindingsByGroupId only nulls FKs', async () => {
    const { db, executeQuery } = createMockDb(
      jest.fn().mockResolvedValue([{ '?column?': 1 }]),
    );
    const mapper = new TaskStepMapper(db);

    await mapper.clearAudioBindingsByGroupId('GRP000000001');
    const [sql] = executeQuery.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('UPDATE vipaa.task_steps');
    expect(sql).toContain('tts_audio_asset_id = NULL');
    expect(sql).not.toContain('DELETE FROM vipaa.tts_audio_assets');
  });
});

describe('SharedTtsService', () => {
  const fixedNow = new Date('2027-01-02T10:00:00.000Z');

  function setup() {
    const { db, executeQuery } = createMockDb();
    const ttsAudioAssetMapper = {
      findById: jest.fn(),
      findByContentHash: jest.fn(),
      findReadyByContentHashes: jest.fn(),
      upsertGeneratingPlaceholder: jest.fn(),
      markReady: jest.fn(),
      markFailedIfGenerating: jest.fn(),
    };
    const ttsGenerationJobMapper = {
      findById: jest.fn(),
      createCacheHitJobsBatch: jest.fn().mockResolvedValue([]),
      createSynthesizingJob: jest.fn(),
      markSucceeded: jest.fn(),
      markFailed: jest.fn(),
      markTimedOutIfExpired: jest.fn(),
      countRecentManualByObject: jest.fn().mockResolvedValue(0),
    };
    const dailyAiQuotaMapper = {
      incrementTtsGeneratedCount: jest.fn().mockResolvedValue({}),
    };
    const quotaAndBreakerService = {
      checkCreatorTtsQuota: jest.fn().mockResolvedValue({
        source: 'DAILY_FREE',
        allowed: true,
        remaining: 50,
        limit: 50,
      }),
      recordGlobalAiCost: jest.fn().mockResolvedValue({
        costDate: '2027-01-02',
        estimatedCostFen: 10,
        warningTriggered: false,
        autoTripped: false,
      }),
    };
    const mediaService = {
      presignReadUrl: jest.fn().mockResolvedValue('https://oss.example/signed-url'),
    };
    const enqueuer = jest.fn().mockResolvedValue(undefined);

    const service = new SharedTtsService({
      db,
      ttsAudioAssetMapper: ttsAudioAssetMapper as unknown as TtsAudioAssetMapper,
      ttsGenerationJobMapper: ttsGenerationJobMapper as unknown as TtsGenerationJobMapper,
      dailyAiQuotaMapper: dailyAiQuotaMapper as unknown as DailyAiQuotaMapper,
      quotaAndBreakerService: quotaAndBreakerService as unknown as QuotaAndBreakerService,
      mediaService: mediaService as unknown as MediaService,
      enqueuer,
      clock: () => fixedNow,
    });

    return {
      service,
      db,
      executeQuery,
      ttsAudioAssetMapper,
      ttsGenerationJobMapper,
      dailyAiQuotaMapper,
      quotaAndBreakerService,
      mediaService,
      enqueuer,
    };
  }

  test('tryAutoMatchReadyAssetsBatch batches lookup and insert without enqueue or breaker check', async () => {
    const ctx = setup();
    const hitHash = computeTtsContentHash('apple', 'en-US', 'EN_FEMALE_STANDARD');
    ctx.ttsAudioAssetMapper.findReadyByContentHashes.mockResolvedValue([
      makeAsset({ id: 'ASTHIT000001', content_hash: hitHash, normalized_text: 'apple' }),
    ]);

    const matches = await ctx.service.tryAutoMatchReadyAssetsBatch([
      {
        sourceModule: 'M1_CONTENT',
        sourceObjectId: 'STP1',
        triggeredByAccountId: 'ACC1',
        text: 'apple',
        locale: 'en-US',
      },
      {
        sourceModule: 'M1_CONTENT',
        sourceObjectId: 'STP2',
        triggeredByAccountId: 'ACC1',
        text: 'banana',
        locale: 'en-US',
      },
    ]);

    expect(ctx.ttsAudioAssetMapper.findReadyByContentHashes).toHaveBeenCalledTimes(1);
    expect(ctx.ttsGenerationJobMapper.createCacheHitJobsBatch).toHaveBeenCalledTimes(1);
    expect(ctx.enqueuer).not.toHaveBeenCalled();
    expect(ctx.quotaAndBreakerService.checkCreatorTtsQuota).not.toHaveBeenCalled();
    expect(matches.size).toBe(1);
    expect(matches.get('STP1')?.assetId).toBe('ASTHIT000001');
  });

  test('requestManualSynthesis rejects 409 when current bound asset already matches', async () => {
    const ctx = setup();
    const hash = computeTtsContentHash('Hello world', 'en-US', 'EN_FEMALE_STANDARD');
    ctx.ttsAudioAssetMapper.findById.mockResolvedValue(
      makeAsset({ id: 'ASTBOUND0001', content_hash: hash, status: 'READY' }),
    );

    await expect(
      ctx.service.requestManualSynthesis({
        sourceModule: 'M1_CONTENT',
        sourceObjectId: 'STP1',
        triggeredByAccountId: 'ACC1',
        text: 'Hello world',
        locale: 'en-US',
        currentBoundAssetId: 'ASTBOUND0001',
      }),
    ).rejects.toMatchObject({ statusCode: 409, errorCode: 'TTS_AUDIO_ALREADY_CURRENT' });
  });

  test('requestManualSynthesis READY cache hit bypasses quota and circuit breaker', async () => {
    const ctx = setup();
    ctx.quotaAndBreakerService.checkCreatorTtsQuota.mockResolvedValue({
      source: 'SELF_CHECKED',
      allowed: false,
      reason: 'CIRCUIT_OPEN',
      remaining: 0,
      limit: 50,
    });
    ctx.ttsAudioAssetMapper.findByContentHash.mockResolvedValue(
      makeAsset({ id: 'ASTREADY0001', status: 'READY' }),
    );

    const res = await ctx.service.requestManualSynthesis({
      sourceModule: 'M1_CONTENT',
      sourceObjectId: 'STP1',
      triggeredByAccountId: 'ACC1',
      text: 'Hello world',
      locale: 'en-US',
    });

    expect(res.mode).toBe('CACHE_HIT');
    expect(res.assetId).toBe('ASTREADY0001');
    expect(ctx.quotaAndBreakerService.checkCreatorTtsQuota).not.toHaveBeenCalled();
    expect(ctx.dailyAiQuotaMapper.incrementTtsGeneratedCount).not.toHaveBeenCalled();
    expect(ctx.enqueuer).not.toHaveBeenCalled();
  });

  test('requestManualSynthesis switches to CACHE_HIT without quota if concurrent UPSERT sees READY', async () => {
    const ctx = setup();
    ctx.ttsAudioAssetMapper.findByContentHash
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(makeAsset({ id: 'ASTRACE00001', status: 'READY' }));
    ctx.ttsAudioAssetMapper.upsertGeneratingPlaceholder.mockResolvedValue(null);

    const res = await ctx.service.requestManualSynthesis({
      sourceModule: 'M1_CONTENT',
      sourceObjectId: 'STP1',
      triggeredByAccountId: 'ACC1',
      text: 'Hello world',
      locale: 'en-US',
    });

    expect(res.mode).toBe('CACHE_HIT');
    expect(res.assetId).toBe('ASTRACE00001');
    expect(ctx.dailyAiQuotaMapper.incrementTtsGeneratedCount).not.toHaveBeenCalled();
    expect(ctx.enqueuer).not.toHaveBeenCalled();
  });

  test('requestManualSynthesis compensates immediately when enqueuer throws', async () => {
    const ctx = setup();
    const hook: TtsJobCompletionHook = {
      onSucceeded: jest.fn().mockResolvedValue(undefined),
      onFailed: jest.fn().mockResolvedValue(undefined),
    };
    ctx.service.registerCompletionHook('M1_CONTENT', hook);

    ctx.ttsAudioAssetMapper.findByContentHash.mockResolvedValue(null);
    ctx.ttsAudioAssetMapper.upsertGeneratingPlaceholder.mockResolvedValue(
      makeAsset({ id: 'ASTNEW000001', status: 'GENERATING', audio_key: null }),
    );
    const createdJob = makeJob({ id: 'JOBNEW000001', asset_id: 'ASTNEW000001' });
    ctx.ttsGenerationJobMapper.createSynthesizingJob.mockResolvedValue(createdJob);
    ctx.ttsGenerationJobMapper.markFailed.mockResolvedValue({
      ...createdJob,
      status: 'FAILED',
      error_code: 'TTS_ENQUEUE_FAILED',
    });
    ctx.enqueuer.mockRejectedValue(new Error('TaskRelay down'));

    await expect(
      ctx.service.requestManualSynthesis({
        sourceModule: 'M1_CONTENT',
        sourceObjectId: 'STP000000001',
        triggeredByAccountId: 'ACC1',
        text: 'Hello world',
        locale: 'en-US',
      }),
    ).rejects.toMatchObject({ statusCode: 502, errorCode: 'TTS_ENQUEUE_FAILED' });

    expect(ctx.ttsGenerationJobMapper.markFailed).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'JOBNEW000001', errorCode: 'TTS_ENQUEUE_FAILED' }),
      expect.anything(),
    );
    expect(ctx.ttsAudioAssetMapper.markFailedIfGenerating).toHaveBeenCalledWith(
      'ASTNEW000001',
      'TTS_ENQUEUE_FAILED',
      expect.anything(),
    );
    expect(hook.onFailed).toHaveBeenCalledTimes(1);
  });

  test('reclaimExpiredJob marks timed-out job failed and invokes hook.onFailed', async () => {
    const ctx = setup();
    const hook: TtsJobCompletionHook = {
      onSucceeded: jest.fn().mockResolvedValue(undefined),
      onFailed: jest.fn().mockResolvedValue(undefined),
    };
    ctx.service.registerCompletionHook('M1_CONTENT', hook);

    const timedOutJob = makeJob({
      id: 'JOBOLD000001',
      status: 'FAILED',
      error_code: 'TTS_JOB_TIMEOUT',
    });
    ctx.ttsGenerationJobMapper.markTimedOutIfExpired.mockResolvedValue(timedOutJob);

    const result = await ctx.service.reclaimExpiredJob('JOBOLD000001');
    expect(result.reclaimed).toBe(true);
    expect(ctx.ttsAudioAssetMapper.markFailedIfGenerating).toHaveBeenCalledWith(
      timedOutJob.asset_id,
      'TTS_JOB_TIMEOUT',
      expect.anything(),
    );
    expect(hook.onFailed).toHaveBeenCalledTimes(1);
  });

  test('completeSynthesisJob updates asset, job, global cost and tolerates deleted-step hook', async () => {
    const ctx = setup();
    const hook: TtsJobCompletionHook = {
      onSucceeded: jest.fn().mockResolvedValue(undefined),
      onFailed: jest.fn().mockResolvedValue(undefined),
    };
    ctx.service.registerCompletionHook('M1_CONTENT', hook);

    const job = makeJob({ status: 'SUCCEEDED' });
    const asset = makeAsset({ status: 'READY' });
    ctx.ttsGenerationJobMapper.markSucceeded.mockResolvedValue(job);
    ctx.ttsAudioAssetMapper.markReady.mockResolvedValue(asset);

    const res = await ctx.service.completeSynthesisJob({
      jobId: job.id,
      audioKey: 'tts/shared/abc.mp3',
      audioDurationMs: 1200,
      estimatedCostFen: 2,
      durationMs: 450,
    });

    expect(res.asset.status).toBe('READY');
    expect(ctx.quotaAndBreakerService.recordGlobalAiCost).toHaveBeenCalledWith(
      { ttsUsedCharsDelta: job.char_count, estimatedCostFenDelta: 2 },
      fixedNow,
      expect.anything(),
    );
    expect(hook.onSucceeded).toHaveBeenCalledTimes(1);
  });

  test('duplicate completeSynthesisJob skips cost recording, asset update, and hook', async () => {
    const ctx = setup();
    const hook: TtsJobCompletionHook = {
      onSucceeded: jest.fn().mockResolvedValue(undefined),
      onFailed: jest.fn().mockResolvedValue(undefined),
    };
    ctx.service.registerCompletionHook('M1_CONTENT', hook);

    const alreadySucceeded = makeJob({ status: 'SUCCEEDED' });
    const readyAsset = makeAsset({ status: 'READY' });
    ctx.ttsGenerationJobMapper.markSucceeded.mockResolvedValue(null);
    ctx.ttsGenerationJobMapper.findById.mockResolvedValue(alreadySucceeded);
    ctx.ttsAudioAssetMapper.findById.mockResolvedValue(readyAsset);

    const res = await ctx.service.completeSynthesisJob({
      jobId: alreadySucceeded.id,
      audioKey: 'tts/shared/abc.mp3',
      audioDurationMs: 1200,
      estimatedCostFen: 5,
    });

    expect(res.alreadyFinalized).toBe(true);
    expect(res.job.status).toBe('SUCCEEDED');
    expect(ctx.ttsAudioAssetMapper.markReady).not.toHaveBeenCalled();
    expect(ctx.quotaAndBreakerService.recordGlobalAiCost).not.toHaveBeenCalled();
    expect(hook.onSucceeded).not.toHaveBeenCalled();
  });

  test('late failSynthesisJob does not overwrite SUCCEEDED job or invoke hook', async () => {
    const ctx = setup();
    const hook: TtsJobCompletionHook = {
      onSucceeded: jest.fn().mockResolvedValue(undefined),
      onFailed: jest.fn().mockResolvedValue(undefined),
    };
    ctx.service.registerCompletionHook('M1_CONTENT', hook);

    const alreadySucceeded = makeJob({ status: 'SUCCEEDED' });
    ctx.ttsGenerationJobMapper.markFailed.mockResolvedValue(null);
    ctx.ttsGenerationJobMapper.findById.mockResolvedValue(alreadySucceeded);

    const res = await ctx.service.failSynthesisJob({
      jobId: alreadySucceeded.id,
      errorCode: 'TTS_UPSTREAM_TIMEOUT',
    });

    expect(res.alreadyFinalized).toBe(true);
    expect(res.job.status).toBe('SUCCEEDED');
    expect(ctx.ttsAudioAssetMapper.markFailedIfGenerating).not.toHaveBeenCalled();
    expect(hook.onFailed).not.toHaveBeenCalled();
  });

  test('issuePlaybackUrl signs 180s URL for READY asset only', async () => {
    const ctx = setup();
    ctx.ttsAudioAssetMapper.findById.mockResolvedValue(
      makeAsset({ status: 'READY', audio_key: 'tts/shared/ready.mp3' }),
    );
    const url = await ctx.service.issuePlaybackUrl('AST000000001');
    expect(url).toBe('https://oss.example/signed-url');
    expect(ctx.mediaService.presignReadUrl).toHaveBeenCalledWith(
      'tts/shared/ready.mp3',
      180,
    );

    ctx.ttsAudioAssetMapper.findById.mockResolvedValue(
      makeAsset({ status: 'GENERATING', audio_key: null }),
    );
    await expect(ctx.service.issuePlaybackUrl('AST000000001')).rejects.toMatchObject({
      statusCode: 409,
      errorCode: 'TTS_AUDIO_NOT_READY',
    });
  });
});
