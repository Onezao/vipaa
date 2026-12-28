/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError, generateShortUuid } from '@topeetop/shared-core';
import type { DbClient } from '../../db/BaseMapper.js';
import type { DailyAiQuotaMapper } from '../../db/DailyAiQuotaMapper.js';
import type { DailyGlobalAiCostMapper } from '../../db/DailyGlobalAiCostMapper.js';
import type { SystemConfigMapper } from '../../db/SystemConfigMapper.js';
import { getBeijingDate } from './date.utils.js';

export type QuotaResource = 'VOICE_SECONDS' | 'PHOTO_COUNT' | 'TTS_COUNT' | 'NONE';

export interface QuotaResolution {
  source: 'DAILY_FREE' | 'EXTRA_QUOTA' | 'SELF_CHECKED';
  allowed: boolean;
  reason?: 'CIRCUIT_OPEN' | 'DAILY_QUOTA_EXCEEDED';
  remaining: number;
  limit: number;
}

export interface RuntimeSystemConfig {
  registrationEnabled: boolean;
  manualCircuitBreaker: boolean;
  dailyCostLimitFen: number;
  warnRatio: number;
  voiceSecLimit: number;
  photoCountLimit: number;
  blurryFreeLimit: number;
  creatorTtsLimit: number;
}

export interface QuotaAndBreakerServiceDeps {
  systemConfigMapper: SystemConfigMapper;
  dailyAiQuotaMapper: DailyAiQuotaMapper;
  dailyGlobalAiCostMapper: DailyGlobalAiCostMapper;
  clock?: () => Date;
  configCacheTtlMs?: number;
}

export interface GlobalAiCostDelta {
  asrUsedSecDelta?: number;
  vlmUsedImagesDelta?: number;
  ttsUsedCharsDelta?: number;
  estimatedCostFenDelta: number;
}

export interface RecordGlobalAiCostResult {
  costDate: string;
  estimatedCostFen: number;
  warningTriggered: boolean;
  autoTripped: boolean;
}

export interface RecordBlurryPhotoUsageResult {
  freeUsed: number;
  overflowPaidFromDaily: number;
}

const DEFAULT_CONFIG_CACHE_TTL_MS = 4000;

export const DEFAULT_RUNTIME_SYSTEM_CONFIG: Readonly<RuntimeSystemConfig> = {
  registrationEnabled: true,
  manualCircuitBreaker: false,
  dailyCostLimitFen: 5000,
  warnRatio: 0.7,
  voiceSecLimit: 300,
  photoCountLimit: 12,
  blurryFreeLimit: 5,
  creatorTtsLimit: 50,
};

function parseBooleanConfig(value: unknown, fallback: boolean): boolean {
  if (typeof value === 'boolean') {
    return value;
  }
  if (value === 'true') {
    return true;
  }
  if (value === 'false') {
    return false;
  }
  return fallback;
}

function parseNumberConfig(value: unknown, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return fallback;
}

export class QuotaAndBreakerService {
  private readonly systemConfigMapper: SystemConfigMapper;
  private readonly dailyAiQuotaMapper: DailyAiQuotaMapper;
  private readonly dailyGlobalAiCostMapper: DailyGlobalAiCostMapper;
  private readonly clock: () => Date;
  private readonly configCacheTtlMs: number;

  private cachedConfig: RuntimeSystemConfig | null = null;
  private cachedConfigExpiresAtMs = 0;

  constructor(deps: QuotaAndBreakerServiceDeps) {
    this.systemConfigMapper = deps.systemConfigMapper;
    this.dailyAiQuotaMapper = deps.dailyAiQuotaMapper;
    this.dailyGlobalAiCostMapper = deps.dailyGlobalAiCostMapper;
    this.clock = deps.clock ?? (() => new Date());
    this.configCacheTtlMs = deps.configCacheTtlMs ?? DEFAULT_CONFIG_CACHE_TTL_MS;
  }

  async getSystemConfig(forceRefresh = false): Promise<RuntimeSystemConfig> {
    const nowMs = this.clock().getTime();
    if (
      !forceRefresh &&
      this.cachedConfig !== null &&
      nowMs < this.cachedConfigExpiresAtMs
    ) {
      return { ...this.cachedConfig };
    }

    const rows = await this.systemConfigMapper.listAll();
    const map = new Map<string, unknown>();
    for (const row of rows) {
      map.set(row.config_key, row.config_value);
    }

    const snapshot: RuntimeSystemConfig = {
      registrationEnabled: parseBooleanConfig(
        map.get('registration_enabled'),
        DEFAULT_RUNTIME_SYSTEM_CONFIG.registrationEnabled,
      ),
      manualCircuitBreaker: parseBooleanConfig(
        map.get('global_ai_circuit_breaker_manual'),
        DEFAULT_RUNTIME_SYSTEM_CONFIG.manualCircuitBreaker,
      ),
      dailyCostLimitFen: parseNumberConfig(
        map.get('global_daily_ai_cost_limit_fen'),
        DEFAULT_RUNTIME_SYSTEM_CONFIG.dailyCostLimitFen,
      ),
      warnRatio: parseNumberConfig(
        map.get('global_daily_ai_cost_warn_ratio'),
        DEFAULT_RUNTIME_SYSTEM_CONFIG.warnRatio,
      ),
      voiceSecLimit: parseNumberConfig(
        map.get('learner_daily_voice_sec_limit'),
        DEFAULT_RUNTIME_SYSTEM_CONFIG.voiceSecLimit,
      ),
      photoCountLimit: parseNumberConfig(
        map.get('learner_daily_photo_count_limit'),
        DEFAULT_RUNTIME_SYSTEM_CONFIG.photoCountLimit,
      ),
      blurryFreeLimit: parseNumberConfig(
        map.get('learner_daily_blurry_free_limit'),
        DEFAULT_RUNTIME_SYSTEM_CONFIG.blurryFreeLimit,
      ),
      creatorTtsLimit: parseNumberConfig(
        map.get('creator_daily_tts_limit'),
        DEFAULT_RUNTIME_SYSTEM_CONFIG.creatorTtsLimit,
      ),
    };

    this.cachedConfig = snapshot;
    this.cachedConfigExpiresAtMs = nowMs + this.configCacheTtlMs;
    return { ...snapshot };
  }

  invalidateConfigCache(): void {
    this.cachedConfig = null;
    this.cachedConfigExpiresAtMs = 0;
  }

  async isCircuitBreakerOpen(now?: Date, client?: DbClient): Promise<boolean> {
    const config = await this.getSystemConfig();
    if (config.manualCircuitBreaker) {
      return true;
    }

    const dateKey = getBeijingDate(now ?? this.clock());
    const dailyCost = await this.dailyGlobalAiCostMapper.findByDate(dateKey, client);
    if (!dailyCost) {
      return false;
    }

    return (
      dailyCost.auto_tripped_at !== null ||
      dailyCost.estimated_cost_fen >= config.dailyCostLimitFen
    );
  }

  async checkLearnerQuota(
    accountId: string,
    resource: 'VOICE_SECONDS' | 'PHOTO_COUNT',
    requiredUnits = 1,
    now?: Date,
    client?: DbClient,
  ): Promise<QuotaResolution> {
    if (!Number.isFinite(requiredUnits) || requiredUnits <= 0) {
      throw new ApiError('Required units must be a positive number', 400, 'INVALID_REQUIRED_UNITS');
    }

    const currentNow = now ?? this.clock();
    const config = await this.getSystemConfig();
    const limit =
      resource === 'VOICE_SECONDS' ? config.voiceSecLimit : config.photoCountLimit;

    const breakerOpen = await this.isCircuitBreakerOpen(currentNow, client);
    if (breakerOpen) {
      return {
        source: 'SELF_CHECKED',
        allowed: false,
        reason: 'CIRCUIT_OPEN',
        remaining: 0,
        limit,
      };
    }

    const dateKey = getBeijingDate(currentNow);
    const quota = await this.dailyAiQuotaMapper.findByAccountAndDate(
      accountId,
      dateKey,
      client,
    );

    const used =
      resource === 'VOICE_SECONDS'
        ? (quota?.voice_used_sec ?? 0)
        : (quota?.photo_used_count ?? 0);
    const remaining = Math.max(0, limit - used);

    // Per PRD, voice recitation is allowed whenever remaining seconds > 0.
    const allowed =
      resource === 'VOICE_SECONDS' ? remaining > 0 : remaining >= requiredUnits;

    if (!allowed) {
      return {
        source: 'SELF_CHECKED',
        allowed: false,
        reason: 'DAILY_QUOTA_EXCEEDED',
        remaining,
        limit,
      };
    }

    return {
      source: 'DAILY_FREE',
      allowed: true,
      remaining,
      limit,
    };
  }

  async checkCreatorTtsQuota(
    accountId: string,
    requestedCount = 1,
    options?: { isWhitelisted?: boolean },
    now?: Date,
    client?: DbClient,
  ): Promise<QuotaResolution> {
    if (!Number.isFinite(requestedCount) || requestedCount <= 0) {
      throw new ApiError('Requested count must be a positive number', 400, 'INVALID_REQUESTED_COUNT');
    }

    const currentNow = now ?? this.clock();
    const config = await this.getSystemConfig();
    const limit = config.creatorTtsLimit;

    const breakerOpen = await this.isCircuitBreakerOpen(currentNow, client);
    if (breakerOpen) {
      return {
        source: 'SELF_CHECKED',
        allowed: false,
        reason: 'CIRCUIT_OPEN',
        remaining: 0,
        limit,
      };
    }

    const dateKey = getBeijingDate(currentNow);
    const quota = await this.dailyAiQuotaMapper.findByAccountAndDate(
      accountId,
      dateKey,
      client,
    );
    const used = quota?.tts_generated_count ?? 0;
    const remaining = Math.max(0, limit - used);

    if (options?.isWhitelisted) {
      return {
        source: 'EXTRA_QUOTA',
        allowed: true,
        remaining,
        limit,
      };
    }

    if (remaining < requestedCount) {
      return {
        source: 'SELF_CHECKED',
        allowed: false,
        reason: 'DAILY_QUOTA_EXCEEDED',
        remaining,
        limit,
      };
    }

    return {
      source: 'DAILY_FREE',
      allowed: true,
      remaining,
      limit,
    };
  }

  async recordGlobalAiCost(
    delta: GlobalAiCostDelta,
    now?: Date,
    client?: DbClient,
  ): Promise<RecordGlobalAiCostResult> {
    if (
      !Number.isFinite(delta.estimatedCostFenDelta) ||
      delta.estimatedCostFenDelta < 0
    ) {
      throw new ApiError('Estimated cost delta must be a non-negative number', 400, 'INVALID_COST_DELTA');
    }

    const currentNow = now ?? this.clock();
    const costDate = getBeijingDate(currentNow);
    const config = await this.getSystemConfig();

    const updated = await this.dailyGlobalAiCostMapper.incrementCost(
      {
        costDate,
        asrUsedSecDelta: delta.asrUsedSecDelta ?? 0,
        vlmUsedImagesDelta: delta.vlmUsedImagesDelta ?? 0,
        ttsUsedCharsDelta: delta.ttsUsedCharsDelta ?? 0,
        estimatedCostFenDelta: delta.estimatedCostFenDelta,
      },
      client,
    );

    const warnThresholdFen = config.dailyCostLimitFen * config.warnRatio;
    let warningTriggered = false;
    if (
      updated.warning_sent_at === null &&
      updated.estimated_cost_fen >= warnThresholdFen
    ) {
      const marked = await this.dailyGlobalAiCostMapper.markWarningSent(
        costDate,
        currentNow,
        client,
      );
      warningTriggered = marked !== null;
    }

    let autoTripped = false;
    if (
      updated.auto_tripped_at === null &&
      updated.estimated_cost_fen >= config.dailyCostLimitFen
    ) {
      const marked = await this.dailyGlobalAiCostMapper.markAutoTripped(
        costDate,
        currentNow,
        client,
      );
      autoTripped = marked !== null;
    }

    return {
      costDate,
      estimatedCostFen: updated.estimated_cost_fen,
      warningTriggered,
      autoTripped,
    };
  }

  async recordBlurryPhotoUsage(
    accountId: string,
    blurryCount: number,
    now?: Date,
    client?: DbClient,
  ): Promise<RecordBlurryPhotoUsageResult> {
    if (!Number.isInteger(blurryCount) || blurryCount < 0) {
      throw new ApiError('Blurry photo count must be a non-negative integer', 400, 'INVALID_BLURRY_COUNT');
    }

    if (blurryCount === 0) {
      return { freeUsed: 0, overflowPaidFromDaily: 0 };
    }

    const currentNow = now ?? this.clock();
    const dateKey = getBeijingDate(currentNow);
    const config = await this.getSystemConfig();
    const existing = await this.dailyAiQuotaMapper.findByAccountAndDate(
      accountId,
      dateKey,
      client,
    );

    const alreadyFreeUsed = existing?.blurry_free_retry_count ?? 0;
    const freeRemaining = Math.max(0, config.blurryFreeLimit - alreadyFreeUsed);
    const freeUsed = Math.min(freeRemaining, blurryCount);
    const overflowPaidFromDaily = blurryCount - freeUsed;

    if (freeUsed > 0) {
      await this.dailyAiQuotaMapper.incrementBlurryFreeRetryCount(
        generateShortUuid(),
        accountId,
        dateKey,
        freeUsed,
        client,
      );
    }

    if (overflowPaidFromDaily > 0) {
      await this.dailyAiQuotaMapper.incrementPhotoCount(
        generateShortUuid(),
        accountId,
        dateKey,
        overflowPaidFromDaily,
        client,
      );
    }

    return { freeUsed, overflowPaidFromDaily };
  }
}
