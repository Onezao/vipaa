/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { S3Client } from '@aws-sdk/client-s3';
import { ApiError } from '@topeetop/shared-core';
import type { AttemptMediaMapper } from '../src/db/AttemptMediaMapper.js';
import type { DailyAiQuotaMapper } from '../src/db/DailyAiQuotaMapper.js';
import type { DailyGlobalAiCostMapper } from '../src/db/DailyGlobalAiCostMapper.js';
import type { SystemConfigMapper } from '../src/db/SystemConfigMapper.js';
import {
  MediaService,
  type MediaUploadPurpose,
  type PresignFn,
} from '../src/services/MediaService.js';
import { QuotaAndBreakerService } from '../src/services/QuotaAndBreakerService.js';
import type {
  AttemptMediaRow,
  DailyAiQuotaRow,
  DailyGlobalAiCostRow,
  SystemConfigRow,
} from '../src/types/schema.js';
import {
  maskPhoneNumber,
  redactSignedUrl,
  sanitizeForLog,
} from '../src/utils/masking.js';

function createSystemConfigRow(
  configKey: string,
  configValue: unknown,
): SystemConfigRow {
  return {
    config_key: configKey,
    config_value: configValue,
    updated_by: null,
    updated_at: new Date('2026-12-27T00:00:00.000Z'),
  };
}

function createDailyQuotaRow(
  overrides: Partial<DailyAiQuotaRow> = {},
): DailyAiQuotaRow {
  return {
    id: 'qta123456789',
    account_id: 'acc123456789',
    quota_date: '2026-12-27',
    voice_used_sec: 0,
    photo_used_count: 0,
    blurry_free_retry_count: 0,
    tts_generated_count: 0,
    updated_at: new Date('2026-12-27T00:00:00.000Z'),
    ...overrides,
  };
}

function createDailyCostRow(
  overrides: Partial<DailyGlobalAiCostRow> = {},
): DailyGlobalAiCostRow {
  return {
    cost_date: '2026-12-27',
    asr_used_sec: 0,
    vlm_used_images: 0,
    tts_used_chars: 0,
    estimated_cost_fen: 0,
    warning_sent_at: null,
    auto_tripped_at: null,
    updated_at: new Date('2026-12-27T00:00:00.000Z'),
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
    media_key: 'recite_audio/20261226/acc123456789/obj123456789.mp3',
    sort_order: 0,
    size_bytes: 1024,
    expires_at: new Date('2026-12-27T00:00:00.000Z'),
    cleaned_at: null,
    created_at: new Date('2026-12-26T00:00:00.000Z'),
    ...overrides,
  };
}

describe('masking utils', () => {
  describe('maskPhoneNumber', () => {
    it('masks 11-digit mainland numbers with or without +86 prefix', () => {
      expect(maskPhoneNumber('13812345678')).toBe('138****5678');
      expect(maskPhoneNumber('+8613812345678')).toBe('138****5678');
      expect(maskPhoneNumber('+86 138 1234 5678')).toBe('138****5678');
    });

    it('falls back to *** when phone number is too short', () => {
      expect(maskPhoneNumber('12345')).toBe('***');
      expect(maskPhoneNumber('')).toBe('***');
    });
  });

  describe('redactSignedUrl', () => {
    it('strips query strings from signed URLs', () => {
      expect(
        redactSignedUrl(
          'https://vipaa.oss.example.com/a/b.mp3?X-Amz-Algorithm=AWS4&X-Amz-Signature=abc',
        ),
      ).toBe('https://vipaa.oss.example.com/a/b.mp3');

      expect(
        redactSignedUrl(
          'Upload to https://vipaa.oss.example.com/c.jpg?OSSAccessKeyId=id&Expires=123&Signature=sig done',
        ),
      ).toBe('Upload to https://vipaa.oss.example.com/c.jpg done');

      expect(
        redactSignedUrl(
          'https://vipaa.cos.example.com/d.png?q-signature=deadbeef&q-key-time=123',
        ),
      ).toBe('https://vipaa.cos.example.com/d.png');
    });

    it('preserves unsigned URLs unchanged', () => {
      const url = 'https://vipaa.example.com/docs?page=2&lang=en';
      expect(redactSignedUrl(url)).toBe(url);
    });
  });

  describe('sanitizeForLog', () => {
    it('deep-clones without mutating input and masks nested sensitive keys', () => {
      const input = {
        user: {
          nickname: 'Alice',
          phone: '+8613812345678',
          Mobile: '13900001111',
          Password: 'plain-password',
          api_key: 'sk-secret',
          apiKey: 'sk-secret-2',
          Authorization: 'Bearer abc',
          cookie: 'sid=xyz',
          credential: 'cred',
          secret: 'sec',
          token: 'tok',
          key: 'raw-key',
        },
        mediaKey: 'recite_audio/20261227/acc1/id.mp3',
        uploadUrl:
          'https://vipaa.oss.example.com/a.mp3?X-Amz-Signature=sensitive',
      };

      const result = sanitizeForLog(input) as typeof input;
      expect(result).not.toBe(input);
      expect(result.user).not.toBe(input.user);
      expect(input.user.Password).toBe('plain-password');
      expect(result.user.phone).toBe('138****5678');
      expect(result.user.Mobile).toBe('139****1111');
      expect(result.user.Password).toBe('[REDACTED]');
      expect(result.user.api_key).toBe('[REDACTED]');
      expect(result.user.apiKey).toBe('[REDACTED]');
      expect(result.user.Authorization).toBe('[REDACTED]');
      expect(result.user.cookie).toBe('[REDACTED]');
      expect(result.user.credential).toBe('[REDACTED]');
      expect(result.user.secret).toBe('[REDACTED]');
      expect(result.user.token).toBe('[REDACTED]');
      expect(result.user.key).toBe('[REDACTED]');
      expect(result.mediaKey).toBe('recite_audio/20261227/acc1/id.mp3');
      expect(result.uploadUrl).toBe('https://vipaa.oss.example.com/a.mp3');
    });

    it('handles circular references safely', () => {
      const node: Record<string, unknown> = { name: 'root', token: 'secret' };
      node.self = node;

      const sanitized = sanitizeForLog(node) as Record<string, unknown>;
      expect(sanitized.name).toBe('root');
      expect(sanitized.token).toBe('[REDACTED]');
      expect(sanitized.self).toBe('[CIRCULAR]');
    });
  });
});

describe('QuotaAndBreakerService', () => {
  const baseNow = new Date('2026-12-27T02:00:00.000Z'); // 2026-12-27 10:00 Asia/Shanghai

  function createService(overrides?: {
    configs?: SystemConfigRow[];
    quota?: DailyAiQuotaRow | null;
    cost?: DailyGlobalAiCostRow | null;
    clock?: () => Date;
    configCacheTtlMs?: number;
  }) {
    const listAll = jest.fn().mockResolvedValue(overrides?.configs ?? []);
    const findByAccountAndDate = jest
      .fn()
      .mockResolvedValue(overrides?.quota ?? null);
    const incrementBlurryFreeRetryCount = jest
      .fn()
      .mockResolvedValue(createDailyQuotaRow());
    const incrementPhotoCount = jest
      .fn()
      .mockResolvedValue(createDailyQuotaRow());
    const findByDate = jest.fn().mockResolvedValue(overrides?.cost ?? null);
    const incrementCost = jest.fn().mockResolvedValue(createDailyCostRow());
    const markWarningSent = jest.fn().mockResolvedValue(createDailyCostRow());
    const markAutoTripped = jest.fn().mockResolvedValue(createDailyCostRow());

    const systemConfigMapper = { listAll } as unknown as SystemConfigMapper;
    const dailyAiQuotaMapper = {
      findByAccountAndDate,
      incrementBlurryFreeRetryCount,
      incrementPhotoCount,
    } as unknown as DailyAiQuotaMapper;
    const dailyGlobalAiCostMapper = {
      findByDate,
      incrementCost,
      markWarningSent,
      markAutoTripped,
    } as unknown as DailyGlobalAiCostMapper;

    const service = new QuotaAndBreakerService({
      systemConfigMapper,
      dailyAiQuotaMapper,
      dailyGlobalAiCostMapper,
      clock: overrides?.clock ?? (() => baseNow),
      configCacheTtlMs: overrides?.configCacheTtlMs ?? 4000,
    });

    return {
      service,
      mocks: {
        listAll,
        findByAccountAndDate,
        incrementBlurryFreeRetryCount,
        incrementPhotoCount,
        findByDate,
        incrementCost,
        markWarningSent,
        markAutoTripped,
      },
    };
  }

  it('caches system config within TTL and refetches after expiry or invalidation', async () => {
    let currentMs = baseNow.getTime();
    const { service, mocks } = createService({
      configs: [createSystemConfigRow('learner_daily_voice_sec_limit', 600)],
      clock: () => new Date(currentMs),
      configCacheTtlMs: 4000,
    });

    const first = await service.getSystemConfig();
    expect(first.voiceSecLimit).toBe(600);
    expect(mocks.listAll).toHaveBeenCalledTimes(1);

    currentMs += 3000;
    const second = await service.getSystemConfig();
    expect(second.voiceSecLimit).toBe(600);
    expect(mocks.listAll).toHaveBeenCalledTimes(1);

    currentMs += 1500;
    await service.getSystemConfig();
    expect(mocks.listAll).toHaveBeenCalledTimes(2);

    service.invalidateConfigCache();
    await service.getSystemConfig();
    expect(mocks.listAll).toHaveBeenCalledTimes(3);
  });

  it('prioritizes manual and auto circuit breakers over personal quota', async () => {
    const manual = createService({
      configs: [createSystemConfigRow('global_ai_circuit_breaker_manual', true)],
      quota: createDailyQuotaRow({ voice_used_sec: 0 }),
    });
    const manualResult = await manual.service.checkLearnerQuota(
      'acc123456789',
      'VOICE_SECONDS',
    );
    expect(manualResult).toEqual({
      source: 'SELF_CHECKED',
      allowed: false,
      reason: 'CIRCUIT_OPEN',
      remaining: 0,
      limit: 300,
    });

    const auto = createService({
      cost: createDailyCostRow({
        estimated_cost_fen: 100,
        auto_tripped_at: new Date('2026-12-27T01:00:00.000Z'),
      }),
    });
    const autoResult = await auto.service.checkCreatorTtsQuota(
      'acc123456789',
      1,
      { isWhitelisted: true },
    );
    expect(autoResult).toEqual({
      source: 'SELF_CHECKED',
      allowed: false,
      reason: 'CIRCUIT_OPEN',
      remaining: 0,
      limit: 50,
    });
  });

  it('allows voice submission whenever remaining seconds > 0 and checks photo requiredUnits', async () => {
    const voice = createService({
      quota: createDailyQuotaRow({ voice_used_sec: 299 }),
    });
    const voiceOk = await voice.service.checkLearnerQuota(
      'acc123456789',
      'VOICE_SECONDS',
      60,
    );
    expect(voiceOk).toEqual({
      source: 'DAILY_FREE',
      allowed: true,
      remaining: 1,
      limit: 300,
    });

    const voiceExhausted = createService({
      quota: createDailyQuotaRow({ voice_used_sec: 300 }),
    });
    const voiceBlocked = await voiceExhausted.service.checkLearnerQuota(
      'acc123456789',
      'VOICE_SECONDS',
      1,
    );
    expect(voiceBlocked).toEqual({
      source: 'SELF_CHECKED',
      allowed: false,
      reason: 'DAILY_QUOTA_EXCEEDED',
      remaining: 0,
      limit: 300,
    });

    const photo = createService({
      quota: createDailyQuotaRow({ photo_used_count: 10 }),
    });
    const photoBlocked = await photo.service.checkLearnerQuota(
      'acc123456789',
      'PHOTO_COUNT',
      3,
    );
    expect(photoBlocked).toEqual({
      source: 'SELF_CHECKED',
      allowed: false,
      reason: 'DAILY_QUOTA_EXCEEDED',
      remaining: 2,
      limit: 12,
    });

    const photoAllowed = await photo.service.checkLearnerQuota(
      'acc123456789',
      'PHOTO_COUNT',
      2,
    );
    expect(photoAllowed).toEqual({
      source: 'DAILY_FREE',
      allowed: true,
      remaining: 2,
      limit: 12,
    });
  });

  it('caps free blurry retries at 5 and spills overflow into daily photo count', async () => {
    const { service, mocks } = createService({
      quota: createDailyQuotaRow({ blurry_free_retry_count: 4 }),
    });

    const result = await service.recordBlurryPhotoUsage('acc123456789', 3);
    expect(result).toEqual({
      freeUsed: 1,
      overflowPaidFromDaily: 2,
    });
    expect(mocks.incrementBlurryFreeRetryCount).toHaveBeenCalledWith(
      expect.any(String),
      'acc123456789',
      '2026-12-27',
      1,
      undefined,
    );
    expect(mocks.incrementPhotoCount).toHaveBeenCalledWith(
      expect.any(String),
      'acc123456789',
      '2026-12-27',
      2,
      undefined,
    );
  });

  it('triggers warning at 70% and auto-trip at 100% of daily cost limit', async () => {
    const warnService = createService();
    warnService.mocks.incrementCost.mockResolvedValue(
      createDailyCostRow({ estimated_cost_fen: 3500 }),
    );
    const warnRes = await warnService.service.recordGlobalAiCost({
      asrUsedSecDelta: 100,
      estimatedCostFenDelta: 3500,
    });
    expect(warnRes).toEqual({
      costDate: '2026-12-27',
      estimatedCostFen: 3500,
      warningTriggered: true,
      autoTripped: false,
    });
    expect(warnService.mocks.markWarningSent).toHaveBeenCalledTimes(1);
    expect(warnService.mocks.markAutoTripped).not.toHaveBeenCalled();

    const tripService = createService();
    tripService.mocks.incrementCost.mockResolvedValue(
      createDailyCostRow({
        estimated_cost_fen: 5000,
        warning_sent_at: new Date('2026-12-27T01:00:00.000Z'),
      }),
    );
    const tripRes = await tripService.service.recordGlobalAiCost({
      vlmUsedImagesDelta: 10,
      estimatedCostFenDelta: 1500,
    });
    expect(tripRes).toEqual({
      costDate: '2026-12-27',
      estimatedCostFen: 5000,
      warningTriggered: false,
      autoTripped: true,
    });
    expect(tripService.mocks.markWarningSent).not.toHaveBeenCalled();
    expect(tripService.mocks.markAutoTripped).toHaveBeenCalledTimes(1);
  });

  it('parses string/invalid config values and supports forceRefresh', async () => {
    const { service, mocks } = createService({
      configs: [
        createSystemConfigRow('registration_enabled', 'false'),
        createSystemConfigRow('global_ai_circuit_breaker_manual', 'true'),
        createSystemConfigRow('global_daily_ai_cost_limit_fen', '8000'),
        createSystemConfigRow('global_daily_ai_cost_warn_ratio', '   '),
        createSystemConfigRow('learner_daily_voice_sec_limit', 'not-a-number'),
        createSystemConfigRow('learner_daily_photo_count_limit', '20'),
        createSystemConfigRow('learner_daily_blurry_free_limit', null),
        createSystemConfigRow('creator_daily_tts_limit', 100),
      ],
    });

    const first = await service.getSystemConfig();
    expect(first).toEqual({
      registrationEnabled: false,
      manualCircuitBreaker: true,
      dailyCostLimitFen: 8000,
      warnRatio: 0.7,
      voiceSecLimit: 300,
      photoCountLimit: 20,
      blurryFreeLimit: 5,
      creatorTtsLimit: 100,
    });
    expect(mocks.listAll).toHaveBeenCalledTimes(1);

    await service.getSystemConfig(true);
    expect(mocks.listAll).toHaveBeenCalledTimes(2);

    mocks.listAll.mockResolvedValueOnce([
      createSystemConfigRow('registration_enabled', 'true'),
      createSystemConfigRow('global_ai_circuit_breaker_manual', 'invalid'),
    ]);
    const refreshed = await service.getSystemConfig(true);
    expect(refreshed.registrationEnabled).toBe(true);
    expect(refreshed.manualCircuitBreaker).toBe(false);
  });

  it('detects circuit breaker open when cost reaches limit without auto_tripped_at', async () => {
    const open = createService({
      cost: createDailyCostRow({
        estimated_cost_fen: 5000,
        auto_tripped_at: null,
      }),
    });
    expect(await open.service.isCircuitBreakerOpen()).toBe(true);

    const closed = createService({
      cost: createDailyCostRow({
        estimated_cost_fen: 4999,
        auto_tripped_at: null,
      }),
    });
    expect(await closed.service.isCircuitBreakerOpen()).toBe(false);
  });

  it('validates inputs and handles non-whitelisted creator TTS quotas', async () => {
    const { service } = createService({
      quota: createDailyQuotaRow({ tts_generated_count: 48 }),
    });

    await expect(
      service.checkLearnerQuota('acc1', 'VOICE_SECONDS', 0),
    ).rejects.toMatchObject<Partial<ApiError>>({
      statusCode: 400,
      errorCode: 'INVALID_REQUIRED_UNITS',
    });

    await expect(
      service.checkCreatorTtsQuota('acc1', -1),
    ).rejects.toMatchObject<Partial<ApiError>>({
      statusCode: 400,
      errorCode: 'INVALID_REQUESTED_COUNT',
    });

    await expect(
      service.recordGlobalAiCost({ estimatedCostFenDelta: -5 }),
    ).rejects.toMatchObject<Partial<ApiError>>({
      statusCode: 400,
      errorCode: 'INVALID_COST_DELTA',
    });

    await expect(
      service.recordBlurryPhotoUsage('acc1', 1.5),
    ).rejects.toMatchObject<Partial<ApiError>>({
      statusCode: 400,
      errorCode: 'INVALID_BLURRY_COUNT',
    });

    const allowed = await service.checkCreatorTtsQuota('acc1', 2);
    expect(allowed).toEqual({
      source: 'DAILY_FREE',
      allowed: true,
      remaining: 2,
      limit: 50,
    });

    const exceeded = await service.checkCreatorTtsQuota('acc1', 3);
    expect(exceeded).toEqual({
      source: 'SELF_CHECKED',
      allowed: false,
      reason: 'DAILY_QUOTA_EXCEEDED',
      remaining: 2,
      limit: 50,
    });

    const whitelisted = await service.checkCreatorTtsQuota('acc1', 100, {
      isWhitelisted: true,
    });
    expect(whitelisted).toEqual({
      source: 'EXTRA_QUOTA',
      allowed: true,
      remaining: 2,
      limit: 50,
    });
  });

  it('handles zero blurry count, purely-free blurry usage, and already-marked cost warnings', async () => {
    const { service, mocks } = createService({
      quota: createDailyQuotaRow({ blurry_free_retry_count: 1 }),
    });

    const zeroRes = await service.recordBlurryPhotoUsage('acc1', 0);
    expect(zeroRes).toEqual({ freeUsed: 0, overflowPaidFromDaily: 0 });
    expect(mocks.findByAccountAndDate).not.toHaveBeenCalled();

    const freeOnly = await service.recordBlurryPhotoUsage('acc1', 2);
    expect(freeOnly).toEqual({ freeUsed: 2, overflowPaidFromDaily: 0 });
    expect(mocks.incrementBlurryFreeRetryCount).toHaveBeenCalledTimes(1);
    expect(mocks.incrementPhotoCount).not.toHaveBeenCalled();

    mocks.findByAccountAndDate.mockResolvedValueOnce(
      createDailyQuotaRow({ blurry_free_retry_count: 5 }),
    );
    const overflowOnly = await service.recordBlurryPhotoUsage('acc1', 2);
    expect(overflowOnly).toEqual({ freeUsed: 0, overflowPaidFromDaily: 2 });
    expect(mocks.incrementBlurryFreeRetryCount).toHaveBeenCalledTimes(1);
    expect(mocks.incrementPhotoCount).toHaveBeenCalledTimes(1);

    mocks.incrementCost.mockResolvedValueOnce(
      createDailyCostRow({ estimated_cost_fen: 6000 }),
    );
    mocks.markWarningSent.mockResolvedValueOnce(null);
    mocks.markAutoTripped.mockResolvedValueOnce(null);
    const concurrentCost = await service.recordGlobalAiCost({
      estimatedCostFenDelta: 1000,
    });
    expect(concurrentCost).toEqual({
      costDate: '2026-12-27',
      estimatedCostFen: 6000,
      warningTriggered: false,
      autoTripped: false,
    });
  });
});

describe('MediaService', () => {
  const baseNow = new Date('2026-12-27T02:00:00.000Z'); // 2026-12-27 Asia/Shanghai

  function createMediaService() {
    const createPendingPlaceholder = jest
      .fn()
      .mockResolvedValue(createMediaRow({ id: 'plc123456789' }));
    const listExpiredUncleaned = jest.fn().mockResolvedValue([]);
    const markCleaned = jest.fn().mockResolvedValue(1);
    const send = jest.fn().mockResolvedValue({});
    const presignFn: PresignFn = jest
      .fn()
      .mockResolvedValue('https://vipaa.oss.example.com/signed-url');

    const service = new MediaService({
      attemptMediaMapper: {
        createPendingPlaceholder,
        listExpiredUncleaned,
        markCleaned,
      } as unknown as AttemptMediaMapper,
      s3Client: { send } as unknown as S3Client,
      bucket: 'vipaa-private-bucket',
      presignFn,
      clock: () => baseNow,
    });

    return {
      service,
      mocks: {
        createPendingPlaceholder,
        listExpiredUncleaned,
        markCleaned,
        send,
        presignFn,
      },
    };
  }

  it('rejects unsupported MIME types and oversized uploads', async () => {
    const { service } = createMediaService();

    await expect(
      service.presignUpload({
        accountId: 'acc123456789',
        purpose: 'RECITE_AUDIO',
        contentType: 'image/png',
        sizeBytes: 1024,
      }),
    ).rejects.toMatchObject<Partial<ApiError>>({
      statusCode: 400,
      errorCode: 'UNSUPPORTED_MEDIA_TYPE',
    });

    await expect(
      service.presignUpload({
        accountId: 'acc123456789',
        purpose: 'VISION_PHOTO',
        contentType: 'image/jpeg',
        sizeBytes: 4 * 1024 * 1024 + 1,
      }),
    ).rejects.toMatchObject<Partial<ApiError>>({
      statusCode: 400,
      errorCode: 'MEDIA_SIZE_EXCEEDED',
    });

    await expect(
      service.presignUpload({
        accountId: 'acc123456789',
        purpose: 'AVATAR',
        contentType: 'image/webp',
        sizeBytes: 2 * 1024 * 1024 + 1,
      }),
    ).rejects.toMatchObject<Partial<ApiError>>({
      statusCode: 400,
      errorCode: 'MEDIA_SIZE_EXCEEDED',
    });
  });

  it('creates account-scoped keys and PENDING (+24h) placeholders for audio/photo but skips avatar', async () => {
    const { service, mocks } = createMediaService();

    const audio = await service.presignUpload({
      accountId: 'acc123456789',
      purpose: 'RECITE_AUDIO',
      contentType: 'audio/webm;codecs=opus',
      sizeBytes: 2048,
    });

    expect(audio.mediaKey).toMatch(
      /^recite_audio\/20261227\/acc123456789\/[A-Za-z0-9_-]+\.webm$/,
    );
    expect(audio.expiresInSec).toBe(300);
    expect(audio.placeholderId).toBe('plc123456789');
    expect(mocks.createPendingPlaceholder).toHaveBeenCalledTimes(1);
    const placeholderArg = mocks.createPendingPlaceholder.mock.calls[0]?.[0] as {
      mediaType: string;
      expiresAt: Date;
    };
    expect(placeholderArg.mediaType).toBe('AUDIO');
    expect(placeholderArg.expiresAt.toISOString()).toBe(
      '2026-12-28T02:00:00.000Z',
    );

    const avatar = await service.presignUpload({
      accountId: 'acc123456789',
      purpose: 'AVATAR',
      contentType: 'image/png',
      sizeBytes: 1024,
    });
    expect(avatar.mediaKey).toMatch(
      /^avatar\/20261227\/acc123456789\/[A-Za-z0-9_-]+\.png$/,
    );
    expect(avatar.placeholderId).toBeNull();
    expect(mocks.createPendingPlaceholder).toHaveBeenCalledTimes(1);
  });

  it('cleans up expired media and continues when a single S3 delete fails', async () => {
    const { service, mocks } = createMediaService();
    mocks.listExpiredUncleaned.mockResolvedValue([
      createMediaRow({ id: 'm1', media_key: 'recite_audio/20261226/a/1.mp3' }),
      createMediaRow({ id: 'm2', media_key: 'vision_photo/20261226/a/2.jpg' }),
      createMediaRow({ id: 'm3', media_key: 'recite_audio/20261226/a/3.mp3' }),
    ]);
    mocks.send
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(new Error('S3_TIMEOUT'))
      .mockResolvedValueOnce({});

    const summary = await service.cleanupExpiredMedia(10);
    expect(summary).toEqual({ scanned: 3, cleaned: 2, failed: 1 });
    expect(mocks.markCleaned).toHaveBeenCalledTimes(2);
    expect(mocks.markCleaned).toHaveBeenNthCalledWith(1, ['m1'], baseNow);
    expect(mocks.markCleaned).toHaveBeenNthCalledWith(2, ['m3'], baseNow);
  });

  it('validates presignUpload accountId, purpose, and sizeBytes and creates IMAGE placeholder', async () => {
    const { service, mocks } = createMediaService();

    await expect(
      service.presignUpload({
        accountId: '   ',
        purpose: 'VISION_PHOTO',
        contentType: 'image/jpeg',
        sizeBytes: 1024,
      }),
    ).rejects.toMatchObject<Partial<ApiError>>({
      statusCode: 400,
      errorCode: 'INVALID_ACCOUNT_ID',
    });

    await expect(
      service.presignUpload({
        accountId: 'acc123456789',
        purpose: 'INVALID' as unknown as MediaUploadPurpose,
        contentType: 'image/jpeg',
        sizeBytes: 1024,
      }),
    ).rejects.toMatchObject<Partial<ApiError>>({
      statusCode: 400,
      errorCode: 'INVALID_MEDIA_PURPOSE',
    });

    await expect(
      service.presignUpload({
        accountId: 'acc123456789',
        purpose: 'VISION_PHOTO',
        contentType: 'image/jpeg',
        sizeBytes: 0,
      }),
    ).rejects.toMatchObject<Partial<ApiError>>({
      statusCode: 400,
      errorCode: 'MEDIA_SIZE_INVALID',
    });

    const photo = await service.presignUpload({
      accountId: 'acc123456789',
      purpose: 'VISION_PHOTO',
      contentType: 'image/jpeg',
      sizeBytes: 2048,
    });
    expect(photo.mediaKey).toMatch(
      /^vision_photo\/20261227\/acc123456789\/[A-Za-z0-9_-]+\.jpg$/,
    );
    expect(photo.placeholderId).toBe('plc123456789');
    expect(mocks.createPendingPlaceholder).toHaveBeenCalledWith(
      expect.objectContaining({ mediaType: 'IMAGE', sizeBytes: 2048 }),
      undefined,
    );
  });

  it('validates and signs presignReadUrl and deleteObject inputs', async () => {
    const { service, mocks } = createMediaService();

    await expect(service.presignReadUrl('   ')).rejects.toMatchObject<
      Partial<ApiError>
    >({
      statusCode: 400,
      errorCode: 'INVALID_MEDIA_KEY',
    });

    await expect(
      service.presignReadUrl('vision_photo/a.jpg', 0),
    ).rejects.toMatchObject<Partial<ApiError>>({
      statusCode: 400,
      errorCode: 'INVALID_EXPIRY',
    });

    const signed = await service.presignReadUrl('vision_photo/a.jpg', 120);
    expect(signed).toBe('https://vipaa.oss.example.com/signed-url');
    expect(mocks.presignFn).toHaveBeenCalledTimes(1);

    await expect(service.deleteObject('')).rejects.toMatchObject<
      Partial<ApiError>
    >({
      statusCode: 400,
      errorCode: 'INVALID_MEDIA_KEY',
    });

    await service.deleteObject('vision_photo/a.jpg');
    expect(mocks.send).toHaveBeenCalledTimes(1);
  });
});
