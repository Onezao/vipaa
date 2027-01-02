/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError, type DatabaseService } from '@topeetop/shared-core';
import {
  ClientAppMapper,
  DailyProviderCostMapper,
  GlobalAudioAssetMapper,
  MediaJobMapper,
  VoiceRouteMapper,
  type DbClient,
} from '../../src/db/index.js';

function createMockDb(executeQueryImpl?: jest.Mock): DatabaseService {
  const executeQuery = executeQueryImpl ?? jest.fn().mockResolvedValue([]);
  return { executeQuery } as unknown as DatabaseService;
}

function createMockClient(queryImpl?: jest.Mock): DbClient {
  const query = queryImpl ?? jest.fn().mockResolvedValue({ rows: [], rowCount: 0 });
  return { query };
}

describe('audio.* DI Mappers', () => {
  describe('BaseMapper DI guard', () => {
    it('throws ApiError when DatabaseService is omitted', () => {
      expect(() => new ClientAppMapper(undefined)).toThrow(ApiError);
      try {
        new ClientAppMapper(undefined);
      } catch (err) {
        expect(ApiError.isApiError(err)).toBe(true);
        if (ApiError.isApiError(err)) {
          expect(err.errorCode).toBe('DATABASE_SERVICE_REQUIRED');
        }
      }
    });
  });

  describe('ClientAppMapper', () => {
    it('queries active client app by key hash using explicit audio. schema', async () => {
      const mockRow = { id: 'app123456789', app_code: 'vipaa-prod', status: 'ACTIVE' };
      const executeQuery = jest.fn().mockResolvedValue([mockRow]);
      const mapper = new ClientAppMapper(createMockDb(executeQuery));

      const result = await mapper.findActiveByKeyHash('a'.repeat(64));

      expect(result).toEqual(mockRow);
      expect(executeQuery).toHaveBeenCalledTimes(1);
      const [sql, params] = executeQuery.mock.calls[0] as [string, unknown[]];
      expect(sql).toContain('FROM audio.client_apps');
      expect(sql).toContain("status = 'ACTIVE'");
      expect(params).toEqual(['a'.repeat(64)]);
    });

    it('queries client app by key hash regardless of status for 401/403 differentiation', async () => {
      const mockRow = { id: 'app123456789', app_code: 'vipaa-prod', status: 'DISABLED' };
      const executeQuery = jest.fn().mockResolvedValue([mockRow]);
      const mapper = new ClientAppMapper(createMockDb(executeQuery));

      const result = await mapper.findByKeyHash('b'.repeat(64));

      expect(result).toEqual(mockRow);
      const [sql, params] = executeQuery.mock.calls[0] as [string, unknown[]];
      expect(sql).toContain('FROM audio.client_apps');
      expect(sql).toContain('WHERE key_hash = $1');
      expect(sql).not.toContain("status = 'ACTIVE'");
      expect(params).toEqual(['b'.repeat(64)]);
    });

    it('queries client app by app_code and supports transactional DbClient', async () => {
      const mockRow = { id: 'app123456789', app_code: 'vipaa-dev' };
      const query = jest.fn().mockResolvedValue({ rows: [mockRow], rowCount: 1 });
      const mapper = new ClientAppMapper(createMockDb());

      const result = await mapper.findByAppCode('vipaa-dev', createMockClient(query));

      expect(result).toEqual(mockRow);
      const [sql, params] = query.mock.calls[0] as [string, unknown[]];
      expect(sql).toContain('FROM audio.client_apps');
      expect(sql).toContain('WHERE app_code = $1');
      expect(params).toEqual(['vipaa-dev']);
    });
  });

  describe('VoiceRouteMapper', () => {
    it('lists enabled non-experimental voice routes filtered by locale', async () => {
      const rows = [{ voice_code: 'ZH_FEMALE_STANDARD', locale: 'zh-CN' }];
      const executeQuery = jest.fn().mockResolvedValue(rows);
      const mapper = new VoiceRouteMapper(createMockDb(executeQuery));

      const result = await mapper.listEnabledNonExperimentalByLocale('zh-CN');

      expect(result).toEqual(rows);
      const [sql, params] = executeQuery.mock.calls[0] as [string, unknown[]];
      expect(sql).toContain('FROM audio.voice_routes');
      expect(sql).toContain('enabled = TRUE');
      expect(sql).toContain('is_experimental = FALSE');
      expect(params).toEqual(['zh-CN']);
    });

    it('lists all enabled non-experimental voice routes when locale is omitted', async () => {
      const executeQuery = jest.fn().mockResolvedValue([]);
      const mapper = new VoiceRouteMapper(createMockDb(executeQuery));

      await mapper.listEnabledNonExperimentalByLocale();

      const [sql, params] = executeQuery.mock.calls[0] as [string, unknown[]];
      expect(sql).toContain('FROM audio.voice_routes');
      expect(sql).not.toContain('locale = $1');
      expect(params).toEqual([]);
    });

    it('finds a voice route by voice_code', async () => {
      const row = { voice_code: 'EN_FEMALE_STANDARD', primary_provider: 'GOOGLE' };
      const executeQuery = jest.fn().mockResolvedValue([row]);
      const mapper = new VoiceRouteMapper(createMockDb(executeQuery));

      const result = await mapper.findByVoiceCode('EN_FEMALE_STANDARD');

      expect(result).toEqual(row);
      const [sql, params] = executeQuery.mock.calls[0] as [string, unknown[]];
      expect(sql).toContain('FROM audio.voice_routes');
      expect(params).toEqual(['EN_FEMALE_STANDARD']);
    });
  });

  describe('GlobalAudioAssetMapper', () => {
    it('short-circuits findReadyByContentHashes on empty array without hitting DB', async () => {
      const executeQuery = jest.fn();
      const mapper = new GlobalAudioAssetMapper(createMockDb(executeQuery));

      const result = await mapper.findReadyByContentHashes([]);
      expect(result).toEqual([]);
      expect(executeQuery).not.toHaveBeenCalled();
    });

    it('queries READY assets by content_hash array', async () => {
      const hashes = ['a'.repeat(64), 'b'.repeat(64)];
      const executeQuery = jest.fn().mockResolvedValue([{ id: 'ast123456789' }]);
      const mapper = new GlobalAudioAssetMapper(createMockDb(executeQuery));

      await mapper.findReadyByContentHashes(hashes);

      const [sql, params] = executeQuery.mock.calls[0] as [string, unknown[]];
      expect(sql).toContain('FROM audio.global_audio_assets');
      expect(sql).toContain('ANY($1::char(64)[])');
      expect(sql).toContain("status = 'READY'");
      expect(params).toEqual([hashes]);
    });

    it('upserts GENERATING placeholder with FAILED/ARCHIVED guard and revision increment on ARCHIVED', async () => {
      const executeQuery = jest.fn().mockResolvedValue([{ id: 'ast123456789', revision: 2 }]);
      const mapper = new GlobalAudioAssetMapper(createMockDb(executeQuery));

      const row = await mapper.upsertGeneratingPlaceholder({
        contentHash: 'c'.repeat(64),
        locale: 'zh-CN',
        voiceCode: 'ZH_FEMALE_STANDARD',
        normalizedText: '床前明月光',
        charCount: 5,
      });

      expect(row).toEqual({ id: 'ast123456789', revision: 2 });
      const [sql, params] = executeQuery.mock.calls[0] as [string, unknown[]];
      expect(sql).toContain('INSERT INTO audio.global_audio_assets');
      expect(sql).toContain('ON CONFLICT (content_hash) DO UPDATE SET');
      expect(sql).toContain("WHEN audio.global_audio_assets.status = 'ARCHIVED'");
      expect(sql).toContain('audio.global_audio_assets.revision + 1');
      expect(sql).toContain("WHERE audio.global_audio_assets.status IN ('FAILED', 'ARCHIVED')");
      // First param is auto-generated 12-char short UUID
      expect(typeof params[0]).toBe('string');
      expect((params[0] as string).length).toBe(12);
    });

    it('marks asset READY with optimistic revision guard and FAILED only when currently GENERATING', async () => {
      const executeQuery = jest.fn().mockResolvedValue([{ id: 'ast123456789', status: 'READY' }]);
      const mapper = new GlobalAudioAssetMapper(createMockDb(executeQuery));

      await mapper.markReady({
        id: 'ast123456789',
        revision: 2,
        provider: 'DASHSCOPE',
        storageKey: `audio/shared/${'c'.repeat(64)}_v2.mp3`,
        publicUrl: `https://img.topee.top/audio/shared/${'c'.repeat(64)}_v2.mp3`,
        audioDurationSec: 4.52,
      });

      const [readySql, readyParams] = executeQuery.mock.calls[0] as [string, unknown[]];
      expect(readySql).toContain('UPDATE audio.global_audio_assets');
      expect(readySql).toContain("status = 'READY'");
      expect(readySql).toContain("AND status = 'GENERATING'");
      expect(readySql).toContain('AND revision = $6');
      expect(readyParams[4]).toBe(4.52);
      expect(readyParams[5]).toBe(2);

      await mapper.markFailedIfGenerating('ast123456789', 'PROVIDER_SYNTHESIS_FAILED');
      const [failSql, failParams] = executeQuery.mock.calls[1] as [string, unknown[]];
      expect(failSql).toContain("status = 'FAILED'");
      expect(failSql).toContain("AND status = 'GENERATING'");
      expect(failParams).toEqual(['ast123456789', 'PROVIDER_SYNTHESIS_FAILED']);
    });
  });

  describe('MediaJobMapper', () => {
    it('enforces app_code scoping in findByIdAndAppCode for IDOR protection', async () => {
      const executeQuery = jest.fn().mockResolvedValue([{ id: 'job123456789', app_code: 'vipaa-prod' }]);
      const mapper = new MediaJobMapper(createMockDb(executeQuery));

      await mapper.findByIdAndAppCode('job123456789', 'vipaa-prod');

      const [sql, params] = executeQuery.mock.calls[0] as [string, unknown[]];
      expect(sql).toContain('FROM audio.media_jobs');
      expect(sql).toContain('WHERE id = $1');
      expect(sql).toContain('AND app_code = $2');
      expect(params).toEqual(['job123456789', 'vipaa-prod']);
    });

    it('creates cache-hit job and queued job with proper callback_status and 12-char short IDs', async () => {
      const executeQuery = jest
        .fn()
        .mockResolvedValueOnce([{ id: 'job111111111', status: 'CACHE_HIT' }])
        .mockResolvedValueOnce([{ id: 'job222222222', status: 'QUEUED' }])
        .mockResolvedValueOnce([{ id: 'job333333333', status: 'QUEUED' }]);
      const mapper = new MediaJobMapper(createMockDb(executeQuery));

      await mapper.createCacheHitJob({
        assetId: 'ast123456789',
        contentHash: 'd'.repeat(64),
        appCode: 'vipaa-prod',
        env: 'PROD',
        businessRef: 'vipaa:step:1',
        locale: 'zh-CN',
        voiceCode: 'ZH_FEMALE_STANDARD',
        provider: 'DASHSCOPE',
        inputCharCount: 16,
        audioDurationSec: 5.2,
        statDate: '2027-01-02',
      });

      const [hitSql, hitParams] = executeQuery.mock.calls[0] as [string, unknown[]];
      expect(hitSql).toContain('INSERT INTO audio.media_jobs');
      expect(hitSql).toContain("'CACHE_HIT'");
      expect((hitParams[0] as string).length).toBe(12);

      // With callbackUrl -> callback_status = 'PENDING'
      await mapper.createQueuedJob({
        contentHash: 'e'.repeat(64),
        appCode: 'vipaa-prod',
        env: 'PROD',
        callbackUrl: 'https://api.vipaa.topee.top/callback',
        locale: 'en-US',
        voiceCode: 'EN_FEMALE_STANDARD',
        provider: 'GOOGLE',
        inputCharCount: 20,
        reservedCostFen: 2,
        statDate: '2027-01-02',
        expiresAt: new Date('2027-01-02T16:03:00.000Z'),
      });
      const [, queuedWithCbParams] = executeQuery.mock.calls[1] as [string, unknown[]];
      expect(queuedWithCbParams[6]).toBe('PENDING');

      // Without callbackUrl -> callback_status = 'SKIPPED'
      await mapper.createQueuedJob({
        contentHash: 'f'.repeat(64),
        appCode: 'vipaa-dev',
        env: 'DEV',
        locale: 'en-US',
        voiceCode: 'EN_FEMALE_STANDARD',
        inputCharCount: 20,
        reservedCostFen: 2,
        statDate: '2027-01-02',
        expiresAt: new Date('2027-01-02T16:03:00.000Z'),
      });
      const [, queuedNoCbParams] = executeQuery.mock.calls[2] as [string, unknown[]];
      expect(queuedNoCbParams[6]).toBe('SKIPPED');
    });

    it('enforces QUEUED/SYNTHESIZING state guards on terminal transitions and timeout recovery', async () => {
      const executeQuery = jest.fn().mockResolvedValue([{ id: 'job123456789' }]);
      const mapper = new MediaJobMapper(createMockDb(executeQuery));

      await mapper.markSynthesizing('job123456789', 'DASHSCOPE');
      await mapper.markSucceeded({
        id: 'job123456789',
        assetId: 'ast123456789',
        provider: 'DASHSCOPE',
        audioDurationSec: 6.4,
        inputTokens: 40,
        outputTokens: 180,
        estimatedCostFen: 3,
        durationMs: 2400,
      });
      await mapper.markCacheHitFromQueue({
        id: 'job123456789',
        assetId: 'ast123456789',
        provider: 'DASHSCOPE',
        audioDurationSec: 6.4,
        durationMs: 120,
      });
      await mapper.markFailed({
        id: 'job123456789',
        errorCode: 'PROVIDER_SYNTHESIS_FAILED',
        durationMs: 1500,
      });
      await mapper.markTimedOutIfExpired('job123456789');
      await mapper.updateCallbackDelivery({
        id: 'job123456789',
        callbackStatus: 'DELIVERED',
        callbackAttempts: 1,
      });

      const synthSql = (executeQuery.mock.calls[0] as [string])[0];
      expect(synthSql).toContain("WHERE id = $1");
      expect(synthSql).toContain("AND status = 'QUEUED'");

      const succSql = (executeQuery.mock.calls[1] as [string])[0];
      expect(succSql).toContain("AND status IN ('QUEUED', 'SYNTHESIZING')");

      const hitFromQueueSql = (executeQuery.mock.calls[2] as [string])[0];
      expect(hitFromQueueSql).toContain("status = 'CACHE_HIT'");
      expect(hitFromQueueSql).toContain("AND status IN ('QUEUED', 'SYNTHESIZING')");

      const failSql = (executeQuery.mock.calls[3] as [string])[0];
      expect(failSql).toContain("status = 'FAILED'");
      expect(failSql).toContain("AND status IN ('QUEUED', 'SYNTHESIZING')");

      const timeoutSql = (executeQuery.mock.calls[4] as [string])[0];
      expect(timeoutSql).toContain('expires_at < NOW()');
      expect(timeoutSql).toContain("AND status IN ('QUEUED', 'SYNTHESIZING')");

      const cbSql = (executeQuery.mock.calls[5] as [string])[0];
      expect(cbSql).toContain('SET callback_status = $2');
      expect(cbSql).toContain('callback_attempts = $3');
    });
  });

  describe('DailyProviderCostMapper', () => {
    it('atomically reserves budget with WHERE estimated_cost_fen + $reserved <= $budget guard', async () => {
      const executeQuery = jest
        .fn()
        .mockResolvedValueOnce([{ scope_key: 'GLOBAL_PROD', estimated_cost_fen: 10 }])
        .mockResolvedValueOnce([]);
      const mapper = new DailyProviderCostMapper(createMockDb(executeQuery));

      const reserved = await mapper.reserveBudgetIfWithinLimit({
        costDate: '2027-01-02',
        scopeKey: 'GLOBAL_PROD',
        provider: 'DASHSCOPE',
        reservedCostFen: 10,
        dailyBudgetFen: 5000,
      });
      expect(reserved).toEqual({ scope_key: 'GLOBAL_PROD', estimated_cost_fen: 10 });

      const [sql, params] = executeQuery.mock.calls[0] as [string, unknown[]];
      expect(sql).toContain('INSERT INTO audio.daily_provider_costs');
      expect(sql).toContain('WHERE $4::int <= $5::int');
      expect(sql).toContain('WHERE audio.daily_provider_costs.estimated_cost_fen + $4::int <= $5::int');
      expect(params).toEqual(['2027-01-02', 'GLOBAL_PROD', 'DASHSCOPE', 10, 5000]);

      // Exceeding budget returns null
      const rejected = await mapper.reserveBudgetIfWithinLimit({
        costDate: '2027-01-02',
        scopeKey: 'APP:vipaa-dev',
        provider: 'GOOGLE',
        reservedCostFen: 600,
        dailyBudgetFen: 500,
      });
      expect(rejected).toBeNull();
    });

    it('enforces cross-provider aggregate daily budget across DASHSCOPE + GOOGLE in transaction', async () => {
      const query = jest
        .fn()
        // 1st call: advisory lock
        .mockResolvedValueOnce({ rows: [{}], rowCount: 1 })
        // 2nd call: FOR UPDATE returns existing DASHSCOPE=300 + GOOGLE=180 (sum=480)
        .mockResolvedValueOnce({
          rows: [{ estimated_cost_fen: 300 }, { estimated_cost_fen: 180 }],
          rowCount: 2,
        })
        // 3rd call (second test): advisory lock
        .mockResolvedValueOnce({ rows: [{}], rowCount: 1 })
        // 4th call: FOR UPDATE returns sum=480
        .mockResolvedValueOnce({
          rows: [{ estimated_cost_fen: 300 }, { estimated_cost_fen: 180 }],
          rowCount: 2,
        })
        // 5th call: UPSERT succeeds for GOOGLE (+20 => total 500 <= 500)
        .mockResolvedValueOnce({
          rows: [{ scope_key: 'GLOBAL_PROD', provider: 'GOOGLE', estimated_cost_fen: 200 }],
          rowCount: 1,
        });

      const txClient = createMockClient(query);
      const mapper = new DailyProviderCostMapper(createMockDb());

      // 480 + 21 > 500 -> rejected without UPSERT
      const rejected = await mapper.reserveScopeBudgetIfWithinLimit(
        {
          costDate: '2027-01-02',
          scopeKey: 'GLOBAL_PROD',
          provider: 'GOOGLE',
          reservedCostFen: 21,
          dailyBudgetFen: 500,
        },
        txClient,
      );
      expect(rejected).toBeNull();
      expect(query).toHaveBeenCalledTimes(2);
      expect((query.mock.calls[0] as [string])[0]).toContain('pg_advisory_xact_lock');
      expect((query.mock.calls[1] as [string])[0]).toContain('FOR UPDATE');

      // 480 + 20 <= 500 -> allowed and upserts GOOGLE row
      const allowed = await mapper.reserveScopeBudgetIfWithinLimit(
        {
          costDate: '2027-01-02',
          scopeKey: 'GLOBAL_PROD',
          provider: 'GOOGLE',
          reservedCostFen: 20,
          dailyBudgetFen: 500,
        },
        txClient,
      );
      expect(allowed).toEqual({
        scope_key: 'GLOBAL_PROD',
        provider: 'GOOGLE',
        estimated_cost_fen: 200,
      });
      expect(query).toHaveBeenCalledTimes(5);
      expect((query.mock.calls[4] as [string])[0]).toContain('ON CONFLICT (cost_date, scope_key, provider) DO UPDATE');
    });

    it('rejects negative reservation or refund values with ApiError', async () => {
      const mapper = new DailyProviderCostMapper(createMockDb());

      await expect(
        mapper.reserveBudgetIfWithinLimit({
          costDate: '2027-01-02',
          scopeKey: 'GLOBAL_PROD',
          provider: 'DASHSCOPE',
          reservedCostFen: -5,
          dailyBudgetFen: 5000,
        }),
      ).rejects.toThrow(ApiError);

      await expect(
        mapper.refundReservedCost({
          costDate: '2027-01-02',
          scopeKey: 'GLOBAL_PROD',
          provider: 'DASHSCOPE',
          reservedCostFen: -1,
        }),
      ).rejects.toThrow(ApiError);
    });

    it('adjusts cost delta, refunds reserved cost, and records cache hits cleanly', async () => {
      const executeQuery = jest
        .fn()
        .mockResolvedValueOnce([{ estimated_cost_fen: 8 }])
        .mockResolvedValueOnce([{ estimated_cost_fen: 0 }])
        .mockResolvedValueOnce([{ cache_hit_count: 1, estimated_cost_fen: 0 }]);
      const mapper = new DailyProviderCostMapper(createMockDb(executeQuery));

      await mapper.adjustAfterSettlement({
        costDate: '2027-01-02',
        scopeKey: 'GLOBAL_PROD',
        provider: 'DASHSCOPE',
        costDeltaFen: -2,
        inputCharCountDelta: 32,
        inputTokensDelta: 45,
        outputTokensDelta: 198,
      });

      const [adjustSql, adjustParams] = executeQuery.mock.calls[0] as [string, unknown[]];
      expect(adjustSql).toContain('UPDATE audio.daily_provider_costs');
      expect(adjustSql).toContain('GREATEST(0, estimated_cost_fen + $7)');
      expect(adjustParams).toEqual(['2027-01-02', 'GLOBAL_PROD', 'DASHSCOPE', 32, 45, 198, -2]);

      await mapper.refundReservedCost({
        costDate: '2027-01-02',
        scopeKey: 'GLOBAL_PROD',
        provider: 'DASHSCOPE',
        reservedCostFen: 8,
      });
      const [refundSql, refundParams] = executeQuery.mock.calls[1] as [string, unknown[]];
      expect(refundSql).toContain('GREATEST(0, estimated_cost_fen - $4)');
      expect(refundParams).toEqual(['2027-01-02', 'GLOBAL_PROD', 'DASHSCOPE', 8]);

      const hitRow = await mapper.recordCacheHit({
        costDate: '2027-01-02',
        scopeKey: 'GLOBAL_PROD',
        inputCharCountDelta: 24,
      });
      expect(hitRow).toEqual({ cache_hit_count: 1, estimated_cost_fen: 0 });
      const [hitSql, hitParams] = executeQuery.mock.calls[2] as [string, unknown[]];
      expect(hitSql).toContain('cache_hit_count = audio.daily_provider_costs.cache_hit_count + 1');
      expect(hitParams).toEqual(['2027-01-02', 'GLOBAL_PROD', 'CACHE', 24]);
    });
  });
});
