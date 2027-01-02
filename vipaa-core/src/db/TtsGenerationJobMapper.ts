/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { generateShortUuid, type DatabaseService } from '@topeetop/shared-core';
import type { TtsGenerationJobRow, TtsLocale, TtsTriggerMode } from '../types/index.js';
import { BaseMapper, type DbClient } from './BaseMapper.js';

export interface CreateCacheHitJobInput {
  id?: string;
  assetId: string;
  contentHash: string;
  sourceModule: string;
  sourceObjectId: string;
  triggeredByAccountId: string;
  triggerMode: TtsTriggerMode;
  locale: TtsLocale;
  voiceCode: string;
  charCount: number;
  statDate: string;
  startedAt?: Date;
}

export interface CreateSynthesizingJobInput {
  id?: string;
  assetId: string;
  contentHash: string;
  sourceModule: string;
  sourceObjectId: string;
  triggeredByAccountId: string;
  locale: TtsLocale;
  voiceCode: string;
  charCount: number;
  statDate: string;
  startedAt?: Date;
  expiresAt: Date;
}

export interface MarkJobSucceededInput {
  id: string;
  completedAt?: Date;
  durationMs?: number | null;
  estimatedCostFen?: number;
}

export interface MarkJobFailedInput {
  id: string;
  errorCode: string;
  completedAt?: Date;
  durationMs?: number | null;
}

const TTS_GENERATION_JOB_COLUMNS = `
  id, asset_id, content_hash, source_module, source_object_id,
  triggered_by_account_id, trigger_mode, outcome_type, status,
  locale, voice_code, char_count, quota_consumed, estimated_cost_fen,
  error_code, stat_date, started_at, expires_at, completed_at, duration_ms,
  created_at
`;

export class TtsGenerationJobMapper extends BaseMapper {
  constructor(db?: DatabaseService) {
    super(db);
  }

  async findById(id: string, client?: DbClient): Promise<TtsGenerationJobRow | null> {
    return this.queryOne<TtsGenerationJobRow>(
      `SELECT ${TTS_GENERATION_JOB_COLUMNS}
       FROM vipaa.tts_generation_jobs
       WHERE id = $1`,
      [id],
      client,
    );
  }

  async createCacheHitJobsBatch(
    inputs: CreateCacheHitJobInput[],
    client?: DbClient,
  ): Promise<TtsGenerationJobRow[]> {
    if (inputs.length === 0) {
      return [];
    }

    const params: unknown[] = [];
    const valueTuples: string[] = [];

    for (const input of inputs) {
      const base = params.length;
      const startedAt = input.startedAt ?? new Date();
      params.push(
        input.id ?? generateShortUuid(),
        input.assetId,
        input.contentHash,
        input.sourceModule,
        input.sourceObjectId,
        input.triggeredByAccountId,
        input.triggerMode,
        input.locale,
        input.voiceCode,
        input.charCount,
        input.statDate,
        startedAt,
      );
      valueTuples.push(
        `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7}, 'CACHE_HIT', 'CACHE_HIT', $${base + 8}, $${base + 9}, $${base + 10}, FALSE, 0, NULL, $${base + 11}::date, $${base + 12}::timestamptz, $${base + 12}::timestamptz, $${base + 12}::timestamptz, 0, NOW())`,
      );
    }

    return this.queryRows<TtsGenerationJobRow>(
      `INSERT INTO vipaa.tts_generation_jobs (
         id, asset_id, content_hash, source_module, source_object_id,
         triggered_by_account_id, trigger_mode, outcome_type, status,
         locale, voice_code, char_count, quota_consumed, estimated_cost_fen,
         error_code, stat_date, started_at, expires_at, completed_at, duration_ms,
         created_at
       )
       VALUES ${valueTuples.join(', ')}
       RETURNING ${TTS_GENERATION_JOB_COLUMNS}`,
      params,
      client,
    );
  }

  async createSynthesizingJob(
    input: CreateSynthesizingJobInput,
    client?: DbClient,
  ): Promise<TtsGenerationJobRow> {
    const id = input.id ?? generateShortUuid();
    const startedAt = input.startedAt ?? new Date();
    const row = await this.queryOne<TtsGenerationJobRow>(
      `INSERT INTO vipaa.tts_generation_jobs (
         id, asset_id, content_hash, source_module, source_object_id,
         triggered_by_account_id, trigger_mode, outcome_type, status,
         locale, voice_code, char_count, quota_consumed, estimated_cost_fen,
         error_code, stat_date, started_at, expires_at, created_at
       )
       VALUES (
         $1, $2, $3, $4, $5,
         $6, 'MANUAL_GENERATE', 'SYNTHESIZING', 'SYNTHESIZING',
         $7, $8, $9, TRUE, 0,
         NULL, $10::date, $11::timestamptz, $12::timestamptz, NOW()
       )
       RETURNING ${TTS_GENERATION_JOB_COLUMNS}`,
      [
        id,
        input.assetId,
        input.contentHash,
        input.sourceModule,
        input.sourceObjectId,
        input.triggeredByAccountId,
        input.locale,
        input.voiceCode,
        input.charCount,
        input.statDate,
        startedAt,
        input.expiresAt,
      ],
      client,
    );
    if (!row) {
      throw new Error('TTS_GENERATION_JOB_CREATE_FAILED');
    }
    return row;
  }

  async markSucceeded(
    input: MarkJobSucceededInput,
    client?: DbClient,
  ): Promise<TtsGenerationJobRow | null> {
    return this.queryOne<TtsGenerationJobRow>(
      `UPDATE vipaa.tts_generation_jobs
       SET status = 'SUCCEEDED',
           estimated_cost_fen = COALESCE($2, estimated_cost_fen),
           error_code = NULL,
           completed_at = COALESCE($3::timestamptz, NOW()),
           duration_ms = $4
       WHERE id = $1
         AND status = 'SYNTHESIZING'
       RETURNING ${TTS_GENERATION_JOB_COLUMNS}`,
      [
        input.id,
        input.estimatedCostFen ?? null,
        input.completedAt ?? null,
        input.durationMs ?? null,
      ],
      client,
    );
  }

  async markFailed(
    input: MarkJobFailedInput,
    client?: DbClient,
  ): Promise<TtsGenerationJobRow | null> {
    return this.queryOne<TtsGenerationJobRow>(
      `UPDATE vipaa.tts_generation_jobs
       SET status = 'FAILED',
           error_code = $2,
           completed_at = COALESCE($3::timestamptz, NOW()),
           duration_ms = $4
       WHERE id = $1
         AND status = 'SYNTHESIZING'
       RETURNING ${TTS_GENERATION_JOB_COLUMNS}`,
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
  ): Promise<TtsGenerationJobRow | null> {
    return this.queryOne<TtsGenerationJobRow>(
      `UPDATE vipaa.tts_generation_jobs
       SET status = 'FAILED',
           error_code = $2,
           completed_at = NOW()
       WHERE id = $1
         AND status = 'SYNTHESIZING'
         AND expires_at < NOW()
       RETURNING ${TTS_GENERATION_JOB_COLUMNS}`,
      [id, errorCode],
      client,
    );
  }

  async countRecentManualByObject(
    sourceModule: string,
    sourceObjectId: string,
    since: Date,
    client?: DbClient,
  ): Promise<number> {
    const row = await this.queryOne<{ count: string | number }>(
      `SELECT COUNT(*)::int AS count
       FROM vipaa.tts_generation_jobs
       WHERE source_module = $1
         AND source_object_id = $2
         AND trigger_mode = 'MANUAL_GENERATE'
         AND outcome_type = 'SYNTHESIZING'
         AND created_at >= $3::timestamptz`,
      [sourceModule, sourceObjectId, since],
      client,
    );
    return Number(row?.count ?? 0);
  }
}
