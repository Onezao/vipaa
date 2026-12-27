/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { GradingIdempotencyRecordRow } from '../types/schema.js';
import { BaseMapper, type DbClient } from './BaseMapper.js';

export interface AcquireInFlightLockInput {
  id: string;
  accountId: string;
  idempotencyKey: string;
  lockExpiresAt: string | Date;
  expiresAt: string | Date;
}

const GRADING_IDEMPOTENCY_COLUMNS = `
  id, account_id, idempotency_key, state, http_status,
  response_snapshot, lock_expires_at, expires_at, created_at, updated_at
`;

export class GradingIdempotencyRecordMapper extends BaseMapper {
  async releaseExpiredInFlightLocks(
    accountId?: string,
    client?: DbClient,
  ): Promise<number> {
    if (accountId) {
      return this.execute(
        `UPDATE vipaa.grading_idempotency_records
         SET state = 'FAILED_RETRYABLE',
             updated_at = NOW()
         WHERE account_id = $1
           AND state = 'IN_FLIGHT'
           AND lock_expires_at < NOW()
         RETURNING 1`,
        [accountId],
        client,
      );
    }
    return this.execute(
      `UPDATE vipaa.grading_idempotency_records
       SET state = 'FAILED_RETRYABLE',
           updated_at = NOW()
       WHERE state = 'IN_FLIGHT'
         AND lock_expires_at < NOW()
       RETURNING 1`,
      [],
      client,
    );
  }

  async findByAccountAndKey(
    accountId: string,
    idempotencyKey: string,
    client?: DbClient,
  ): Promise<GradingIdempotencyRecordRow | null> {
    return this.queryOne<GradingIdempotencyRecordRow>(
      `SELECT ${GRADING_IDEMPOTENCY_COLUMNS}
       FROM vipaa.grading_idempotency_records
       WHERE account_id = $1 AND idempotency_key = $2`,
      [accountId, idempotencyKey],
      client,
    );
  }

  async acquireInFlightLock(
    input: AcquireInFlightLockInput,
    client?: DbClient,
  ): Promise<GradingIdempotencyRecordRow | null> {
    // Guarded by partial unique index uq_grading_idempotency_in_flight on (account_id) WHERE state = 'IN_FLIGHT'
    try {
      return await this.queryOne<GradingIdempotencyRecordRow>(
        `INSERT INTO vipaa.grading_idempotency_records (
           id, account_id, idempotency_key, state, http_status,
           response_snapshot, lock_expires_at, expires_at, updated_at
         )
         VALUES ($1, $2, $3, 'IN_FLIGHT', NULL, NULL, $4::timestamptz, $5::timestamptz, NOW())
         ON CONFLICT (account_id, idempotency_key) DO UPDATE SET
           state = 'IN_FLIGHT',
           http_status = NULL,
           response_snapshot = NULL,
           lock_expires_at = EXCLUDED.lock_expires_at,
           expires_at = EXCLUDED.expires_at,
           updated_at = NOW()
         WHERE vipaa.grading_idempotency_records.state = 'FAILED_RETRYABLE'
         RETURNING ${GRADING_IDEMPOTENCY_COLUMNS}`,
        [
          input.id,
          input.accountId,
          input.idempotencyKey,
          input.lockExpiresAt,
          input.expiresAt,
        ],
        client,
      );
    } catch (error: unknown) {
      const pgError = error as { code?: string; constraint?: string };
      if (
        pgError?.code === '23505' &&
        pgError?.constraint === 'uq_grading_idempotency_in_flight'
      ) {
        return null;
      }
      throw error;
    }
  }

  async markSucceeded(
    accountId: string,
    idempotencyKey: string,
    responseSnapshot: Record<string, unknown>,
    client?: DbClient,
  ): Promise<GradingIdempotencyRecordRow | null> {
    return this.queryOne<GradingIdempotencyRecordRow>(
      `UPDATE vipaa.grading_idempotency_records
       SET state = 'SUCCEEDED',
           http_status = 200,
           response_snapshot = $3::jsonb,
           updated_at = NOW()
       WHERE account_id = $1
         AND idempotency_key = $2
       RETURNING ${GRADING_IDEMPOTENCY_COLUMNS}`,
      [accountId, idempotencyKey, JSON.stringify(responseSnapshot)],
      client,
    );
  }

  async markRejectedBlurry(
    accountId: string,
    idempotencyKey: string,
    responseSnapshot: Record<string, unknown>,
    client?: DbClient,
  ): Promise<GradingIdempotencyRecordRow | null> {
    return this.queryOne<GradingIdempotencyRecordRow>(
      `UPDATE vipaa.grading_idempotency_records
       SET state = 'REJECTED_BLURRY',
           http_status = 422,
           response_snapshot = $3::jsonb,
           updated_at = NOW()
       WHERE account_id = $1
         AND idempotency_key = $2
       RETURNING ${GRADING_IDEMPOTENCY_COLUMNS}`,
      [accountId, idempotencyKey, JSON.stringify(responseSnapshot)],
      client,
    );
  }

  async markFailedRetryable(
    accountId: string,
    idempotencyKey: string,
    httpStatus: number | null = null,
    responseSnapshot: Record<string, unknown> | null = null,
    client?: DbClient,
  ): Promise<GradingIdempotencyRecordRow | null> {
    return this.queryOne<GradingIdempotencyRecordRow>(
      `UPDATE vipaa.grading_idempotency_records
       SET state = 'FAILED_RETRYABLE',
           http_status = $3,
           response_snapshot = $4::jsonb,
           updated_at = NOW()
       WHERE account_id = $1
         AND idempotency_key = $2
       RETURNING ${GRADING_IDEMPOTENCY_COLUMNS}`,
      [
        accountId,
        idempotencyKey,
        httpStatus,
        responseSnapshot === null ? null : JSON.stringify(responseSnapshot),
      ],
      client,
    );
  }

  async deleteExpired(limit = 500, client?: DbClient): Promise<number> {
    return this.execute(
      `DELETE FROM vipaa.grading_idempotency_records
       WHERE id IN (
         SELECT id
         FROM vipaa.grading_idempotency_records
         WHERE expires_at < NOW()
         ORDER BY expires_at ASC
         LIMIT $1
       )
       RETURNING 1`,
      [limit],
      client,
    );
  }
}
