/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError, generateShortUuid, type DatabaseService } from '@topeetop/shared-core';
import type {
  ClientAppEnv,
  CostProviderCode,
  MediaJobCallbackStatus,
  MediaJobRow,
  MediaJobTriggerMode,
  TtsProviderCode,
} from '../types/index.js';
import { BaseMapper, type DbClient } from './BaseMapper.js';

export interface CreateCacheHitJobInput {
  id?: string;
  assetId: string;
  contentHash: string;
  appCode: string;
  env: ClientAppEnv;
  businessRef?: string | null;
  triggerMode?: MediaJobTriggerMode;
  locale: string;
  voiceCode: string;
  provider: CostProviderCode | null;
  inputCharCount: number;
  audioDurationSec?: number | null;
  statDate: string;
  startedAt?: Date;
}

export interface CreateQueuedJobInput {
  id?: string;
  contentHash: string;
  appCode: string;
  env: ClientAppEnv;
  businessRef?: string | null;
  callbackUrl?: string | null;
  triggerMode?: MediaJobTriggerMode;
  locale: string;
  voiceCode: string;
  provider?: TtsProviderCode | null;
  inputCharCount: number;
  reservedCostFen: number;
  statDate: string;
  startedAt?: Date;
  expiresAt: Date;
}

export interface MarkMediaJobSucceededInput {
  id: string;
  assetId: string;
  provider: TtsProviderCode;
  audioDurationSec: number | null;
  inputTokens?: number | null;
  outputTokens?: number | null;
  estimatedCostFen: number;
  completedAt?: Date;
  durationMs?: number | null;
}

export interface MarkMediaJobCacheHitFromQueueInput {
  id: string;
  assetId: string;
  provider: CostProviderCode | null;
  audioDurationSec: number | null;
  completedAt?: Date;
  durationMs?: number | null;
}

export interface MarkMediaJobFailedInput {
  id: string;
  errorCode: string;
  completedAt?: Date;
  durationMs?: number | null;
}

export interface UpdateCallbackDeliveryInput {
  id: string;
  callbackStatus: MediaJobCallbackStatus;
  callbackAttempts: number;
}

const MEDIA_JOB_COLUMNS = `
  id, asset_id, content_hash, app_code, env, business_ref,
  callback_url, callback_status, callback_attempts, trigger_mode, status,
  locale, voice_code, provider, input_char_count, audio_duration_sec,
  input_tokens, output_tokens, reserved_cost_fen, estimated_cost_fen,
  error_code, stat_date, started_at, expires_at, completed_at,
  duration_ms, created_at
`;

export class MediaJobMapper extends BaseMapper {
  constructor(db?: DatabaseService) {
    super(db);
  }

  async findByIdAndAppCode(
    id: string,
    appCode: string,
    client?: DbClient,
  ): Promise<MediaJobRow | null> {
    return this.queryOne<MediaJobRow>(
      `SELECT ${MEDIA_JOB_COLUMNS}
       FROM audio.media_jobs
       WHERE id = $1
         AND app_code = $2`,
      [id, appCode],
      client,
    );
  }

  async findById(id: string, client?: DbClient): Promise<MediaJobRow | null> {
    return this.queryOne<MediaJobRow>(
      `SELECT ${MEDIA_JOB_COLUMNS}
       FROM audio.media_jobs
       WHERE id = $1`,
      [id],
      client,
    );
  }

  async createCacheHitJob(
    input: CreateCacheHitJobInput,
    client?: DbClient,
  ): Promise<MediaJobRow> {
    const id = input.id ?? generateShortUuid();
    const startedAt = input.startedAt ?? new Date();
    const triggerMode = input.triggerMode ?? 'SYNC_SUBMIT';

    const row = await this.queryOne<MediaJobRow>(
      `INSERT INTO audio.media_jobs (
         id, asset_id, content_hash, app_code, env, business_ref,
         callback_url, callback_status, callback_attempts, trigger_mode, status,
         locale, voice_code, provider, input_char_count, audio_duration_sec,
         input_tokens, output_tokens, reserved_cost_fen, estimated_cost_fen,
         error_code, stat_date, started_at, expires_at, completed_at,
         duration_ms, created_at
       )
       VALUES (
         $1, $2, $3, $4, $5, $6,
         NULL, 'SKIPPED', 0, $7, 'CACHE_HIT',
         $8, $9, $10, $11, $12,
         0, 0, 0, 0,
         NULL, $13::date, $14::timestamptz, $14::timestamptz, $14::timestamptz,
         0, NOW()
       )
       RETURNING ${MEDIA_JOB_COLUMNS}`,
      [
        id,
        input.assetId,
        input.contentHash,
        input.appCode,
        input.env,
        input.businessRef ?? null,
        triggerMode,
        input.locale,
        input.voiceCode,
        input.provider,
        input.inputCharCount,
        input.audioDurationSec ?? null,
        input.statDate,
        startedAt,
      ],
      client,
    );

    if (!row) {
      throw new ApiError('Failed to create cache-hit media job', 500, 'MEDIA_JOB_CREATE_FAILED');
    }
    return row;
  }

  async createQueuedJob(
    input: CreateQueuedJobInput,
    client?: DbClient,
  ): Promise<MediaJobRow> {
    const id = input.id ?? generateShortUuid();
    const startedAt = input.startedAt ?? new Date();
    const triggerMode = input.triggerMode ?? 'ASYNC_WORKER';
    const callbackStatus: MediaJobCallbackStatus = input.callbackUrl ? 'PENDING' : 'SKIPPED';

    const row = await this.queryOne<MediaJobRow>(
      `INSERT INTO audio.media_jobs (
         id, asset_id, content_hash, app_code, env, business_ref,
         callback_url, callback_status, callback_attempts, trigger_mode, status,
         locale, voice_code, provider, input_char_count, audio_duration_sec,
         input_tokens, output_tokens, reserved_cost_fen, estimated_cost_fen,
         error_code, stat_date, started_at, expires_at, completed_at,
         duration_ms, created_at
       )
       VALUES (
         $1, NULL, $2, $3, $4, $5,
         $6, $7, 0, $8, 'QUEUED',
         $9, $10, $11, $12, NULL,
         NULL, NULL, $13, 0,
         NULL, $14::date, $15::timestamptz, $16::timestamptz, NULL,
         NULL, NOW()
       )
       RETURNING ${MEDIA_JOB_COLUMNS}`,
      [
        id,
        input.contentHash,
        input.appCode,
        input.env,
        input.businessRef ?? null,
        input.callbackUrl ?? null,
        callbackStatus,
        triggerMode,
        input.locale,
        input.voiceCode,
        input.provider ?? null,
        input.inputCharCount,
        input.reservedCostFen,
        input.statDate,
        startedAt,
        input.expiresAt,
      ],
      client,
    );

    if (!row) {
      throw new ApiError('Failed to create queued media job', 500, 'MEDIA_JOB_CREATE_FAILED');
    }
    return row;
  }

  async markSynthesizing(
    id: string,
    provider: TtsProviderCode,
    client?: DbClient,
  ): Promise<MediaJobRow | null> {
    return this.queryOne<MediaJobRow>(
      `UPDATE audio.media_jobs
       SET status = 'SYNTHESIZING',
           provider = $2
       WHERE id = $1
         AND status = 'QUEUED'
       RETURNING ${MEDIA_JOB_COLUMNS}`,
      [id, provider],
      client,
    );
  }

  async markSucceeded(
    input: MarkMediaJobSucceededInput,
    client?: DbClient,
  ): Promise<MediaJobRow | null> {
    return this.queryOne<MediaJobRow>(
      `UPDATE audio.media_jobs
       SET status = 'SUCCEEDED',
           asset_id = $2,
           provider = $3,
           audio_duration_sec = $4,
           input_tokens = $5,
           output_tokens = $6,
           estimated_cost_fen = $7,
           error_code = NULL,
           completed_at = COALESCE($8::timestamptz, NOW()),
           duration_ms = $9
       WHERE id = $1
         AND status IN ('QUEUED', 'SYNTHESIZING')
       RETURNING ${MEDIA_JOB_COLUMNS}`,
      [
        input.id,
        input.assetId,
        input.provider,
        input.audioDurationSec,
        input.inputTokens ?? null,
        input.outputTokens ?? null,
        input.estimatedCostFen,
        input.completedAt ?? null,
        input.durationMs ?? null,
      ],
      client,
    );
  }

  async markCacheHitFromQueue(
    input: MarkMediaJobCacheHitFromQueueInput,
    client?: DbClient,
  ): Promise<MediaJobRow | null> {
    return this.queryOne<MediaJobRow>(
      `UPDATE audio.media_jobs
       SET status = 'CACHE_HIT',
           asset_id = $2,
           provider = $3,
           audio_duration_sec = $4,
           input_tokens = 0,
           output_tokens = 0,
           estimated_cost_fen = 0,
           error_code = NULL,
           completed_at = COALESCE($5::timestamptz, NOW()),
           duration_ms = $6
       WHERE id = $1
         AND status IN ('QUEUED', 'SYNTHESIZING')
       RETURNING ${MEDIA_JOB_COLUMNS}`,
      [
        input.id,
        input.assetId,
        input.provider,
        input.audioDurationSec,
        input.completedAt ?? null,
        input.durationMs ?? null,
      ],
      client,
    );
  }

  async markFailed(
    input: MarkMediaJobFailedInput,
    client?: DbClient,
  ): Promise<MediaJobRow | null> {
    return this.queryOne<MediaJobRow>(
      `UPDATE audio.media_jobs
       SET status = 'FAILED',
           error_code = $2,
           estimated_cost_fen = 0,
           completed_at = COALESCE($3::timestamptz, NOW()),
           duration_ms = $4
       WHERE id = $1
         AND status IN ('QUEUED', 'SYNTHESIZING')
       RETURNING ${MEDIA_JOB_COLUMNS}`,
      [
        input.id,
        input.errorCode,
        input.completedAt ?? null,
        input.durationMs ?? null,
      ],
      client,
    );
  }

  async markTimedOutIfExpired(
    id: string,
    errorCode = 'TTS_JOB_TIMEOUT',
    client?: DbClient,
  ): Promise<MediaJobRow | null> {
    return this.queryOne<MediaJobRow>(
      `UPDATE audio.media_jobs
       SET status = 'FAILED',
           error_code = $2,
           estimated_cost_fen = 0,
           completed_at = NOW()
       WHERE id = $1
         AND status IN ('QUEUED', 'SYNTHESIZING')
         AND expires_at < NOW()
       RETURNING ${MEDIA_JOB_COLUMNS}`,
      [id, errorCode],
      client,
    );
  }

  async updateCallbackDelivery(
    input: UpdateCallbackDeliveryInput,
    client?: DbClient,
  ): Promise<MediaJobRow | null> {
    return this.queryOne<MediaJobRow>(
      `UPDATE audio.media_jobs
       SET callback_status = $2,
           callback_attempts = $3
       WHERE id = $1
       RETURNING ${MEDIA_JOB_COLUMNS}`,
      [input.id, input.callbackStatus, input.callbackAttempts],
      client,
    );
  }
}
