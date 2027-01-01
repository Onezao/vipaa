/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError, type DatabaseService } from '@topeetop/shared-core';
import type { AttemptMediaMapper } from '../../src/db/AttemptMediaMapper.js';
import type { AttemptRecordMapper } from '../../src/db/AttemptRecordMapper.js';
import type { DbClient } from '../../src/db/BaseMapper.js';
import type { DailyAiQuotaMapper } from '../../src/db/DailyAiQuotaMapper.js';
import type { GradingIdempotencyRecordMapper } from '../../src/db/GradingIdempotencyRecordMapper.js';
import {
  CapabilityRegistry,
  type CapabilityEvaluationContext,
  type CapabilityHandler,
  type StandardGradingResult,
} from '../../src/modules/grading/CapabilityRegistry.js';
import { GradingOrchestratorService } from '../../src/modules/grading/GradingOrchestratorService.js';
import type { QuotaAndBreakerService } from '../../src/modules/shared/QuotaAndBreakerService.js';
import type {
  AttemptMediaRow,
  AttemptRecordRow,
  GradingIdempotencyRecordRow,
} from '../../src/types/index.js';

const NOW = new Date('2026-12-27T04:00:00.000Z'); // 2026-12-27 12:00:00 CST (UTC+8)
const DAY_MS = 24 * 60 * 60 * 1000;

function createMockDb() {
  let txDepth = 0;
  const mockClient: DbClient = {
    query: jest.fn(),
  };
  const executeTx = jest.fn(
    async <T>(callback: (client: DbClient) => Promise<T>): Promise<T> => {
      txDepth += 1;
      try {
        return await callback(mockClient);
      } finally {
        txDepth -= 1;
      }
    },
  );
  const db = {
    executeTx: executeTx as DatabaseService['executeTx'],
  };
  return {
    db,
    executeTx,
    mockClient,
    isInTransaction: () => txDepth > 0,
  };
}

function createIdempotencyRow(
  overrides: Partial<GradingIdempotencyRecordRow> = {},
): GradingIdempotencyRecordRow {
  return {
    id: 'idm123456789',
    account_id: 'acc123456789',
    idempotency_key: 'idem-key-1',
    state: 'IN_FLIGHT',
    http_status: null,
    response_snapshot: null,
    lock_expires_at: new Date(NOW.getTime() + 50_000),
    expires_at: new Date(NOW.getTime() + DAY_MS),
    created_at: NOW,
    updated_at: NOW,
    ...overrides,
  };
}

function createMediaRow(
  overrides: Partial<AttemptMediaRow> = {},
): AttemptMediaRow {
  return {
    id: 'med123456789',
    attempt_id: null,
    account_id: 'acc123456789',
    binding_status: 'PENDING',
    media_type: 'AUDIO',
    media_key: 'recite_audio/20261227/acc123456789/obj1.mp3',
    sort_order: 0,
    size_bytes: 2048,
    expires_at: new Date(NOW.getTime() + DAY_MS),
    cleaned_at: null,
    created_at: NOW,
    ...overrides,
  };
}

function createAttemptRow(
  overrides: Partial<AttemptRecordRow> = {},
): AttemptRecordRow {
  return {
    id: 'att123456789',
    account_id: 'acc123456789',
    task_group_id: 'grp123456789',
    task_id: 'tsk123456789',
    step_id: 'stp123456789',
    capability_key: 'voice_recite',
    practice_mode: 'PLANNED',
    status: 'FAILED',
    ai_score: 65,
    ai_passed: false,
    has_mistakes: true,
    ai_raw_result: { score: 65 },
    task_content_snapshot: { title: 'Poem' },
    audio_duration_sec: 15,
    photo_count: null,
    quota_source: 'DAILY_FREE',
    manual_override: false,
    manual_override_reason: null,
    manual_override_at: null,
    idempotency_key: 'idem-key-1',
    created_at: NOW,
    ...overrides,
  };
}

function createHandler(
  key: 'voice_recite' | 'vision_dictation' = 'voice_recite',
  evaluateImpl?: CapabilityHandler['evaluate'],
): CapabilityHandler {
  return {
    key,
    quotaResource: key === 'voice_recite' ? 'VOICE_SECONDS' : 'PHOTO_COUNT',
    validateStepPayload: jest.fn((payload) => payload),
    evaluate: jest.fn(
      evaluateImpl ??
        (async (): Promise<StandardGradingResult> => ({
          outcome: 'GRADED',
          score: 95,
          passed: true,
          hasMistakes: false,
          rawResult: { diff: [] },
          consumptionAmount: key === 'voice_recite' ? 20 : 1,
          audioDurationSec: key === 'voice_recite' ? 20 : null,
          photoCount: key === 'voice_recite' ? null : 1,
          estimatedCostFen: 5,
          wrongItems: [],
        })),
    ),
  };
}

describe('CapabilityRegistry', () => {
  it('registers, retrieves, checks existence, and lists keys', () => {
    const registry = new CapabilityRegistry();
    const voice = createHandler('voice_recite');
    registry.register(voice);

    expect(registry.has('voice_recite')).toBe(true);
    expect(registry.has('vision_dictation')).toBe(false);
    expect(registry.get('voice_recite')).toBe(voice);
    expect(registry.listKeys()).toEqual(['voice_recite']);
  });

  it('throws DUPLICATE_CAPABILITY_KEY on duplicate registration', () => {
    const registry = new CapabilityRegistry();
    registry.register(createHandler('voice_recite'));

    expect(() => registry.register(createHandler('voice_recite'))).toThrow(
      ApiError,
    );
    try {
      registry.register(createHandler('voice_recite'));
    } catch (error) {
      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).statusCode).toBe(500);
      expect((error as ApiError).errorCode).toBe('DUPLICATE_CAPABILITY_KEY');
    }
  });

  it('throws UNSUPPORTED_CAPABILITY_KEY for missing capability', () => {
    const registry = new CapabilityRegistry();

    try {
      registry.get('vision_blanks');
      fail('Expected ApiError');
    } catch (error) {
      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).statusCode).toBe(400);
      expect((error as ApiError).errorCode).toBe('UNSUPPORTED_CAPABILITY_KEY');
    }
  });
});

describe('GradingOrchestratorService', () => {
  function setup(handler: CapabilityHandler = createHandler('voice_recite')) {
    const { db, isInTransaction } = createMockDb();
    const registry = new CapabilityRegistry().register(handler);

    const gradingIdempotencyMapper = {
      releaseExpiredInFlightLocks: jest.fn().mockResolvedValue(0),
      findByAccountAndKey: jest.fn().mockResolvedValue(null),
      acquireInFlightLock: jest.fn().mockResolvedValue(createIdempotencyRow()),
      markSucceeded: jest.fn().mockResolvedValue(createIdempotencyRow({ state: 'SUCCEEDED', http_status: 200 })),
      markRejectedBlurry: jest.fn().mockResolvedValue(createIdempotencyRow({ state: 'REJECTED_BLURRY', http_status: 422 })),
      markFailedRetryable: jest.fn().mockResolvedValue(createIdempotencyRow({ state: 'FAILED_RETRYABLE' })),
    } as unknown as jest.Mocked<GradingIdempotencyRecordMapper>;

    const attemptRecordMapper = {
      findByIdAndAccount: jest.fn().mockResolvedValue(createAttemptRow()),
      findByAccountAndIdempotencyKey: jest.fn().mockResolvedValue(null),
      findLatestByAccountAndTask: jest.fn().mockResolvedValue(createAttemptRow()),
      insert: jest.fn().mockImplementation(async (input) =>
        createAttemptRow({
          id: input.id,
          status: input.status,
          ai_score: input.aiScore,
          ai_passed: input.aiPassed,
          has_mistakes: input.hasMistakes,
        }),
      ),
      applyManualOverride: jest.fn().mockResolvedValue(
        createAttemptRow({ status: 'MANUAL_PASSED', manual_override: true }),
      ),
    } as unknown as jest.Mocked<AttemptRecordMapper>;

    const attemptMediaMapper = {
      findPendingByAccountAndKeys: jest
        .fn()
        .mockResolvedValue([createMediaRow()]),
      bindToAttempt: jest.fn().mockResolvedValue([createMediaRow({ binding_status: 'BOUND' })]),
      extendExpiryByAttemptId: jest.fn().mockResolvedValue(1),
    } as unknown as jest.Mocked<AttemptMediaMapper>;

    const dailyAiQuotaMapper = {
      incrementVoiceSec: jest.fn().mockResolvedValue({}),
      incrementPhotoCount: jest.fn().mockResolvedValue({}),
    } as unknown as jest.Mocked<DailyAiQuotaMapper>;

    const quotaAndBreakerService = {
      checkLearnerQuota: jest.fn().mockResolvedValue({
        source: 'DAILY_FREE',
        allowed: true,
        remaining: 200,
        limit: 300,
      }),
      recordGlobalAiCost: jest.fn().mockResolvedValue({
        costDate: '2026-12-27',
        estimatedCostFen: 5,
        warningTriggered: false,
        autoTripped: false,
      }),
      recordBlurryPhotoUsage: jest.fn().mockResolvedValue({
        freeUsed: 1,
        overflowPaidFromDaily: 0,
      }),
    } as unknown as jest.Mocked<QuotaAndBreakerService>;

    const mediaService = {
      presignReadUrl: jest.fn().mockResolvedValue('https://signed.example.com/get'),
      getObjectBytes: jest.fn().mockResolvedValue(new Uint8Array([1, 2, 3, 4])),
    };

    const onAttemptCompleted = jest.fn().mockResolvedValue({ status: 'LEARNING' });

    const service = new GradingOrchestratorService({
      db,
      registry,
      gradingIdempotencyMapper,
      attemptRecordMapper,
      attemptMediaMapper,
      dailyAiQuotaMapper,
      quotaAndBreakerService,
      mediaService,
      onAttemptCompleted,
      clock: () => NOW,
    });

    return {
      service,
      db,
      isInTransaction,
      handler,
      gradingIdempotencyMapper,
      attemptRecordMapper,
      attemptMediaMapper,
      dailyAiQuotaMapper,
      quotaAndBreakerService,
      mediaService,
      onAttemptCompleted,
    };
  }

  const baseInput = {
    accountId: 'acc123456789',
    taskGroupId: 'grp123456789',
    taskId: 'tsk123456789',
    stepId: 'stp123456789',
    capabilityKey: 'voice_recite' as const,
    practiceMode: 'PLANNED' as const,
    locale: 'zh-CN' as const,
    idempotencyKey: 'idem-key-1',
    stepPayload: { text: 'hello' },
    taskContentSnapshot: { title: 'Poem' },
    mediaKeys: ['recite_audio/20261227/acc123456789/obj1.mp3'],
  };

  it('replays SUCCEEDED (200) without calling AI or binding media', async () => {
    const ctx = setup();
    ctx.gradingIdempotencyMapper.findByAccountAndKey.mockResolvedValue(
      createIdempotencyRow({
        state: 'SUCCEEDED',
        http_status: 200,
        response_snapshot: { attemptId: 'att-old', score: 92 },
      }),
    );

    const res = await ctx.service.submitGrading(baseInput);
    expect(res).toEqual({
      httpStatus: 200,
      replayed: true,
      body: { attemptId: 'att-old', score: 92 },
    });
    expect(ctx.handler.evaluate).not.toHaveBeenCalled();
    expect(ctx.attemptMediaMapper.bindToAttempt).not.toHaveBeenCalled();
    expect(ctx.quotaAndBreakerService.checkLearnerQuota).not.toHaveBeenCalled();
  });

  it('replays REJECTED_BLURRY (422) without calling AI or binding media', async () => {
    const ctx = setup();
    ctx.gradingIdempotencyMapper.findByAccountAndKey.mockResolvedValue(
      createIdempotencyRow({
        state: 'REJECTED_BLURRY',
        http_status: 422,
        response_snapshot: { error: { code: 'IMAGE_UNREADABLE_BLURRY' } },
      }),
    );

    const res = await ctx.service.submitGrading(baseInput);
    expect(res).toEqual({
      httpStatus: 422,
      replayed: true,
      body: { error: { code: 'IMAGE_UNREADABLE_BLURRY' } },
    });
    expect(ctx.handler.evaluate).not.toHaveBeenCalled();
    expect(ctx.attemptMediaMapper.bindToAttempt).not.toHaveBeenCalled();
  });

  it('throws 409 GRADING_IN_FLIGHT when an existing lock is active', async () => {
    const ctx = setup();
    ctx.gradingIdempotencyMapper.findByAccountAndKey.mockResolvedValue(
      createIdempotencyRow({ state: 'IN_FLIGHT' }),
    );

    await expect(ctx.service.submitGrading(baseInput)).rejects.toMatchObject({
      statusCode: 409,
      errorCode: 'GRADING_IN_FLIGHT',
    });
  });

  it('throws 503 when circuit breaker is open and 429 when daily quota exceeded', async () => {
    const ctx = setup();
    ctx.quotaAndBreakerService.checkLearnerQuota.mockResolvedValueOnce({
      source: 'SELF_CHECKED',
      allowed: false,
      reason: 'CIRCUIT_OPEN',
      remaining: 0,
      limit: 300,
    });

    await expect(ctx.service.submitGrading(baseInput)).rejects.toMatchObject({
      statusCode: 503,
      errorCode: 'AI_CIRCUIT_BREAKER_OPEN',
    });

    ctx.quotaAndBreakerService.checkLearnerQuota.mockResolvedValueOnce({
      source: 'SELF_CHECKED',
      allowed: false,
      reason: 'DAILY_QUOTA_EXCEEDED',
      remaining: 0,
      limit: 300,
    });

    await expect(ctx.service.submitGrading(baseInput)).rejects.toMatchObject({
      statusCode: 429,
      errorCode: 'AI_DAILY_QUOTA_EXCEEDED',
    });
  });

  it('throws 409 MEDIA_KEY_INVALID_OR_USED when media count mismatches', async () => {
    const ctx = setup();
    ctx.attemptMediaMapper.findPendingByAccountAndKeys.mockResolvedValue([]);

    await expect(ctx.service.submitGrading(baseInput)).rejects.toMatchObject({
      statusCode: 409,
      errorCode: 'MEDIA_KEY_INVALID_OR_USED',
    });
  });

  it('executes handler.evaluate OUTSIDE executeTx and commits clean PASS with +90d media retention', async () => {
    let evaluateInsideTx = true;
    const handler = createHandler('voice_recite', async () => {
      evaluateInsideTx = ctx.isInTransaction();
      return {
        outcome: 'GRADED',
        score: 96,
        passed: true,
        hasMistakes: false,
        rawResult: { ok: true },
        consumptionAmount: 24,
        audioDurationSec: 24,
        estimatedCostFen: 6,
        wrongItems: [],
      };
    });
    const ctx = setup(handler);

    const res = await ctx.service.submitGrading(baseInput);

    expect(evaluateInsideTx).toBe(false);
    expect(ctx.db.executeTx).toHaveBeenCalledTimes(2);
    expect(res.httpStatus).toBe(200);
    expect(res.replayed).toBe(false);
    expect(ctx.attemptRecordMapper.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'PASSED',
        aiScore: 96,
        aiPassed: true,
        hasMistakes: false,
        quotaSource: 'DAILY_FREE',
      }),
      expect.anything(),
    );

    const bindCall = ctx.attemptMediaMapper.bindToAttempt.mock.calls[0];
    expect(bindCall[3]).toEqual(new Date(NOW.getTime() + 90 * DAY_MS));
    expect(ctx.dailyAiQuotaMapper.incrementVoiceSec).toHaveBeenCalledWith(
      expect.any(String),
      baseInput.accountId,
      '2026-12-27',
      24,
      expect.anything(),
    );
    expect(ctx.quotaAndBreakerService.recordGlobalAiCost).toHaveBeenCalledWith(
      { asrUsedSecDelta: 24, estimatedCostFenDelta: 6 },
      NOW,
      expect.anything(),
    );
    expect(ctx.onAttemptCompleted).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'PASSED', passed: true }),
      expect.anything(),
    );
    expect(ctx.gradingIdempotencyMapper.markSucceeded).toHaveBeenCalledTimes(1);
  });

  it('binds media with +180d retention when attempt has mistakes or fails', async () => {
    const handler = createHandler('vision_dictation', async () => ({
      outcome: 'GRADED',
      score: 70,
      passed: false,
      hasMistakes: true,
      rawResult: { wrong: ['a'] },
      consumptionAmount: 2,
      photoCount: 2,
      estimatedCostFen: 8,
      wrongItems: [{ item: 'a' }],
    }));
    const ctx = setup(handler);

    const res = await ctx.service.submitGrading({
      ...baseInput,
      capabilityKey: 'vision_dictation',
    });

    expect(res.httpStatus).toBe(200);
    const bindCall = ctx.attemptMediaMapper.bindToAttempt.mock.calls[0];
    expect(bindCall[3]).toEqual(new Date(NOW.getTime() + 180 * DAY_MS));
    expect(ctx.dailyAiQuotaMapper.incrementPhotoCount).toHaveBeenCalledWith(
      expect.any(String),
      baseInput.accountId,
      '2026-12-27',
      2,
      expect.anything(),
    );
  });

  it('handles UNREADABLE_BLURRY without inserting attempt_records or binding media', async () => {
    const handler = createHandler('vision_dictation', async () => ({
      outcome: 'UNREADABLE_BLURRY',
      unreadableIndices: [0],
      blurryCount: 1,
      estimatedCostFen: 3,
      message: 'Photo is too blurry to read',
    }));
    const ctx = setup(handler);

    const res = await ctx.service.submitGrading({
      ...baseInput,
      capabilityKey: 'vision_dictation',
    });

    expect(res.httpStatus).toBe(422);
    expect(res.replayed).toBe(false);
    expect(ctx.attemptRecordMapper.insert).not.toHaveBeenCalled();
    expect(ctx.attemptMediaMapper.bindToAttempt).not.toHaveBeenCalled();
    expect(ctx.quotaAndBreakerService.recordBlurryPhotoUsage).toHaveBeenCalledWith(
      baseInput.accountId,
      1,
      NOW,
      expect.anything(),
    );
    expect(ctx.quotaAndBreakerService.recordGlobalAiCost).toHaveBeenCalledWith(
      { vlmUsedImagesDelta: 1, estimatedCostFenDelta: 3 },
      NOW,
      expect.anything(),
    );
    expect(ctx.gradingIdempotencyMapper.markRejectedBlurry).toHaveBeenCalledTimes(1);
  });

  it('marks FAILED_RETRYABLE and rethrows when evaluate throws a transient error', async () => {
    const handler = createHandler('voice_recite', async () => {
      throw new ApiError('Upstream timeout', 504, 'UPSTREAM_TIMEOUT');
    });
    const ctx = setup(handler);

    await expect(ctx.service.submitGrading(baseInput)).rejects.toMatchObject({
      statusCode: 504,
      errorCode: 'UPSTREAM_TIMEOUT',
    });
    expect(ctx.gradingIdempotencyMapper.markFailedRetryable).toHaveBeenCalledTimes(1);
  });

  it('fetches audio bytes only for AUDIO media and passes taskTitle and fuzzyPinyinEnabled to context', async () => {
    let capturedContext: CapabilityEvaluationContext | undefined;
    const handler = createHandler('voice_recite', async (context) => {
      capturedContext = context;
      return {
        outcome: 'GRADED',
        score: 100,
        passed: true,
        hasMistakes: false,
        rawResult: { ok: true },
        consumptionAmount: 10,
        audioDurationSec: 10,
        estimatedCostFen: 1,
        wrongItems: [],
      };
    });
    const ctx = setup(handler);
    ctx.attemptMediaMapper.findPendingByAccountAndKeys.mockResolvedValueOnce([
      createMediaRow({
        id: 'mediaudio001',
        media_type: 'AUDIO',
        media_key: 'recite_audio/20261227/acc123456789/obj1.mp3',
        sort_order: 0,
      }),
      createMediaRow({
        id: 'medimage001',
        media_type: 'IMAGE',
        media_key: 'vision_photo/20261227/acc123456789/photo.jpg',
        sort_order: 1,
      }),
    ]);
    ctx.mediaService.presignReadUrl
      .mockResolvedValueOnce('https://signed.example.com/audio')
      .mockResolvedValueOnce('https://signed.example.com/image');
    ctx.mediaService.getObjectBytes.mockResolvedValueOnce(new Uint8Array([7, 8, 9]));

    await ctx.service.submitGrading({
      ...baseInput,
      mediaKeys: [
        'recite_audio/20261227/acc123456789/obj1.mp3',
        'vision_photo/20261227/acc123456789/photo.jpg',
      ],
      fuzzyPinyinEnabled: true,
    });

    expect(ctx.mediaService.getObjectBytes).toHaveBeenCalledTimes(1);
    expect(ctx.mediaService.getObjectBytes).toHaveBeenCalledWith(
      'recite_audio/20261227/acc123456789/obj1.mp3',
    );
    expect(ctx.mediaService.presignReadUrl).toHaveBeenCalledTimes(2);
    expect(capturedContext?.mediaUrls).toEqual([
      {
        mediaKey: 'recite_audio/20261227/acc123456789/obj1.mp3',
        mediaType: 'AUDIO',
        url: 'https://signed.example.com/audio',
        sortOrder: 0,
        bytes: new Uint8Array([7, 8, 9]),
      },
      {
        mediaKey: 'vision_photo/20261227/acc123456789/photo.jpg',
        mediaType: 'IMAGE',
        url: 'https://signed.example.com/image',
        sortOrder: 1,
      },
    ]);
    expect(capturedContext?.taskTitle).toBe('Poem');
    expect(capturedContext?.fuzzyPinyinEnabled).toBe(true);
  });

  it('omits taskTitle and fuzzyPinyinEnabled when unavailable', async () => {
    let capturedContext: CapabilityEvaluationContext | undefined;
    const handler = createHandler('voice_recite', async (context) => {
      capturedContext = context;
      return {
        outcome: 'GRADED',
        score: 100,
        passed: true,
        hasMistakes: false,
        rawResult: {},
        consumptionAmount: 10,
        audioDurationSec: 10,
        estimatedCostFen: 1,
        wrongItems: [],
      };
    });
    const ctx = setup(handler);

    await ctx.service.submitGrading({
      ...baseInput,
      taskContentSnapshot: { title: 123 },
    });

    expect(capturedContext?.taskTitle).toBeUndefined();
    expect(capturedContext?.fuzzyPinyinEnabled).toBeUndefined();
  });

  it('releases retryable failure without quota when getObjectBytes fails', async () => {
    const ctx = setup();
    ctx.mediaService.getObjectBytes.mockRejectedValueOnce(
      new ApiError('Audio size exceeds limit', 400, 'AUDIO_LIMIT_EXCEEDED'),
    );

    await expect(ctx.service.submitGrading(baseInput)).rejects.toMatchObject({
      statusCode: 400,
      errorCode: 'AUDIO_LIMIT_EXCEEDED',
    });
    expect(ctx.gradingIdempotencyMapper.markFailedRetryable).toHaveBeenCalledTimes(1);
    expect(ctx.dailyAiQuotaMapper.incrementVoiceSec).not.toHaveBeenCalled();
    expect(ctx.attemptRecordMapper.insert).not.toHaveBeenCalled();
    expect(ctx.attemptMediaMapper.bindToAttempt).not.toHaveBeenCalled();
    expect(ctx.onAttemptCompleted).not.toHaveBeenCalled();
  });

  it('validates manual-override guards and extends media expiry on valid override', async () => {
    const ctx = setup();

    // Score < 20 rejected
    ctx.attemptRecordMapper.findByIdAndAccount.mockResolvedValueOnce(
      createAttemptRow({ ai_score: 19 }),
    );
    await expect(
      ctx.service.applyManualOverride({
        accountId: 'acc123456789',
        attemptId: 'att123456789',
        reason: 'ASR missed words',
      }),
    ).rejects.toMatchObject({
      statusCode: 409,
      errorCode: 'MANUAL_OVERRIDE_SCORE_OUT_OF_RANGE',
    });

    // Score >= 85 rejected
    ctx.attemptRecordMapper.findByIdAndAccount.mockResolvedValueOnce(
      createAttemptRow({ ai_score: 85 }),
    );
    await expect(
      ctx.service.applyManualOverride({
        accountId: 'acc123456789',
        attemptId: 'att123456789',
        reason: 'Already high',
      }),
    ).rejects.toMatchObject({
      statusCode: 409,
      errorCode: 'MANUAL_OVERRIDE_SCORE_OUT_OF_RANGE',
    });

    // Non-same Beijing day rejected
    ctx.attemptRecordMapper.findByIdAndAccount.mockResolvedValueOnce(
      createAttemptRow({ created_at: new Date('2026-12-26T15:59:59.000Z') }),
    );
    await expect(
      ctx.service.applyManualOverride({
        accountId: 'acc123456789',
        attemptId: 'att123456789',
        reason: 'Yesterday attempt',
      }),
    ).rejects.toMatchObject({
      statusCode: 409,
      errorCode: 'MANUAL_OVERRIDE_EXPIRED_DAY',
    });

    // Non-latest attempt rejected
    ctx.attemptRecordMapper.findByIdAndAccount.mockResolvedValueOnce(
      createAttemptRow({ id: 'att-older' }),
    );
    ctx.attemptRecordMapper.findLatestByAccountAndTask.mockResolvedValueOnce(
      createAttemptRow({ id: 'att-newer' }),
    );
    await expect(
      ctx.service.applyManualOverride({
        accountId: 'acc123456789',
        attemptId: 'att-older',
        reason: 'Old record',
      }),
    ).rejects.toMatchObject({
      statusCode: 409,
      errorCode: 'MANUAL_OVERRIDE_NOT_LATEST_ATTEMPT',
    });

    // Valid override (20..84, same Beijing day, latest attempt)
    ctx.attemptRecordMapper.findByIdAndAccount.mockResolvedValueOnce(
      createAttemptRow({ id: 'att123456789', ai_score: 72 }),
    );
    ctx.attemptRecordMapper.findLatestByAccountAndTask.mockResolvedValueOnce(
      createAttemptRow({ id: 'att123456789', ai_score: 72 }),
    );

    const overrideRes = await ctx.service.applyManualOverride({
      accountId: 'acc123456789',
      attemptId: 'att123456789',
      reason: 'Accent misrecognized',
    });
    expect(overrideRes).toEqual({
      attemptId: 'att123456789',
      status: 'MANUAL_PASSED',
      manualOverride: true,
    });
    expect(ctx.attemptMediaMapper.extendExpiryByAttemptId).toHaveBeenCalledWith(
      'acc123456789',
      'att123456789',
      new Date(NOW.getTime() + 180 * DAY_MS),
      expect.anything(),
    );
    expect(ctx.onAttemptCompleted).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'MANUAL_PASSED', passed: true }),
      expect.anything(),
    );
  });

  it('handles submitSelfCheck with idempotency replay and zero AI cost', async () => {
    const ctx = setup();

    const first = await ctx.service.submitSelfCheck({
      accountId: 'acc123456789',
      taskGroupId: 'grp123456789',
      taskId: 'tsk123456789',
      stepId: 'stp123456789',
      capabilityKey: 'voice_recite',
      practiceMode: 'PLANNED',
      idempotencyKey: 'self-check-1',
      taskContentSnapshot: { title: 'Poem' },
    });
    expect(first.replayed).toBe(false);
    expect(first.status).toBe('SELF_CHECKED');
    expect(ctx.attemptRecordMapper.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'SELF_CHECKED',
        aiScore: null,
        aiPassed: null,
        quotaSource: 'NONE',
      }),
      expect.anything(),
    );
    expect(ctx.onAttemptCompleted).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'SELF_CHECKED', passed: true }),
      expect.anything(),
    );

    ctx.attemptRecordMapper.findByAccountAndIdempotencyKey.mockResolvedValueOnce(
      createAttemptRow({ id: first.attemptId, status: 'SELF_CHECKED' }),
    );
    const replay = await ctx.service.submitSelfCheck({
      accountId: 'acc123456789',
      taskGroupId: 'grp123456789',
      taskId: 'tsk123456789',
      stepId: 'stp123456789',
      capabilityKey: 'voice_recite',
      practiceMode: 'PLANNED',
      idempotencyKey: 'self-check-1',
      taskContentSnapshot: { title: 'Poem' },
    });
    expect(replay).toEqual({
      attemptId: first.attemptId,
      replayed: true,
      status: 'SELF_CHECKED',
    });
  });
});
