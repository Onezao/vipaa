/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type {
  AttemptRecordRow,
  AttemptStatus,
  PracticeMode,
  QuotaSource,
} from '../types/schema.js';
import { BaseMapper, type DbClient } from './BaseMapper.js';

export interface InsertAttemptRecordInput {
  id: string;
  accountId: string;
  taskGroupId: string;
  taskId: string;
  stepId: string;
  capabilityKey: string;
  practiceMode: PracticeMode;
  status: AttemptStatus;
  aiScore: number | null;
  aiPassed: boolean | null;
  hasMistakes: boolean;
  aiRawResult: Record<string, unknown> | null;
  taskContentSnapshot: Record<string, unknown>;
  audioDurationSec: number | null;
  photoCount: number | null;
  quotaSource: QuotaSource;
  idempotencyKey: string;
}

export interface AttemptKeysetCursor {
  createdAt: string | Date;
  id: string;
}

export interface ListFilteredKeysetInput {
  accountId: string;
  filter: 'ALL' | 'FAILED_OR_MISTAKES' | 'MANUAL_PASSED' | 'SELF_CHECKED';
  startUtc?: string | Date;
  endUtc?: string | Date;
  cursor?: AttemptKeysetCursor | null;
  limit?: number;
}

const ATTEMPT_RECORD_COLUMNS = `
  id, account_id, task_group_id, task_id, step_id, capability_key,
  practice_mode, status, ai_score, ai_passed, has_mistakes, ai_raw_result,
  task_content_snapshot, audio_duration_sec, photo_count, quota_source,
  manual_override, manual_override_reason, manual_override_at,
  idempotency_key, created_at
`;

export class AttemptRecordMapper extends BaseMapper {
  async findByIdAndAccount(
    id: string,
    accountId: string,
    client?: DbClient,
  ): Promise<AttemptRecordRow | null> {
    return this.queryOne<AttemptRecordRow>(
      `SELECT ${ATTEMPT_RECORD_COLUMNS}
       FROM vipaa.attempt_records
       WHERE id = $1 AND account_id = $2`,
      [id, accountId],
      client,
    );
  }

  async findByAccountAndIdempotencyKey(
    accountId: string,
    idempotencyKey: string,
    client?: DbClient,
  ): Promise<AttemptRecordRow | null> {
    return this.queryOne<AttemptRecordRow>(
      `SELECT ${ATTEMPT_RECORD_COLUMNS}
       FROM vipaa.attempt_records
       WHERE account_id = $1 AND idempotency_key = $2`,
      [accountId, idempotencyKey],
      client,
    );
  }

  async findLatestByAccountAndTask(
    accountId: string,
    taskId: string,
    client?: DbClient,
  ): Promise<AttemptRecordRow | null> {
    return this.queryOne<AttemptRecordRow>(
      `SELECT ${ATTEMPT_RECORD_COLUMNS}
       FROM vipaa.attempt_records
       WHERE account_id = $1 AND task_id = $2
       ORDER BY created_at DESC, id DESC
       LIMIT 1`,
      [accountId, taskId],
      client,
    );
  }

  async hasEarlierUnoverriddenFailureToday(
    accountId: string,
    taskId: string,
    startUtc: string | Date,
    endUtc: string | Date,
    client?: DbClient,
  ): Promise<boolean> {
    const row = await this.queryOne<{ exists: boolean }>(
      `SELECT EXISTS (
         SELECT 1
         FROM vipaa.attempt_records
         WHERE account_id = $1
           AND task_id = $2
           AND created_at >= $3::timestamptz
           AND created_at < $4::timestamptz
           AND status = 'FAILED'
           AND manual_override = FALSE
       ) AS exists`,
      [accountId, taskId, startUtc, endUtc],
      client,
    );
    return Boolean(row?.exists);
  }

  async insert(
    input: InsertAttemptRecordInput,
    client?: DbClient,
  ): Promise<AttemptRecordRow> {
    const row = await this.queryOne<AttemptRecordRow>(
      `INSERT INTO vipaa.attempt_records (
         id, account_id, task_group_id, task_id, step_id, capability_key,
         practice_mode, status, ai_score, ai_passed, has_mistakes, ai_raw_result,
         task_content_snapshot, audio_duration_sec, photo_count, quota_source,
         idempotency_key
       )
       VALUES (
         $1, $2, $3, $4, $5, $6,
         $7, $8, $9, $10, $11, $12::jsonb,
         $13::jsonb, $14, $15, $16,
         $17
       )
       RETURNING ${ATTEMPT_RECORD_COLUMNS}`,
      [
        input.id,
        input.accountId,
        input.taskGroupId,
        input.taskId,
        input.stepId,
        input.capabilityKey,
        input.practiceMode,
        input.status,
        input.aiScore,
        input.aiPassed,
        input.hasMistakes,
        input.aiRawResult === null ? null : JSON.stringify(input.aiRawResult),
        JSON.stringify(input.taskContentSnapshot),
        input.audioDurationSec,
        input.photoCount,
        input.quotaSource,
        input.idempotencyKey,
      ],
      client,
    );
    if (!row) {
      throw new Error('ATTEMPT_RECORD_INSERT_FAILED');
    }
    return row;
  }

  async applyManualOverride(
    id: string,
    accountId: string,
    reason: string,
    overrideAt: string | Date,
    client?: DbClient,
  ): Promise<AttemptRecordRow | null> {
    return this.queryOne<AttemptRecordRow>(
      `UPDATE vipaa.attempt_records
       SET status = 'MANUAL_PASSED',
           manual_override = TRUE,
           manual_override_reason = $3,
           manual_override_at = $4::timestamptz
       WHERE id = $1
         AND account_id = $2
         AND manual_override = FALSE
       RETURNING ${ATTEMPT_RECORD_COLUMNS}`,
      [id, accountId, reason, overrideAt],
      client,
    );
  }

  async listByAccountKeyset(
    accountId: string,
    cursor: AttemptKeysetCursor | null = null,
    limit = 20,
    client?: DbClient,
  ): Promise<AttemptRecordRow[]> {
    const safeLimit = Math.max(1, Math.min(20, Math.floor(limit)));
    if (cursor) {
      return this.queryRows<AttemptRecordRow>(
        `SELECT ${ATTEMPT_RECORD_COLUMNS}
         FROM vipaa.attempt_records
         WHERE account_id = $1
           AND (created_at, id) < ($2::timestamptz, $3)
         ORDER BY created_at DESC, id DESC
         LIMIT $4`,
        [accountId, cursor.createdAt, cursor.id, safeLimit],
        client,
      );
    }

    return this.queryRows<AttemptRecordRow>(
      `SELECT ${ATTEMPT_RECORD_COLUMNS}
       FROM vipaa.attempt_records
       WHERE account_id = $1
       ORDER BY created_at DESC, id DESC
       LIMIT $2`,
      [accountId, safeLimit],
      client,
    );
  }

  async listFilteredKeyset(
    input: ListFilteredKeysetInput,
    client?: DbClient,
  ): Promise<AttemptRecordRow[]> {
    const safeLimit = Math.max(1, Math.min(20, Math.floor(input.limit ?? 20)));
    const conditions: string[] = ['account_id = $1'];
    const params: unknown[] = [input.accountId];

    if (input.filter === 'FAILED_OR_MISTAKES') {
      conditions.push(`(status = 'FAILED' OR has_mistakes = TRUE)`);
    } else if (input.filter === 'MANUAL_PASSED') {
      conditions.push(`status = 'MANUAL_PASSED'`);
    } else if (input.filter === 'SELF_CHECKED') {
      conditions.push(`status = 'SELF_CHECKED'`);
    }

    if (input.startUtc !== undefined) {
      params.push(input.startUtc);
      conditions.push(`created_at >= $${params.length}::timestamptz`);
    }

    if (input.endUtc !== undefined) {
      params.push(input.endUtc);
      conditions.push(`created_at < $${params.length}::timestamptz`);
    }

    if (input.cursor) {
      params.push(input.cursor.createdAt, input.cursor.id);
      const createdAtParam = params.length - 1;
      const idParam = params.length;
      conditions.push(
        `(created_at, id) < ($${createdAtParam}::timestamptz, $${idParam})`,
      );
    }

    params.push(safeLimit);
    const limitParam = params.length;

    return this.queryRows<AttemptRecordRow>(
      `SELECT ${ATTEMPT_RECORD_COLUMNS}
       FROM vipaa.attempt_records
       WHERE ${conditions.join(' AND ')}
       ORDER BY created_at DESC, id DESC
       LIMIT $${limitParam}`,
      params,
      client,
    );
  }

  async listDedupedMistakes90d(
    accountId: string,
    sinceUtc: string | Date,
    limit = 50,
    client?: DbClient,
  ): Promise<AttemptRecordRow[]> {
    return this.queryRows<AttemptRecordRow>(
      `SELECT ${ATTEMPT_RECORD_COLUMNS}
       FROM (
         SELECT DISTINCT ON (task_id) ${ATTEMPT_RECORD_COLUMNS}
         FROM vipaa.attempt_records
         WHERE account_id = $1
           AND created_at >= $2::timestamptz
         ORDER BY task_id, created_at DESC, id DESC
       ) latest_attempts
       WHERE status = 'FAILED'
          OR (status = 'PASSED' AND has_mistakes = TRUE)
       ORDER BY created_at DESC, id DESC
       LIMIT $3`,
      [accountId, sinceUtc, limit],
      client,
    );
  }

  async getAvgAccuracyInUtcRange(
    accountId: string,
    startUtc: string | Date,
    endUtc: string | Date,
    client?: DbClient,
  ): Promise<number | null> {
    const row = await this.queryOne<{ avg_accuracy: number | string | null }>(
      `SELECT AVG(ai_score)::float8 AS avg_accuracy
       FROM vipaa.attempt_records
       WHERE account_id = $1
         AND created_at >= $2::timestamptz
         AND created_at < $3::timestamptz
         AND status <> 'SELF_CHECKED'
         AND ai_score IS NOT NULL`,
      [accountId, startUtc, endUtc],
      client,
    );
    if (row === null || row.avg_accuracy === null || row.avg_accuracy === undefined) {
      return null;
    }
    return Number(row.avg_accuracy);
  }
}
