/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError } from '@topeetop/shared-core';
import type {
  AudioStorageUploader,
  MediaTaskEnqueuer,
  TtsProviderAdapter,
} from '../adapters/types.js';
import type { DbClient } from '../db/BaseMapper.js';
import type { GlobalAudioAssetMapper } from '../db/GlobalAudioAssetMapper.js';
import type { MediaJobMapper } from '../db/MediaJobMapper.js';
import type {
  ClientAppRow,
  CostProviderCode,
  GetTtsJobResponse,
  GlobalAudioAssetRow,
  MatchBatchItemInput,
  MatchBatchItemResult,
  MatchBatchResponse,
  MediaJobRow,
  SubmitTtsJobCacheHitResponse,
  SubmitTtsJobQueuedResponse,
  SubmitTtsJobRequest,
  SubmitTtsJobResponse,
  TtsProviderCode,
  TtsUsageMetrics,
  WebhookCompletedPayload,
  WebhookFailedPayload,
} from '../types/index.js';
import { getBeijingDate } from '../utils/date.utils.js';
import {
  stripMp3Metadata,
  validateAndAnalyzeMp3,
} from '../utils/mp3Frames.utils.js';
import {
  buildSharedAudioStorageKey,
  computeAudioContentHash,
  normalizeTextByLocale,
} from '../utils/normalization.utils.js';
import type { AppAuthAndBudgetService } from './AppAuthAndBudgetService.js';
import type { VoiceRoutingService } from './VoiceRoutingService.js';
import type { WebhookDispatcherService } from './WebhookDispatcherService.js';

export const MIN_BATCH_MATCH_ITEMS = 1;
export const MAX_BATCH_MATCH_ITEMS = 300;
export const MIN_TTS_TEXT_CHARS = 1;
export const MAX_TTS_TEXT_CHARS = 2000;
export const DEFAULT_TTS_JOB_TIMEOUT_SEC = 180;
export const DEFAULT_DASHSCOPE_RESERVE_FEN_PER_1K_CHARS = 10;
export const DEFAULT_GOOGLE_RESERVE_FEN_PER_1K_CHARS = 12;

export interface TransactionRunner {
  executeTx<T>(callback: (client: DbClient) => Promise<T>): Promise<T>;
}

export interface MediaHubTtsServiceOptions {
  db: TransactionRunner;
  globalAudioAssetMapper: GlobalAudioAssetMapper;
  mediaJobMapper: MediaJobMapper;
  authAndBudgetService: AppAuthAndBudgetService;
  voiceRoutingService: VoiceRoutingService;
  providerAdapters: Map<TtsProviderCode, TtsProviderAdapter>;
  storageUploader: AudioStorageUploader;
  taskEnqueuer: MediaTaskEnqueuer;
  webhookDispatcher: WebhookDispatcherService;
  jobTimeoutSec?: number;
  dashscopeFenPer1kChars?: number;
  googleFenPer1kChars?: number;
  now?: () => Date;
}

export interface ExecuteAsyncTtsJobResult {
  jobId: string;
  status: 'SUCCEEDED' | 'CACHE_HIT' | 'FAILED' | 'ALREADY_FINALIZED';
  assetId?: string;
  audioUrl?: string;
  errorCode?: string;
  callbackDelivered?: boolean;
}

function toNullableNumber(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined) {
    return null;
  }
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function toIsoString(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function toTtsProviderCode(
  provider: CostProviderCode | null,
  fallback: TtsProviderCode,
): TtsProviderCode {
  if (provider === 'DASHSCOPE' || provider === 'GOOGLE') {
    return provider;
  }
  return fallback;
}

function buildCacheHitUsage(input: {
  provider: CostProviderCode;
  audioDurationSec: number | null;
  inputCharCount: number;
}): TtsUsageMetrics {
  return {
    provider: input.provider,
    is_cache_hit: true,
    ...(input.audioDurationSec !== null
      ? { audio_duration_sec: input.audioDurationSec }
      : {}),
    input_char_count: input.inputCharCount,
    input_tokens: 0,
    output_tokens: 0,
  };
}

function buildSynthesisUsage(input: {
  provider: TtsProviderCode;
  audioDurationSec: number | null;
  inputCharCount: number;
  inputTokens?: number | null;
  outputTokens?: number | null;
}): TtsUsageMetrics {
  return {
    provider: input.provider,
    is_cache_hit: false,
    ...(input.audioDurationSec !== null
      ? { audio_duration_sec: input.audioDurationSec }
      : {}),
    input_char_count: input.inputCharCount,
    ...(input.inputTokens !== undefined && input.inputTokens !== null
      ? { input_tokens: input.inputTokens }
      : {}),
    ...(input.outputTokens !== undefined && input.outputTokens !== null
      ? { output_tokens: input.outputTokens }
      : {}),
  };
}

export class MediaHubTtsService {
  private readonly db: TransactionRunner;
  private readonly globalAudioAssetMapper: GlobalAudioAssetMapper;
  private readonly mediaJobMapper: MediaJobMapper;
  private readonly authAndBudgetService: AppAuthAndBudgetService;
  private readonly voiceRoutingService: VoiceRoutingService;
  private readonly providerAdapters: Map<TtsProviderCode, TtsProviderAdapter>;
  private readonly storageUploader: AudioStorageUploader;
  private readonly taskEnqueuer: MediaTaskEnqueuer;
  private readonly webhookDispatcher: WebhookDispatcherService;
  private readonly jobTimeoutSec: number;
  private readonly dashscopeFenPer1kChars: number;
  private readonly googleFenPer1kChars: number;
  private readonly now: () => Date;

  constructor(options: MediaHubTtsServiceOptions) {
    this.db = options.db;
    this.globalAudioAssetMapper = options.globalAudioAssetMapper;
    this.mediaJobMapper = options.mediaJobMapper;
    this.authAndBudgetService = options.authAndBudgetService;
    this.voiceRoutingService = options.voiceRoutingService;
    this.providerAdapters = options.providerAdapters;
    this.storageUploader = options.storageUploader;
    this.taskEnqueuer = options.taskEnqueuer;
    this.webhookDispatcher = options.webhookDispatcher;
    this.jobTimeoutSec = options.jobTimeoutSec ?? DEFAULT_TTS_JOB_TIMEOUT_SEC;
    this.dashscopeFenPer1kChars =
      options.dashscopeFenPer1kChars ?? DEFAULT_DASHSCOPE_RESERVE_FEN_PER_1K_CHARS;
    this.googleFenPer1kChars =
      options.googleFenPer1kChars ?? DEFAULT_GOOGLE_RESERVE_FEN_PER_1K_CHARS;
    this.now = options.now ?? (() => new Date());
  }

  /**
   * Read-only batch content-hash lookup (1..300 items). Zero cost, never enqueues synthesis.
   */
  async matchBatch(
    _app: ClientAppRow,
    items: MatchBatchItemInput[],
  ): Promise<MatchBatchResponse> {
    if (
      !Array.isArray(items) ||
      items.length < MIN_BATCH_MATCH_ITEMS ||
      items.length > MAX_BATCH_MATCH_ITEMS
    ) {
      throw new ApiError(
        `Batch match requires between ${MIN_BATCH_MATCH_ITEMS} and ${MAX_BATCH_MATCH_ITEMS} items`,
        400,
        'INVALID_BATCH_SIZE',
      );
    }

    const computed = items.map((item) => {
      this.validateInputText(item.text);
      const contentHash = computeAudioContentHash(
        item.text,
        item.locale,
        item.voice_code,
      );
      return { item, contentHash };
    });

    const uniqueHashes = Array.from(
      new Set(computed.map((entry) => entry.contentHash)),
    );

    const readyAssets =
      await this.globalAudioAssetMapper.findReadyByContentHashes(uniqueHashes);
    const readyByHash = new Map<string, GlobalAudioAssetRow>();
    for (const asset of readyAssets) {
      if (asset.status === 'READY' && asset.public_url) {
        readyByHash.set(asset.content_hash, asset);
      }
    }

    const results: MatchBatchItemResult[] = computed.map(
      ({ item, contentHash }) => {
        const asset = readyByHash.get(contentHash);
        const base =
          item.item_id !== undefined
            ? { item_id: item.item_id, content_hash: contentHash }
            : { content_hash: contentHash };

        if (!asset || !asset.public_url) {
          return {
            ...base,
            matched: false,
          };
        }

        return {
          ...base,
          matched: true,
          asset_id: asset.id,
          audio_url: asset.public_url,
          audio_duration_sec: toNullableNumber(asset.audio_duration_sec),
        };
      },
    );

    return { items: results };
  }

  /**
   * Submits a TTS job. Returns synchronous CACHE_HIT (HTTP 200 shape) when a READY asset
   * already exists; otherwise reserves budget in a short TX, enqueues async work via TaskRelay,
   * and returns QUEUED (HTTP 202 shape).
   */
  async submitTtsJob(
    app: ClientAppRow,
    input: SubmitTtsJobRequest,
  ): Promise<SubmitTtsJobResponse> {
    const trimmedText = this.validateInputText(input.text);
    const allowExperimental = app.env !== 'PROD';
    const route = await this.voiceRoutingService.resolveRoute(
      input.locale,
      input.voice_code,
      allowExperimental,
    );

    const validatedCallbackUrl = input.callback_url
      ? await this.authAndBudgetService.assertCallbackTargetSafe(
          app,
          input.callback_url,
        )
      : null;

    const normalizedText = normalizeTextByLocale(trimmedText, route.locale);
    if (!normalizedText) {
      throw new ApiError(
        'Normalized TTS text cannot be empty',
        400,
        'EMPTY_TTS_TEXT',
      );
    }

    const contentHash = computeAudioContentHash(
      trimmedText,
      route.locale,
      route.voice_code,
    );
    const charCount = normalizedText.length;
    const nowDate = this.now();
    const statDate = getBeijingDate(nowDate);

    // Branch A fast-path: READY asset already exists in shared library.
    const existingAsset =
      await this.globalAudioAssetMapper.findByContentHash(contentHash);
    if (
      existingAsset &&
      existingAsset.status === 'READY' &&
      existingAsset.public_url
    ) {
      return this.recordSubmissionCacheHit({
        app,
        asset: existingAsset,
        contentHash,
        locale: route.locale,
        voiceCode: route.voice_code,
        fallbackProvider: route.primary_provider,
        businessRef: input.business_ref,
        charCount,
        statDate,
        nowDate,
      });
    }

    // Branch B: Cache miss — guarded upsert + atomic cross-provider budget reservation + QUEUED job.
    const reservedCostFen = this.estimateReservedCostFen(
      route.primary_provider,
      charCount,
    );
    const expiresAt = new Date(nowDate.getTime() + this.jobTimeoutSec * 1000);

    type TxOutcome =
      | {
          kind: 'CACHE_HIT';
          response: SubmitTtsJobCacheHitResponse;
        }
      | {
          kind: 'QUEUED';
          job: MediaJobRow;
          didAcquireGenerating: boolean;
          assetId: string | null;
        };

    const txOutcome = await this.db.executeTx<TxOutcome>(async (txClient) => {
      const upsertedAsset =
        await this.globalAudioAssetMapper.upsertGeneratingPlaceholder(
          {
            contentHash,
            locale: route.locale,
            voiceCode: route.voice_code,
            normalizedText,
            charCount,
          },
          txClient,
        );

      let didAcquireGenerating = upsertedAsset !== null;
      let assetId: string | null = upsertedAsset?.id ?? null;

      if (!upsertedAsset) {
        // Concurrent conflict: re-read current asset; if already READY, pivot to Branch A without reserving budget.
        const currentAsset =
          await this.globalAudioAssetMapper.findByContentHash(
            contentHash,
            txClient,
          );
        if (
          currentAsset &&
          currentAsset.status === 'READY' &&
          currentAsset.public_url
        ) {
          const response = await this.persistCacheHitInTx(
            {
              app,
              asset: currentAsset,
              contentHash,
              locale: route.locale,
              voiceCode: route.voice_code,
              fallbackProvider: route.primary_provider,
              businessRef: input.business_ref,
              charCount,
              statDate,
              nowDate,
            },
            txClient,
          );
          return { kind: 'CACHE_HIT', response };
        }
        assetId = currentAsset?.id ?? null;
        didAcquireGenerating = false;
      }

      await this.authAndBudgetService.reserveBudgetInTx(
        app,
        {
          costDate: statDate,
          provider: route.primary_provider,
          reservedCostFen,
        },
        txClient,
      );

      const queuedJob = await this.mediaJobMapper.createQueuedJob(
        {
          contentHash,
          appCode: app.app_code,
          env: app.env,
          businessRef: input.business_ref ?? null,
          callbackUrl: validatedCallbackUrl,
          triggerMode: 'ASYNC_WORKER',
          locale: route.locale,
          voiceCode: route.voice_code,
          provider: route.primary_provider,
          inputCharCount: charCount,
          reservedCostFen,
          statDate,
          startedAt: nowDate,
          expiresAt,
        },
        txClient,
      );

      return {
        kind: 'QUEUED',
        job: queuedJob,
        didAcquireGenerating,
        assetId,
      };
    });

    if (txOutcome.kind === 'CACHE_HIT') {
      return txOutcome.response;
    }

    // DB lock released: enqueue async synthesis job to TaskRelay.
    try {
      await this.taskEnqueuer.enqueueTtsJob({
        jobId: txOutcome.job.id,
        contentHash,
        locale: route.locale,
        voiceCode: route.voice_code,
        text: trimmedText,
      });
    } catch {
      await this.compensateEnqueueFailure({
        app,
        jobId: txOutcome.job.id,
        statDate,
        provider: route.primary_provider,
        reservedCostFen,
        didAcquireGenerating: txOutcome.didAcquireGenerating,
        assetId: txOutcome.assetId,
      });
      throw new ApiError(
        'Failed to enqueue async TTS job',
        503,
        'TTS_ENQUEUE_FAILED',
      );
    }

    const queuedResponse: SubmitTtsJobQueuedResponse = {
      job_id: txOutcome.job.id,
      ...(input.business_ref !== undefined
        ? { business_ref: input.business_ref }
        : {}),
      status: 'QUEUED',
      content_hash: contentHash,
      expires_at: toIsoString(txOutcome.job.expires_at),
    };

    return queuedResponse;
  }

  /**
   * Queries job status scoped strictly to app_code (IDOR safe) with lazy 180s timeout recovery.
   */
  async getJobStatus(
    app: ClientAppRow,
    jobId: string,
  ): Promise<GetTtsJobResponse> {
    const trimmedJobId = jobId.trim();
    if (!trimmedJobId) {
      throw new ApiError('Job ID is required', 400, 'INVALID_JOB_ID');
    }

    let job = await this.mediaJobMapper.findByIdAndAppCode(
      trimmedJobId,
      app.app_code,
    );
    if (!job) {
      throw new ApiError('TTS job not found', 404, 'TTS_JOB_NOT_FOUND');
    }

    const nowMs = this.now().getTime();
    const expiresAtMs = new Date(job.expires_at).getTime();

    if (
      (job.status === 'QUEUED' || job.status === 'SYNTHESIZING') &&
      Number.isFinite(expiresAtMs) &&
      expiresAtMs < nowMs
    ) {
      job = await this.recoverExpiredJob(job, app.app_code);
    }

    let audioUrl: string | null = null;
    if (job.status === 'SUCCEEDED' || job.status === 'CACHE_HIT') {
      const asset = await this.globalAudioAssetMapper.findByContentHash(
        job.content_hash,
      );
      audioUrl = asset?.public_url ?? null;
    }

    const usage = this.buildJobResponseUsage(job);

    return {
      job_id: job.id,
      business_ref: job.business_ref,
      status: job.status,
      asset_id: job.asset_id,
      content_hash: job.content_hash,
      audio_url: audioUrl,
      error_code: job.error_code,
      usage,
      expires_at: toIsoString(job.expires_at),
      completed_at: job.completed_at ? toIsoString(job.completed_at) : null,
    };
  }

  /**
   * Internal Worker execution handler invoked by TaskRelay.
   * Never holds DB transactions/locks across external TTS synthesis, S3 upload, or webhook HTTP calls.
   * Always returns a terminal result (including FAILED) instead of rethrowing after DB settlement
   * so TaskRelay receives HTTP 200 and stops silent retries.
   */
  async executeAsyncTtsJob(
    jobId: string,
    rawText?: string,
  ): Promise<ExecuteAsyncTtsJobResult> {
    const job = await this.mediaJobMapper.findById(jobId);
    if (!job) {
      throw new ApiError('TTS job not found', 404, 'TTS_JOB_NOT_FOUND');
    }

    // Idempotent terminal guard: never re-synthesize or double-bill finalized jobs.
    if (job.status !== 'QUEUED' && job.status !== 'SYNTHESIZING') {
      return {
        jobId: job.id,
        status: 'ALREADY_FINALIZED',
        ...(job.asset_id ? { assetId: job.asset_id } : {}),
        ...(job.error_code ? { errorCode: job.error_code } : {}),
      };
    }

    const startedAtMs = new Date(job.started_at).getTime();
    const allowExperimental = job.env !== 'PROD';
    let route;
    try {
      route = await this.voiceRoutingService.resolveRoute(
        job.locale,
        job.voice_code,
        allowExperimental,
      );
    } catch (error) {
      const errorCode = ApiError.isApiError(error)
        ? error.errorCode
        : 'VOICE_ROUTE_NOT_FOUND';
      const fallbackProvider = toTtsProviderCode(job.provider, 'DASHSCOPE');
      return this.settleJobFailure({
        job,
        asset: null,
        provider: fallbackProvider,
        errorCode,
        startedAtMs,
      });
    }

    const provider = toTtsProviderCode(job.provider, route.primary_provider);

    // Secondary idempotency check before calling external TTS provider.
    let asset = await this.globalAudioAssetMapper.findByContentHash(
      job.content_hash,
    );
    if (asset && asset.status === 'READY' && asset.public_url) {
      return this.settleSecondaryCacheHit({
        job,
        asset,
        reservedProvider: provider,
        startedAtMs,
      });
    }

    // Transition job to SYNTHESIZING and ensure a GENERATING asset placeholder exists.
    if (job.status === 'QUEUED') {
      const transitioned = await this.mediaJobMapper.markSynthesizing(
        job.id,
        provider,
      );
      if (!transitioned) {
        const latestJob = await this.mediaJobMapper.findById(job.id);
        if (
          latestJob &&
          latestJob.status !== 'QUEUED' &&
          latestJob.status !== 'SYNTHESIZING'
        ) {
          return {
            jobId: latestJob.id,
            status: 'ALREADY_FINALIZED',
            ...(latestJob.asset_id ? { assetId: latestJob.asset_id } : {}),
            ...(latestJob.error_code ? { errorCode: latestJob.error_code } : {}),
          };
        }
      }
    }

    if (!asset || asset.status === 'FAILED' || asset.status === 'ARCHIVED') {
      const fallbackText =
        rawText?.trim() || asset?.normalized_text || '';
      if (fallbackText.length === 0) {
        return this.settleJobFailure({
          job,
          asset,
          provider,
          errorCode: 'MISSING_ASSET_TEXT',
          startedAtMs,
        });
      }

      const normalizedForUpsert = normalizeTextByLocale(
        fallbackText,
        route.locale,
      );
      const upserted =
        await this.globalAudioAssetMapper.upsertGeneratingPlaceholder({
          contentHash: job.content_hash,
          locale: route.locale,
          voiceCode: route.voice_code,
          normalizedText: normalizedForUpsert,
          charCount: normalizedForUpsert.length,
        });

      if (upserted) {
        asset = upserted;
      } else {
        asset = await this.globalAudioAssetMapper.findByContentHash(
          job.content_hash,
        );
        if (asset && asset.status === 'READY' && asset.public_url) {
          return this.settleSecondaryCacheHit({
            job,
            asset,
            reservedProvider: provider,
            startedAtMs,
          });
        }
      }
    }

    if (!asset) {
      return this.settleJobFailure({
        job,
        asset: null,
        provider,
        errorCode: 'AUDIO_ASSET_NOT_FOUND',
        startedAtMs,
      });
    }

    const textToSynthesize = rawText?.trim() || asset.normalized_text;

    let settledOutcome: {
      finalPublicUrl: string;
      completedAt: Date;
      usage: TtsUsageMetrics;
    } | null = null;

    try {
      const adapter = this.providerAdapters.get(provider);
      if (!adapter) {
        throw new ApiError(
          `TTS provider adapter not registered: ${provider}`,
          500,
          'TTS_PROVIDER_NOT_CONFIGURED',
        );
      }

      // External synthesis (zero DB lock held).
      const synthesis = await adapter.synthesize({
        text: textToSynthesize,
        locale: route.locale,
        voiceCode: route.voice_code,
        providerModel: route.provider_model,
        providerVoice: route.provider_voice,
        providerConfig: route.provider_config,
      });

      // Validate MPEG audio frames & extract exact frame-summed duration (anti-pollution guard).
      const analysis = validateAndAnalyzeMp3(synthesis.audioBuffer);
      const pureAudioBuffer = stripMp3Metadata(synthesis.audioBuffer);

      // Upload to immutable versioned key: audio/shared/${contentHash}_v${revision}.mp3
      const storageKey = buildSharedAudioStorageKey(
        job.content_hash,
        asset.revision,
      );
      const uploaded = await this.storageUploader.upload({
        storageKey,
        body: pureAudioBuffer,
        contentType: 'audio/mpeg',
        cacheControl: 'public, max-age=31536000, immutable',
      });

      const completedAt = this.now();
      const durationMs = Math.max(0, completedAt.getTime() - startedAtMs);

      // Success short TX (lock order: media_jobs -> global_audio_assets -> daily_provider_costs):
      // 1) Guard job terminal state first so a stale worker never overwrites a newer asset revision;
      // 2) Mark asset READY with optimistic revision check;
      // 3) Reconcile actual-vs-reserved cost delta.
      const settlement = await this.db.executeTx(async (txClient) => {
        const settledJob = await this.mediaJobMapper.markSucceeded(
          {
            id: job.id,
            assetId: asset.id,
            provider,
            audioDurationSec: analysis.durationSec,
            inputTokens: synthesis.inputTokens ?? null,
            outputTokens: synthesis.outputTokens ?? null,
            estimatedCostFen: synthesis.estimatedCostFen,
            completedAt,
            durationMs,
          },
          txClient,
        );

        if (!settledJob) {
          return null;
        }

        const readyAsset = await this.globalAudioAssetMapper.markReady(
          {
            id: asset.id,
            revision: asset.revision,
            provider,
            storageKey: uploaded.storageKey,
            publicUrl: uploaded.publicUrl,
            audioDurationSec: analysis.durationSec,
          },
          txClient,
        );

        const finalPublicUrl = readyAsset?.public_url ?? uploaded.publicUrl;
        const finalDurationSec =
          toNullableNumber(readyAsset?.audio_duration_sec) ??
          analysis.durationSec;

        await this.authAndBudgetService.settleBudgetDeltaInTx(
          { app_code: settledJob.app_code, env: settledJob.env },
          {
            costDate: settledJob.stat_date,
            provider,
            reservedCostFen: settledJob.reserved_cost_fen,
            actualCostFen: synthesis.estimatedCostFen,
            inputCharCount: synthesis.charCount,
            inputTokens: synthesis.inputTokens,
            outputTokens: synthesis.outputTokens,
          },
          txClient,
        );

        return {
          finalPublicUrl,
          finalDurationSec,
        };
      });

      if (!settlement) {
        return {
          jobId: job.id,
          status: 'ALREADY_FINALIZED',
          assetId: asset.id,
        };
      }

      settledOutcome = {
        finalPublicUrl: settlement.finalPublicUrl,
        completedAt,
        usage: buildSynthesisUsage({
          provider,
          audioDurationSec: settlement.finalDurationSec,
          inputCharCount: synthesis.charCount,
          inputTokens: synthesis.inputTokens,
          outputTokens: synthesis.outputTokens,
        }),
      };
    } catch (error) {
      const errorCode = ApiError.isApiError(error)
        ? error.errorCode
        : 'PROVIDER_SYNTHESIS_FAILED';

      return this.settleJobFailure({
        job,
        asset,
        provider,
        errorCode,
        startedAtMs,
      });
    }

    // Post-terminal webhook delivery isolated outside synthesis try/catch so delivery errors
    // never overwrite the settled SUCCEEDED state or trigger TaskRelay 500 retries.
    let callbackDelivered: boolean | undefined;
    if (job.callback_url) {
      const webhookPayload: WebhookCompletedPayload = {
        job_id: job.id,
        business_ref: job.business_ref,
        status: 'SUCCEEDED',
        asset_id: asset.id,
        content_hash: job.content_hash,
        audio_url: settledOutcome.finalPublicUrl,
        usage: settledOutcome.usage,
        completed_at: settledOutcome.completedAt.toISOString(),
      };
      callbackDelivered = await this.deliverAndRecordWebhook(
        job,
        'tts.job.completed',
        webhookPayload,
      );
    }

    return {
      jobId: job.id,
      status: 'SUCCEEDED',
      assetId: asset.id,
      audioUrl: settledOutcome.finalPublicUrl,
      ...(callbackDelivered !== undefined ? { callbackDelivered } : {}),
    };
  }

  private validateInputText(text: string): string {
    const trimmed = typeof text === 'string' ? text.trim() : '';
    if (trimmed.length < MIN_TTS_TEXT_CHARS) {
      throw new ApiError('TTS text cannot be empty', 400, 'EMPTY_TTS_TEXT');
    }
    if (trimmed.length > MAX_TTS_TEXT_CHARS) {
      throw new ApiError(
        `TTS text exceeds maximum length of ${MAX_TTS_TEXT_CHARS} characters`,
        400,
        'TTS_TEXT_TOO_LONG',
      );
    }
    return trimmed;
  }

  private estimateReservedCostFen(
    provider: TtsProviderCode,
    charCount: number,
  ): number {
    const rate =
      provider === 'GOOGLE'
        ? this.googleFenPer1kChars
        : this.dashscopeFenPer1kChars;
    return Math.max(1, Math.ceil((charCount * rate) / 1000));
  }

  private async recordSubmissionCacheHit(input: {
    app: ClientAppRow;
    asset: GlobalAudioAssetRow;
    contentHash: string;
    locale: string;
    voiceCode: string;
    fallbackProvider: TtsProviderCode;
    businessRef?: string;
    charCount: number;
    statDate: string;
    nowDate: Date;
  }): Promise<SubmitTtsJobCacheHitResponse> {
    return this.db.executeTx((txClient) =>
      this.persistCacheHitInTx(input, txClient),
    );
  }

  private async persistCacheHitInTx(
    input: {
      app: ClientAppRow;
      asset: GlobalAudioAssetRow;
      contentHash: string;
      locale: string;
      voiceCode: string;
      fallbackProvider: TtsProviderCode;
      businessRef?: string;
      charCount: number;
      statDate: string;
      nowDate: Date;
    },
    txClient: DbClient,
  ): Promise<SubmitTtsJobCacheHitResponse> {
    const provider: CostProviderCode =
      input.asset.provider ?? input.fallbackProvider;
    const durationSec = toNullableNumber(input.asset.audio_duration_sec);

    const job = await this.mediaJobMapper.createCacheHitJob(
      {
        assetId: input.asset.id,
        contentHash: input.contentHash,
        appCode: input.app.app_code,
        env: input.app.env,
        businessRef: input.businessRef ?? null,
        triggerMode: 'SYNC_SUBMIT',
        locale: input.locale,
        voiceCode: input.voiceCode,
        provider,
        inputCharCount: input.charCount,
        audioDurationSec: durationSec,
        statDate: input.statDate,
        startedAt: input.nowDate,
      },
      txClient,
    );

    await this.authAndBudgetService.recordCacheHitInTx(
      input.app,
      {
        costDate: input.statDate,
        inputCharCount: input.charCount,
        provider: 'CACHE',
      },
      txClient,
    );

    return {
      job_id: job.id,
      ...(input.businessRef !== undefined
        ? { business_ref: input.businessRef }
        : {}),
      status: 'CACHE_HIT',
      asset_id: input.asset.id,
      content_hash: input.contentHash,
      audio_url: input.asset.public_url ?? '',
      usage: buildCacheHitUsage({
        provider,
        audioDurationSec: durationSec,
        inputCharCount: input.charCount,
      }),
    };
  }

  private async compensateEnqueueFailure(input: {
    app: ClientAppRow;
    jobId: string;
    statDate: string;
    provider: TtsProviderCode;
    reservedCostFen: number;
    didAcquireGenerating: boolean;
    assetId: string | null;
  }): Promise<void> {
    await this.db.executeTx(async (txClient) => {
      const failedJob = await this.mediaJobMapper.markFailed(
        {
          id: input.jobId,
          errorCode: 'TTS_ENQUEUE_FAILED',
          completedAt: this.now(),
          durationMs: 0,
        },
        txClient,
      );

      if (!failedJob) {
        return;
      }

      if (input.didAcquireGenerating && input.assetId) {
        await this.globalAudioAssetMapper.markFailedIfGenerating(
          input.assetId,
          'TTS_ENQUEUE_FAILED',
          txClient,
        );
      }

      await this.authAndBudgetService.refundReservedBudgetInTx(
        input.app,
        {
          costDate: input.statDate,
          provider: input.provider,
          reservedCostFen: input.reservedCostFen,
        },
        txClient,
      );
    });
  }

  private async recoverExpiredJob(
    job: MediaJobRow,
    appCode: string,
  ): Promise<MediaJobRow> {
    return this.db.executeTx(async (txClient) => {
      const timedOutJob = await this.mediaJobMapper.markTimedOutIfExpired(
        job.id,
        'TTS_JOB_TIMEOUT',
        txClient,
      );

      if (!timedOutJob) {
        const refreshed = await this.mediaJobMapper.findByIdAndAppCode(
          job.id,
          appCode,
          txClient,
        );
        return refreshed ?? job;
      }

      const asset = await this.globalAudioAssetMapper.findByContentHash(
        timedOutJob.content_hash,
        txClient,
      );
      if (asset && asset.status === 'GENERATING') {
        await this.globalAudioAssetMapper.markFailedIfGenerating(
          asset.id,
          'TTS_JOB_TIMEOUT',
          txClient,
        );
      }

      if (
        timedOutJob.reserved_cost_fen > 0 &&
        (timedOutJob.provider === 'DASHSCOPE' ||
          timedOutJob.provider === 'GOOGLE')
      ) {
        await this.authAndBudgetService.refundReservedBudgetInTx(
          { app_code: timedOutJob.app_code, env: timedOutJob.env },
          {
            costDate: timedOutJob.stat_date,
            provider: timedOutJob.provider,
            reservedCostFen: timedOutJob.reserved_cost_fen,
          },
          txClient,
        );
      }

      return timedOutJob;
    });
  }

  private async settleSecondaryCacheHit(input: {
    job: MediaJobRow;
    asset: GlobalAudioAssetRow;
    reservedProvider: TtsProviderCode;
    startedAtMs: number;
  }): Promise<ExecuteAsyncTtsJobResult> {
    const completedAt = this.now();
    const durationMs = Math.max(0, completedAt.getTime() - input.startedAtMs);
    const assetProvider: CostProviderCode =
      input.asset.provider ?? input.reservedProvider;
    const durationSec = toNullableNumber(input.asset.audio_duration_sec);

    const updatedJob = await this.db.executeTx(async (txClient) => {
      const hitJob = await this.mediaJobMapper.markCacheHitFromQueue(
        {
          id: input.job.id,
          assetId: input.asset.id,
          provider: assetProvider,
          audioDurationSec: durationSec,
          completedAt,
          durationMs,
        },
        txClient,
      );

      if (!hitJob) {
        return null;
      }

      if (hitJob.reserved_cost_fen > 0) {
        await this.authAndBudgetService.refundReservedBudgetInTx(
          { app_code: hitJob.app_code, env: hitJob.env },
          {
            costDate: hitJob.stat_date,
            provider: input.reservedProvider,
            reservedCostFen: hitJob.reserved_cost_fen,
          },
          txClient,
        );
      }

      await this.authAndBudgetService.recordCacheHitInTx(
        { app_code: hitJob.app_code, env: hitJob.env },
        {
          costDate: hitJob.stat_date,
          inputCharCount: hitJob.input_char_count,
          provider: 'CACHE',
        },
        txClient,
      );

      return hitJob;
    });

    if (!updatedJob) {
      return {
        jobId: input.job.id,
        status: 'ALREADY_FINALIZED',
        assetId: input.asset.id,
      };
    }

    const publicUrl = input.asset.public_url ?? '';
    let callbackDelivered: boolean | undefined;

    if (input.job.callback_url) {
      const webhookPayload: WebhookCompletedPayload = {
        job_id: input.job.id,
        business_ref: input.job.business_ref,
        status: 'CACHE_HIT',
        asset_id: input.asset.id,
        content_hash: input.job.content_hash,
        audio_url: publicUrl,
        usage: buildCacheHitUsage({
          provider: assetProvider,
          audioDurationSec: durationSec,
          inputCharCount: input.job.input_char_count,
        }),
        completed_at: completedAt.toISOString(),
      };
      callbackDelivered = await this.deliverAndRecordWebhook(
        input.job,
        'tts.job.completed',
        webhookPayload,
      );
    }

    return {
      jobId: input.job.id,
      status: 'CACHE_HIT',
      assetId: input.asset.id,
      audioUrl: publicUrl,
      ...(callbackDelivered !== undefined ? { callbackDelivered } : {}),
    };
  }

  private async settleJobFailure(input: {
    job: MediaJobRow;
    asset: GlobalAudioAssetRow | null;
    provider: TtsProviderCode;
    errorCode: string;
    startedAtMs: number;
  }): Promise<ExecuteAsyncTtsJobResult> {
    const completedAt = this.now();
    const durationMs = Math.max(0, completedAt.getTime() - input.startedAtMs);

    const failedJob = await this.db.executeTx(async (txClient) => {
      const updated = await this.mediaJobMapper.markFailed(
        {
          id: input.job.id,
          errorCode: input.errorCode,
          completedAt,
          durationMs,
        },
        txClient,
      );

      if (!updated) {
        return null;
      }

      if (input.asset) {
        await this.globalAudioAssetMapper.markFailedIfGenerating(
          input.asset.id,
          input.errorCode,
          txClient,
        );
      }

      if (updated.reserved_cost_fen > 0) {
        await this.authAndBudgetService.refundReservedBudgetInTx(
          { app_code: updated.app_code, env: updated.env },
          {
            costDate: updated.stat_date,
            provider: input.provider,
            reservedCostFen: updated.reserved_cost_fen,
          },
          txClient,
        );
      }

      return updated;
    });

    if (!failedJob) {
      return {
        jobId: input.job.id,
        status: 'ALREADY_FINALIZED',
      };
    }

    let callbackDelivered: boolean | undefined;
    if (input.job.callback_url) {
      const webhookPayload: WebhookFailedPayload = {
        job_id: input.job.id,
        business_ref: input.job.business_ref,
        status: 'FAILED',
        content_hash: input.job.content_hash,
        error_code: input.errorCode,
        completed_at: completedAt.toISOString(),
      };
      callbackDelivered = await this.deliverAndRecordWebhook(
        input.job,
        'tts.job.failed',
        webhookPayload,
      );
    }

    return {
      jobId: input.job.id,
      status: 'FAILED',
      errorCode: input.errorCode,
      ...(callbackDelivered !== undefined ? { callbackDelivered } : {}),
    };
  }

  private async deliverAndRecordWebhook(
    job: MediaJobRow,
    event: 'tts.job.completed' | 'tts.job.failed',
    payload: WebhookCompletedPayload | WebhookFailedPayload,
  ): Promise<boolean> {
    if (!job.callback_url) {
      return false;
    }

    const recordDeliverySafely = async (
      callbackStatus: 'DELIVERED' | 'FAILED',
      callbackAttempts: number,
    ): Promise<void> => {
      try {
        await this.mediaJobMapper.updateCallbackDelivery({
          id: job.id,
          callbackStatus,
          callbackAttempts,
        });
      } catch {
        // Never allow post-terminal callback bookkeeping errors to propagate and trigger TaskRelay retries.
      }
    };

    try {
      const app = await this.authAndBudgetService.getAppByCode(job.app_code);
      if (!app) {
        await recordDeliverySafely('FAILED', 0);
        return false;
      }

      // Re-validate callback URL against current whitelist AND DNS resolution right before dispatch
      // to guard against post-enqueue whitelist revocation and DNS rebinding attacks.
      const safeCallbackUrl =
        await this.authAndBudgetService.assertCallbackTargetSafe(
          app,
          job.callback_url,
        );

      const result = await this.webhookDispatcher.dispatch({
        callbackUrl: safeCallbackUrl,
        secretRef: app.callback_secret_current_ref,
        event,
        jobId: job.id,
        payload,
      });

      await recordDeliverySafely(
        result.delivered ? 'DELIVERED' : 'FAILED',
        result.attempts,
      );

      return result.delivered;
    } catch {
      await recordDeliverySafely('FAILED', 0);
      return false;
    }
  }

  private buildJobResponseUsage(job: MediaJobRow): TtsUsageMetrics | null {
    if (job.status === 'CACHE_HIT') {
      return buildCacheHitUsage({
        provider: job.provider ?? 'CACHE',
        audioDurationSec: toNullableNumber(job.audio_duration_sec),
        inputCharCount: job.input_char_count,
      });
    }

    if (job.status === 'SUCCEEDED') {
      const provider = toTtsProviderCode(job.provider, 'DASHSCOPE');
      return buildSynthesisUsage({
        provider,
        audioDurationSec: toNullableNumber(job.audio_duration_sec),
        inputCharCount: job.input_char_count,
        inputTokens: job.input_tokens,
        outputTokens: job.output_tokens,
      });
    }

    return null;
  }
}
