/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { generateShortUuid, type DatabaseService } from '@topeetop/shared-core';
import type { CapabilityKey, StepRole, TaskStepRow, TtsStatus } from '../types/index.js';
import { BaseMapper, type DbClient } from './BaseMapper.js';

export interface CreateTaskStepInput {
  id?: string;
  taskId: string;
  stepOrder?: number;
  stepRole?: StepRole;
  capabilityKey: CapabilityKey;
  payload: Record<string, unknown>;
  ttsAudioKey?: string | null;
  ttsTextHash?: string | null;
  ttsAudioAssetId?: string | null;
  ttsPendingJobId?: string | null;
  ttsAudioStale?: boolean;
  ttsStatus?: TtsStatus;
  ttsRetryHour?: string | null;
  ttsRetryCount?: number;
}

export interface UpdateTaskStepPayloadInput {
  payload: Record<string, unknown>;
  ttsTextHash?: string | null;
  ttsAudioAssetId?: string | null;
  ttsPendingJobId?: string | null;
  ttsAudioStale?: boolean;
  ttsStatus?: TtsStatus;
  ttsAudioKey?: string | null;
  ttsRetryHour?: string | null;
  ttsRetryCount?: number;
}

export interface UpdateTaskStepTtsStatusInput {
  ttsStatus: TtsStatus;
  ttsAudioKey?: string | null;
  ttsRetryHour?: string | null;
  ttsRetryCount?: number;
}

export class TaskStepMapper extends BaseMapper {
  constructor(db?: DatabaseService) {
    super(db);
  }

  async findById(id: string, client?: DbClient): Promise<TaskStepRow | null> {
    return this.queryOne<TaskStepRow>(
      `SELECT *
       FROM vipaa.task_steps
       WHERE id = $1`,
      [id],
      client,
    );
  }

  async listByTaskIds(taskIds: string[], client?: DbClient): Promise<TaskStepRow[]> {
    if (taskIds.length === 0) {
      return [];
    }

    return this.queryRows<TaskStepRow>(
      `SELECT *
       FROM vipaa.task_steps
       WHERE task_id = ANY($1::varchar[])
       ORDER BY task_id ASC, step_order ASC`,
      [taskIds],
      client,
    );
  }

  async create(input: CreateTaskStepInput, client?: DbClient): Promise<TaskStepRow> {
    const id = input.id ?? generateShortUuid();
    const row = await this.queryOne<TaskStepRow>(
      `INSERT INTO vipaa.task_steps (
         id,
         task_id,
         step_order,
         step_role,
         capability_key,
         payload,
         tts_audio_key,
         tts_text_hash,
         tts_audio_asset_id,
         tts_pending_job_id,
         tts_audio_stale,
         tts_status,
         tts_retry_hour,
         tts_retry_count
       )
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10, $11, $12, $13, $14)
       RETURNING *`,
      [
        id,
        input.taskId,
        input.stepOrder ?? 1,
        input.stepRole ?? 'LEARN',
        input.capabilityKey,
        JSON.stringify(input.payload),
        input.ttsAudioKey ?? null,
        input.ttsTextHash ?? null,
        input.ttsAudioAssetId ?? null,
        input.ttsPendingJobId ?? null,
        input.ttsAudioStale ?? false,
        input.ttsStatus ?? 'NONE',
        input.ttsRetryHour ?? null,
        input.ttsRetryCount ?? 0,
      ],
      client,
    );
    if (!row) {
      throw new Error('TASK_STEP_CREATE_FAILED');
    }
    return row;
  }

  async createBatch(inputs: CreateTaskStepInput[], client?: DbClient): Promise<TaskStepRow[]> {
    if (inputs.length === 0) {
      return [];
    }

    const params: unknown[] = [];
    const valueTuples: string[] = [];

    for (const input of inputs) {
      const base = params.length;
      params.push(
        input.id ?? generateShortUuid(),
        input.taskId,
        input.stepOrder ?? 1,
        input.stepRole ?? 'LEARN',
        input.capabilityKey,
        JSON.stringify(input.payload),
        input.ttsAudioKey ?? null,
        input.ttsTextHash ?? null,
        input.ttsAudioAssetId ?? null,
        input.ttsPendingJobId ?? null,
        input.ttsAudioStale ?? false,
        input.ttsStatus ?? 'NONE',
        input.ttsRetryHour ?? null,
        input.ttsRetryCount ?? 0,
      );
      valueTuples.push(
        `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}::jsonb, $${base + 7}, $${base + 8}, $${base + 9}, $${base + 10}, $${base + 11}, $${base + 12}, $${base + 13}, $${base + 14})`,
      );
    }

    return this.queryRows<TaskStepRow>(
      `INSERT INTO vipaa.task_steps (
         id,
         task_id,
         step_order,
         step_role,
         capability_key,
         payload,
         tts_audio_key,
         tts_text_hash,
         tts_audio_asset_id,
         tts_pending_job_id,
         tts_audio_stale,
         tts_status,
         tts_retry_hour,
         tts_retry_count
       )
       VALUES ${valueTuples.join(', ')}
       RETURNING *`,
      params,
      client,
    );
  }

  async updatePayloadAndTtsHash(
    id: string,
    input: UpdateTaskStepPayloadInput,
    client?: DbClient,
  ): Promise<TaskStepRow | null> {
    const setClauses: string[] = [
      'payload = $2::jsonb',
      'tts_text_hash = $3',
      'tts_status = $4',
      'tts_audio_key = $5',
      'tts_retry_hour = $6',
      'tts_retry_count = $7',
    ];
    const params: unknown[] = [
      id,
      JSON.stringify(input.payload),
      input.ttsTextHash ?? null,
      input.ttsStatus ?? 'NONE',
      input.ttsAudioKey ?? null,
      input.ttsRetryHour ?? null,
      input.ttsRetryCount ?? 0,
    ];

    if (input.ttsAudioAssetId !== undefined) {
      params.push(input.ttsAudioAssetId);
      setClauses.push(`tts_audio_asset_id = $${params.length}`);
    }
    if (input.ttsPendingJobId !== undefined) {
      params.push(input.ttsPendingJobId);
      setClauses.push(`tts_pending_job_id = $${params.length}`);
    }
    if (input.ttsAudioStale !== undefined) {
      params.push(input.ttsAudioStale);
      setClauses.push(`tts_audio_stale = $${params.length}`);
    }

    setClauses.push('updated_at = NOW()');

    return this.queryOne<TaskStepRow>(
      `UPDATE vipaa.task_steps
       SET ${setClauses.join(', ')}
       WHERE id = $1
       RETURNING *`,
      params,
      client,
    );
  }

  async updateTtsStatus(
    id: string,
    input: UpdateTaskStepTtsStatusInput,
    client?: DbClient,
  ): Promise<TaskStepRow | null> {
    const setClauses: string[] = ['tts_status = $2'];
    const params: unknown[] = [id, input.ttsStatus];

    if (input.ttsAudioKey !== undefined) {
      params.push(input.ttsAudioKey);
      setClauses.push(`tts_audio_key = $${params.length}`);
    }
    if (input.ttsRetryHour !== undefined) {
      params.push(input.ttsRetryHour);
      setClauses.push(`tts_retry_hour = $${params.length}`);
    }
    if (input.ttsRetryCount !== undefined) {
      params.push(input.ttsRetryCount);
      setClauses.push(`tts_retry_count = $${params.length}`);
    }

    setClauses.push('updated_at = NOW()');

    return this.queryOne<TaskStepRow>(
      `UPDATE vipaa.task_steps
       SET ${setClauses.join(', ')}
       WHERE id = $1
       RETURNING *`,
      params,
      client,
    );
  }

  async completeTtsIfHashMatches(
    id: string,
    expectedTtsTextHash: string,
    ttsAudioKey: string,
    client?: DbClient,
  ): Promise<TaskStepRow | null> {
    return this.queryOne<TaskStepRow>(
      `UPDATE vipaa.task_steps
       SET tts_audio_key = $3,
           tts_status = 'READY',
           tts_retry_hour = NULL,
           tts_retry_count = 0,
           updated_at = NOW()
       WHERE id = $1 AND tts_text_hash = $2
       RETURNING *`,
      [id, expectedTtsTextHash, ttsAudioKey],
      client,
    );
  }

  async claimDeferredTtsSteps(limit = 50, client?: DbClient): Promise<TaskStepRow[]> {
    return this.queryRows<TaskStepRow>(
      `UPDATE vipaa.task_steps
       SET tts_status = 'PENDING',
           updated_at = NOW()
       WHERE id IN (
         SELECT id
         FROM vipaa.task_steps
         WHERE tts_status = 'DEFERRED_TOMORROW'
         ORDER BY updated_at ASC, id ASC
         LIMIT $1
         FOR UPDATE SKIP LOCKED
       )
       RETURNING *`,
      [limit],
      client,
    );
  }

  async bindReadyAsset(
    id: string,
    assetId: string,
    options?: { clearStale?: boolean },
    client?: DbClient,
  ): Promise<TaskStepRow | null> {
    const clearStale = options?.clearStale ?? true;
    return this.queryOne<TaskStepRow>(
      `UPDATE vipaa.task_steps
       SET tts_audio_asset_id = $2,
           tts_pending_job_id = NULL,
           tts_status = 'READY',
           tts_audio_stale = CASE WHEN $3 THEN FALSE ELSE tts_audio_stale END,
           tts_retry_hour = NULL,
           tts_retry_count = 0,
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [id, assetId, clearStale],
      client,
    );
  }

  async setPendingJob(
    id: string,
    jobId: string,
    client?: DbClient,
  ): Promise<TaskStepRow | null> {
    return this.queryOne<TaskStepRow>(
      `UPDATE vipaa.task_steps
       SET tts_pending_job_id = $2,
           tts_status = 'GENERATING',
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [id, jobId],
      client,
    );
  }

  async completePendingJobCas(
    id: string,
    expectedJobId: string,
    assetId: string,
    client?: DbClient,
  ): Promise<TaskStepRow | null> {
    return this.queryOne<TaskStepRow>(
      `UPDATE vipaa.task_steps
       SET tts_audio_asset_id = $3,
           tts_pending_job_id = NULL,
           tts_status = 'READY',
           tts_audio_stale = FALSE,
           tts_retry_hour = NULL,
           tts_retry_count = 0,
           updated_at = NOW()
       WHERE id = $1
         AND tts_pending_job_id = $2
       RETURNING *`,
      [id, expectedJobId, assetId],
      client,
    );
  }

  async clearPendingJobOnFailure(
    id: string,
    expectedJobId: string,
    client?: DbClient,
  ): Promise<TaskStepRow | null> {
    return this.queryOne<TaskStepRow>(
      `UPDATE vipaa.task_steps
       SET tts_pending_job_id = NULL,
           tts_status = 'FAILED',
           updated_at = NOW()
       WHERE id = $1
         AND tts_pending_job_id = $2
       RETURNING *`,
      [id, expectedJobId],
      client,
    );
  }

  async clearAudioBindingsByTaskId(
    taskId: string,
    client?: DbClient,
  ): Promise<number> {
    return this.execute(
      `UPDATE vipaa.task_steps
       SET tts_audio_asset_id = NULL,
           tts_pending_job_id = NULL,
           tts_audio_stale = FALSE,
           tts_status = 'NONE',
           updated_at = NOW()
       WHERE task_id = $1
       RETURNING 1`,
      [taskId],
      client,
    );
  }

  async clearAudioBindingsByGroupId(
    taskGroupId: string,
    client?: DbClient,
  ): Promise<number> {
    return this.execute(
      `UPDATE vipaa.task_steps
       SET tts_audio_asset_id = NULL,
           tts_pending_job_id = NULL,
           tts_audio_stale = FALSE,
           tts_status = 'NONE',
           updated_at = NOW()
       WHERE task_id IN (
         SELECT id
         FROM vipaa.tasks
         WHERE task_group_id = $1
       )
       RETURNING 1`,
      [taskGroupId],
      client,
    );
  }

  async deleteByTaskGroup(taskGroupId: string, client?: DbClient): Promise<number> {
    return this.execute(
      `DELETE FROM vipaa.task_steps
       WHERE task_id IN (
         SELECT id
         FROM vipaa.tasks
         WHERE task_group_id = $1
       )
       RETURNING 1`,
      [taskGroupId],
      client,
    );
  }
}
