/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError, generateShortUuid, type DatabaseService } from '@topeetop/shared-core';
import type { DbClient } from '../../db/BaseMapper.js';
import type { DailyAiQuotaMapper } from '../../db/DailyAiQuotaMapper.js';
import type { TtsAudioAssetMapper } from '../../db/TtsAudioAssetMapper.js';
import type {
  CreateCacheHitJobInput,
  TtsGenerationJobMapper,
} from '../../db/TtsGenerationJobMapper.js';
import type { TtsAudioAssetRow, TtsGenerationJobRow, TtsLocale } from '../../types/index.js';
import type { MediaService } from '../shared/MediaService.js';
import type { QuotaAndBreakerService } from '../shared/QuotaAndBreakerService.js';
import { getBeijingDate } from '../shared/date.utils.js';
import { computeTtsContentHash, normalizeTtsText } from './ttsHash.utils.js';
import { resolveVoice } from './voiceCatalog.js';

export const TTS_MAX_TEXT_LENGTH = 2000;
export const TTS_JOB_LEASE_MS = 180 * 1000;
export const TTS_OBJECT_HOURLY_MANUAL_LIMIT = 3;
export const TTS_OBJECT_RATE_WINDOW_MS = 60 * 60 * 1000;
export const TTS_PLAYBACK_URL_EXPIRES_IN_SEC = 180;

export interface TtsJobSucceededContext {
  job: TtsGenerationJobRow;
  asset: TtsAudioAssetRow;
  sourceModule: string;
  sourceObjectId: string;
  audioKey: string;
  audioDurationMs: number | null;
}

export interface TtsJobFailedContext {
  job: TtsGenerationJobRow;
  assetId: string;
  sourceModule: string;
  sourceObjectId: string;
  errorCode: string;
}

export interface TtsJobCompletionHook {
  onSucceeded(tx: DbClient, context: TtsJobSucceededContext): Promise<void>;
  onFailed(tx: DbClient, context: TtsJobFailedContext): Promise<void>;
}

export interface TtsEnqueuePayload {
  idempotencyKey: string;
  jobId: string;
  assetId: string;
  contentHash: string;
  sourceModule: string;
  sourceObjectId: string;
  locale: TtsLocale;
  voiceCode: string;
  providerModel: string;
  providerVoice: string;
  normalizedText: string;
}

export type TtsJobEnqueuer = (payload: TtsEnqueuePayload) => Promise<void>;

export interface AutoMatchTtsItemInput {
  sourceModule: string;
  sourceObjectId: string;
  triggeredByAccountId: string;
  text: string;
  locale: TtsLocale;
  voiceCode?: string | null;
}

export interface MatchedTtsAsset {
  sourceObjectId: string;
  assetId: string;
  jobId: string;
  contentHash: string;
  locale: TtsLocale;
  voiceCode: string;
  audioKey: string | null;
  audioDurationMs: number | null;
}

export interface RequestManualSynthesisInput {
  sourceModule: string;
  sourceObjectId: string;
  triggeredByAccountId: string;
  text: string;
  locale: TtsLocale;
  voiceCode?: string | null;
  currentBoundAssetId?: string | null;
  isWhitelisted?: boolean;
  now?: Date;
}

export type ManualSynthesisResult =
  | {
      mode: 'CACHE_HIT';
      assetId: string;
      jobId: string;
      contentHash: string;
      voiceCode: string;
      audioDurationMs: number | null;
    }
  | {
      mode: 'SYNTHESIZING';
      assetId: string;
      jobId: string;
      contentHash: string;
      voiceCode: string;
      providerModel: string;
      providerVoice: string;
      expiresAt: Date;
    };

export interface CompleteSynthesisJobInput {
  jobId: string;
  audioKey: string;
  audioDurationMs: number | null;
  estimatedCostFen?: number;
  completedAt?: Date;
  durationMs?: number | null;
}

export interface FailSynthesisJobInput {
  jobId: string;
  errorCode: string;
  completedAt?: Date;
  durationMs?: number | null;
}

export interface ReclaimExpiredJobResult {
  reclaimed: boolean;
  job: TtsGenerationJobRow | null;
}

export interface SharedTtsServiceDeps {
  db: DatabaseService;
  ttsAudioAssetMapper: TtsAudioAssetMapper;
  ttsGenerationJobMapper: TtsGenerationJobMapper;
  dailyAiQuotaMapper: DailyAiQuotaMapper;
  quotaAndBreakerService: QuotaAndBreakerService;
  mediaService: MediaService;
  enqueuer: TtsJobEnqueuer;
  clock?: () => Date;
}

export class SharedTtsService {
  private readonly db: DatabaseService;
  private readonly ttsAudioAssetMapper: TtsAudioAssetMapper;
  private readonly ttsGenerationJobMapper: TtsGenerationJobMapper;
  private readonly dailyAiQuotaMapper: DailyAiQuotaMapper;
  private readonly quotaAndBreakerService: QuotaAndBreakerService;
  private readonly mediaService: MediaService;
  private readonly enqueuer: TtsJobEnqueuer;
  private readonly clock: () => Date;
  private readonly completionHooks = new Map<string, TtsJobCompletionHook>();

  constructor(deps: SharedTtsServiceDeps) {
    this.db = deps.db;
    this.ttsAudioAssetMapper = deps.ttsAudioAssetMapper;
    this.ttsGenerationJobMapper = deps.ttsGenerationJobMapper;
    this.dailyAiQuotaMapper = deps.dailyAiQuotaMapper;
    this.quotaAndBreakerService = deps.quotaAndBreakerService;
    this.mediaService = deps.mediaService;
    this.enqueuer = deps.enqueuer;
    this.clock = deps.clock ?? (() => new Date());
  }

  registerCompletionHook(sourceModule: string, hook: TtsJobCompletionHook): void {
    this.completionHooks.set(sourceModule, hook);
  }

  async tryAutoMatchReadyAsset(
    input: AutoMatchTtsItemInput,
    now?: Date,
    client?: DbClient,
  ): Promise<MatchedTtsAsset | null> {
    const matches = await this.tryAutoMatchReadyAssetsBatch([input], now, client);
    return matches.get(input.sourceObjectId) ?? null;
  }

  /**
   * Read-only batch cache matching: 1 SELECT for READY assets + 1 multi-row INSERT for CACHE_HIT jobs.
   * Never enqueues external synthesis, never consumes quota, and is never blocked by circuit breaker.
   */
  async tryAutoMatchReadyAssetsBatch(
    items: AutoMatchTtsItemInput[],
    now?: Date,
    client?: DbClient,
  ): Promise<Map<string, MatchedTtsAsset>> {
    const result = new Map<string, MatchedTtsAsset>();
    if (items.length === 0) {
      return result;
    }

    const prepared: Array<{
      item: AutoMatchTtsItemInput;
      voiceCode: string;
      contentHash: string;
      charCount: number;
    }> = [];
    const hashSet = new Set<string>();

    for (const item of items) {
      const normalizedText = normalizeTtsText(item.text);
      if (normalizedText.length === 0 || normalizedText.length > TTS_MAX_TEXT_LENGTH) {
        continue;
      }
      const voice = resolveVoice(item.locale, item.voiceCode);
      const contentHash = computeTtsContentHash(normalizedText, item.locale, voice.voiceCode);
      hashSet.add(contentHash);
      prepared.push({
        item,
        voiceCode: voice.voiceCode,
        contentHash,
        charCount: normalizedText.length,
      });
    }

    if (prepared.length === 0) {
      return result;
    }

    const readyAssets = await this.ttsAudioAssetMapper.findReadyByContentHashes(
      Array.from(hashSet),
      client,
    );
    if (readyAssets.length === 0) {
      return result;
    }

    const assetByHash = new Map<string, TtsAudioAssetRow>();
    for (const asset of readyAssets) {
      assetByHash.set(asset.content_hash, asset);
    }

    const currentNow = now ?? this.clock();
    const statDate = getBeijingDate(currentNow);
    const jobInputs: CreateCacheHitJobInput[] = [];
    const matchedMeta: Array<{
      sourceObjectId: string;
      asset: TtsAudioAssetRow;
      jobId: string;
    }> = [];

    for (const entry of prepared) {
      const asset = assetByHash.get(entry.contentHash);
      if (!asset) {
        continue;
      }
      const jobId = generateShortUuid();
      jobInputs.push({
        id: jobId,
        assetId: asset.id,
        contentHash: asset.content_hash,
        sourceModule: entry.item.sourceModule,
        sourceObjectId: entry.item.sourceObjectId,
        triggeredByAccountId: entry.item.triggeredByAccountId,
        triggerMode: 'AUTO_MATCH',
        locale: entry.item.locale,
        voiceCode: entry.voiceCode,
        charCount: entry.charCount,
        statDate,
        startedAt: currentNow,
      });
      matchedMeta.push({
        sourceObjectId: entry.item.sourceObjectId,
        asset,
        jobId,
      });
    }

    if (jobInputs.length === 0) {
      return result;
    }

    await this.ttsGenerationJobMapper.createCacheHitJobsBatch(jobInputs, client);

    for (const matched of matchedMeta) {
      result.set(matched.sourceObjectId, {
        sourceObjectId: matched.sourceObjectId,
        assetId: matched.asset.id,
        jobId: matched.jobId,
        contentHash: matched.asset.content_hash,
        locale: matched.asset.locale,
        voiceCode: matched.asset.voice_code,
        audioKey: matched.asset.audio_key,
        audioDurationMs: matched.asset.audio_duration_ms,
      });
    }

    return result;
  }

  async requestManualSynthesis(
    input: RequestManualSynthesisInput,
  ): Promise<ManualSynthesisResult> {
    const normalizedText = normalizeTtsText(input.text);
    if (normalizedText.length === 0) {
      throw new ApiError('TTS reference text cannot be empty', 400, 'TTS_TEXT_EMPTY');
    }
    if (normalizedText.length > TTS_MAX_TEXT_LENGTH) {
      throw new ApiError(
        `TTS reference text exceeds ${TTS_MAX_TEXT_LENGTH} characters`,
        400,
        'TTS_TEXT_TOO_LONG',
      );
    }

    const voice = resolveVoice(input.locale, input.voiceCode);
    const contentHash = computeTtsContentHash(
      normalizedText,
      input.locale,
      voice.voiceCode,
    );
    const charCount = normalizedText.length;
    const currentNow = input.now ?? this.clock();
    const statDate = getBeijingDate(currentNow);

    if (input.currentBoundAssetId) {
      const boundAsset = await this.ttsAudioAssetMapper.findById(input.currentBoundAssetId);
      if (
        boundAsset &&
        boundAsset.status === 'READY' &&
        boundAsset.content_hash === contentHash
      ) {
        throw new ApiError(
          'TTS audio is already current for this text and voice',
          409,
          'TTS_AUDIO_ALREADY_CURRENT',
        );
      }
    }

    // Branch A: READY cache hit bypasses daily quota and circuit breaker completely.
    const existingAsset = await this.ttsAudioAssetMapper.findByContentHash(contentHash);
    if (existingAsset && existingAsset.status === 'READY') {
      const jobId = await this.recordManualCacheHit(
        existingAsset,
        input,
        charCount,
        statDate,
        currentNow,
      );
      return {
        mode: 'CACHE_HIT',
        assetId: existingAsset.id,
        jobId,
        contentHash: existingAsset.content_hash,
        voiceCode: existingAsset.voice_code,
        audioDurationMs: existingAsset.audio_duration_ms,
      };
    }

    // Branch B: cache miss / FAILED / ARCHIVED / concurrent GENERATING
    const oneHourAgo = new Date(currentNow.getTime() - TTS_OBJECT_RATE_WINDOW_MS);
    const recentManualCount = await this.ttsGenerationJobMapper.countRecentManualByObject(
      input.sourceModule,
      input.sourceObjectId,
      oneHourAgo,
    );
    if (recentManualCount >= TTS_OBJECT_HOURLY_MANUAL_LIMIT) {
      throw new ApiError(
        'Too many manual TTS synthesis requests for this item in the past hour',
        429,
        'TTS_OBJECT_RATE_LIMITED',
      );
    }

    const quotaResolution = await this.quotaAndBreakerService.checkCreatorTtsQuota(
      input.triggeredByAccountId,
      1,
      { isWhitelisted: input.isWhitelisted },
      currentNow,
    );
    if (!quotaResolution.allowed) {
      if (quotaResolution.reason === 'CIRCUIT_OPEN') {
        throw new ApiError(
          'AI service is temporarily paused by global cost circuit breaker',
          503,
          'AI_CIRCUIT_BREAKER_OPEN',
        );
      }
      throw new ApiError(
        'Daily TTS generation quota exceeded',
        429,
        'TTS_DAILY_QUOTA_EXCEEDED',
      );
    }

    const expiresAt = new Date(currentNow.getTime() + TTS_JOB_LEASE_MS);
    const txResult = await this.db.executeTx<
      | {
          mode: 'CACHE_HIT';
          asset: TtsAudioAssetRow;
          jobId: string;
        }
      | {
          mode: 'SYNTHESIZING';
          asset: TtsAudioAssetRow;
          job: TtsGenerationJobRow;
        }
    >(async (tx: DbClient) => {
      let asset = await this.ttsAudioAssetMapper.upsertGeneratingPlaceholder(
        {
          contentHash,
          locale: input.locale,
          voiceCode: voice.voiceCode,
          normalizedText,
          charCount,
        },
        tx,
      );

      if (!asset) {
        const latest = await this.ttsAudioAssetMapper.findByContentHash(contentHash, tx);
        if (!latest) {
          throw new ApiError(
            'Failed to load TTS audio asset after placeholder conflict',
            500,
            'TTS_ASSET_CONFLICT_RESOLUTION_FAILED',
          );
        }
        if (latest.status === 'READY') {
          const hitJobId = generateShortUuid();
          await this.ttsGenerationJobMapper.createCacheHitJobsBatch(
            [
              {
                id: hitJobId,
                assetId: latest.id,
                contentHash: latest.content_hash,
                sourceModule: input.sourceModule,
                sourceObjectId: input.sourceObjectId,
                triggeredByAccountId: input.triggeredByAccountId,
                triggerMode: 'MANUAL_GENERATE',
                locale: input.locale,
                voiceCode: voice.voiceCode,
                charCount,
                statDate,
                startedAt: currentNow,
              },
            ],
            tx,
          );
          return { mode: 'CACHE_HIT', asset: latest, jobId: hitJobId };
        }
        asset = latest;
      }

      await this.dailyAiQuotaMapper.incrementTtsGeneratedCount(
        generateShortUuid(),
        input.triggeredByAccountId,
        statDate,
        1,
        tx,
      );

      const job = await this.ttsGenerationJobMapper.createSynthesizingJob(
        {
          assetId: asset.id,
          contentHash: asset.content_hash,
          sourceModule: input.sourceModule,
          sourceObjectId: input.sourceObjectId,
          triggeredByAccountId: input.triggeredByAccountId,
          locale: input.locale,
          voiceCode: voice.voiceCode,
          charCount,
          statDate,
          startedAt: currentNow,
          expiresAt,
        },
        tx,
      );

      return { mode: 'SYNTHESIZING', asset, job };
    });

    if (txResult.mode === 'CACHE_HIT') {
      return {
        mode: 'CACHE_HIT',
        assetId: txResult.asset.id,
        jobId: txResult.jobId,
        contentHash: txResult.asset.content_hash,
        voiceCode: txResult.asset.voice_code,
        audioDurationMs: txResult.asset.audio_duration_ms,
      };
    }

    try {
      await this.enqueuer({
        idempotencyKey: `tts-job:${txResult.job.id}`,
        jobId: txResult.job.id,
        assetId: txResult.asset.id,
        contentHash: txResult.asset.content_hash,
        sourceModule: input.sourceModule,
        sourceObjectId: input.sourceObjectId,
        locale: input.locale,
        voiceCode: voice.voiceCode,
        providerModel: voice.providerModel,
        providerVoice: voice.providerVoice,
        normalizedText,
      });
    } catch {
      await this.compensateEnqueueFailure(
        txResult.job.id,
        txResult.asset.id,
        input.sourceModule,
        input.sourceObjectId,
      );
      throw new ApiError(
        'Failed to enqueue TTS synthesis job',
        502,
        'TTS_ENQUEUE_FAILED',
      );
    }

    return {
      mode: 'SYNTHESIZING',
      assetId: txResult.asset.id,
      jobId: txResult.job.id,
      contentHash: txResult.asset.content_hash,
      voiceCode: voice.voiceCode,
      providerModel: voice.providerModel,
      providerVoice: voice.providerVoice,
      expiresAt,
    };
  }

  async reclaimExpiredJob(jobId: string): Promise<ReclaimExpiredJobResult> {
    return this.db.executeTx<ReclaimExpiredJobResult>(async (tx: DbClient) => {
      const timedOutJob = await this.ttsGenerationJobMapper.markTimedOutIfExpired(
        jobId,
        'TTS_JOB_TIMEOUT',
        tx,
      );
      if (!timedOutJob) {
        return { reclaimed: false, job: null };
      }

      await this.ttsAudioAssetMapper.markFailedIfGenerating(
        timedOutJob.asset_id,
        'TTS_JOB_TIMEOUT',
        tx,
      );

      const hook = this.completionHooks.get(timedOutJob.source_module);
      if (hook) {
        await hook.onFailed(tx, {
          job: timedOutJob,
          assetId: timedOutJob.asset_id,
          sourceModule: timedOutJob.source_module,
          sourceObjectId: timedOutJob.source_object_id,
          errorCode: 'TTS_JOB_TIMEOUT',
        });
      }

      return { reclaimed: true, job: timedOutJob };
    });
  }

  async completeSynthesisJob(
    input: CompleteSynthesisJobInput,
  ): Promise<{ job: TtsGenerationJobRow; asset: TtsAudioAssetRow; alreadyFinalized?: boolean }> {
    const completedAt = input.completedAt ?? this.clock();
    const estimatedCostFen = input.estimatedCostFen ?? 0;

    return this.db.executeTx<{
      job: TtsGenerationJobRow;
      asset: TtsAudioAssetRow;
      alreadyFinalized?: boolean;
    }>(async (tx: DbClient) => {
      const job = await this.ttsGenerationJobMapper.markSucceeded(
        {
          id: input.jobId,
          completedAt,
          durationMs: input.durationMs ?? null,
          estimatedCostFen,
        },
        tx,
      );
      if (!job) {
        const existing = await this.ttsGenerationJobMapper.findById(input.jobId, tx);
        if (!existing) {
          throw new ApiError(
            `TTS generation job ${input.jobId} not found`,
            404,
            'TTS_JOB_NOT_FOUND',
          );
        }
        const existingAsset = await this.ttsAudioAssetMapper.findById(
          existing.asset_id,
          tx,
        );
        if (!existingAsset) {
          throw new ApiError(
            `TTS audio asset ${existing.asset_id} not found`,
            404,
            'TTS_AUDIO_ASSET_NOT_FOUND',
          );
        }
        return { job: existing, asset: existingAsset, alreadyFinalized: true };
      }

      const asset = await this.ttsAudioAssetMapper.markReady(
        job.asset_id,
        input.audioKey,
        input.audioDurationMs,
        tx,
      );
      if (!asset) {
        throw new ApiError(
          `TTS audio asset ${job.asset_id} not found`,
          404,
          'TTS_AUDIO_ASSET_NOT_FOUND',
        );
      }

      await this.quotaAndBreakerService.recordGlobalAiCost(
        {
          ttsUsedCharsDelta: job.char_count,
          estimatedCostFenDelta: estimatedCostFen,
        },
        completedAt,
        tx,
      );

      const hook = this.completionHooks.get(job.source_module);
      if (hook) {
        await hook.onSucceeded(tx, {
          job,
          asset,
          sourceModule: job.source_module,
          sourceObjectId: job.source_object_id,
          audioKey: input.audioKey,
          audioDurationMs: input.audioDurationMs,
        });
      }

      return { job, asset };
    });
  }

  async failSynthesisJob(
    input: FailSynthesisJobInput,
  ): Promise<{ job: TtsGenerationJobRow; alreadyFinalized?: boolean }> {
    const completedAt = input.completedAt ?? this.clock();

    return this.db.executeTx<{ job: TtsGenerationJobRow; alreadyFinalized?: boolean }>(
      async (tx: DbClient) => {
        const job = await this.ttsGenerationJobMapper.markFailed(
          {
            id: input.jobId,
            errorCode: input.errorCode,
            completedAt,
            durationMs: input.durationMs ?? null,
          },
          tx,
        );
        if (!job) {
          const existing = await this.ttsGenerationJobMapper.findById(input.jobId, tx);
          if (!existing) {
            throw new ApiError(
              `TTS generation job ${input.jobId} not found`,
              404,
              'TTS_JOB_NOT_FOUND',
            );
          }
          return { job: existing, alreadyFinalized: true };
        }

        await this.ttsAudioAssetMapper.markFailedIfGenerating(
          job.asset_id,
          input.errorCode,
          tx,
        );

        const hook = this.completionHooks.get(job.source_module);
        if (hook) {
          await hook.onFailed(tx, {
            job,
            assetId: job.asset_id,
            sourceModule: job.source_module,
            sourceObjectId: job.source_object_id,
            errorCode: input.errorCode,
          });
        }

        return { job };
      },
    );
  }

  async issuePlaybackUrl(
    assetId: string,
    expiresInSec = TTS_PLAYBACK_URL_EXPIRES_IN_SEC,
  ): Promise<string> {
    const asset = await this.ttsAudioAssetMapper.findById(assetId);
    if (!asset) {
      throw new ApiError('TTS audio asset not found', 404, 'TTS_AUDIO_ASSET_NOT_FOUND');
    }
    if (asset.status !== 'READY' || !asset.audio_key) {
      throw new ApiError('TTS audio asset is not ready', 409, 'TTS_AUDIO_NOT_READY');
    }
    return this.mediaService.presignReadUrl(asset.audio_key, expiresInSec);
  }

  private async recordManualCacheHit(
    asset: TtsAudioAssetRow,
    input: RequestManualSynthesisInput,
    charCount: number,
    statDate: string,
    currentNow: Date,
  ): Promise<string> {
    const jobId = generateShortUuid();
    await this.db.executeTx<void>(async (tx: DbClient) => {
      await this.ttsGenerationJobMapper.createCacheHitJobsBatch(
        [
          {
            id: jobId,
            assetId: asset.id,
            contentHash: asset.content_hash,
            sourceModule: input.sourceModule,
            sourceObjectId: input.sourceObjectId,
            triggeredByAccountId: input.triggeredByAccountId,
            triggerMode: 'MANUAL_GENERATE',
            locale: input.locale,
            voiceCode: asset.voice_code,
            charCount,
            statDate,
            startedAt: currentNow,
          },
        ],
        tx,
      );
    });
    return jobId;
  }

  private async compensateEnqueueFailure(
    jobId: string,
    assetId: string,
    sourceModule: string,
    sourceObjectId: string,
  ): Promise<void> {
    await this.db.executeTx<void>(async (tx: DbClient) => {
      const failedJob = await this.ttsGenerationJobMapper.markFailed(
        {
          id: jobId,
          errorCode: 'TTS_ENQUEUE_FAILED',
          completedAt: this.clock(),
        },
        tx,
      );

      await this.ttsAudioAssetMapper.markFailedIfGenerating(
        assetId,
        'TTS_ENQUEUE_FAILED',
        tx,
      );

      const hook = this.completionHooks.get(sourceModule);
      if (hook && failedJob) {
        await hook.onFailed(tx, {
          job: failedJob,
          assetId,
          sourceModule,
          sourceObjectId,
          errorCode: 'TTS_ENQUEUE_FAILED',
        });
      }
    });
  }
}
