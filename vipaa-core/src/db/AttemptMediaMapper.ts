/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { AttemptMediaRow, MediaType } from '../types/schema.js';
import { BaseMapper, type DbClient } from './BaseMapper.js';

export interface CreatePendingMediaInput {
  id: string;
  accountId: string;
  mediaType: MediaType;
  mediaKey: string;
  sortOrder: number;
  sizeBytes?: number | null;
  expiresAt: string | Date;
}

const ATTEMPT_MEDIA_COLUMNS = `
  id, attempt_id, account_id, binding_status, media_type,
  media_key, sort_order, size_bytes, expires_at, cleaned_at, created_at
`;

export class AttemptMediaMapper extends BaseMapper {
  async createPendingPlaceholder(
    input: CreatePendingMediaInput,
    client?: DbClient,
  ): Promise<AttemptMediaRow> {
    const row = await this.queryOne<AttemptMediaRow>(
      `INSERT INTO vipaa.attempt_media (
         id, attempt_id, account_id, binding_status, media_type,
         media_key, sort_order, size_bytes, expires_at
       )
       VALUES ($1, NULL, $2, 'PENDING', $3, $4, $5, $6, $7::timestamptz)
       RETURNING ${ATTEMPT_MEDIA_COLUMNS}`,
      [
        input.id,
        input.accountId,
        input.mediaType,
        input.mediaKey,
        input.sortOrder,
        input.sizeBytes ?? null,
        input.expiresAt,
      ],
      client,
    );
    if (!row) {
      throw new Error('ATTEMPT_MEDIA_CREATE_FAILED');
    }
    return row;
  }

  async findPendingByAccountAndKeys(
    accountId: string,
    mediaKeys: string[],
    client?: DbClient,
  ): Promise<AttemptMediaRow[]> {
    if (mediaKeys.length === 0) {
      return [];
    }
    return this.queryRows<AttemptMediaRow>(
      `SELECT ${ATTEMPT_MEDIA_COLUMNS}
       FROM vipaa.attempt_media
       WHERE account_id = $1
         AND media_key = ANY($2::text[])
         AND binding_status = 'PENDING'
         AND attempt_id IS NULL
       ORDER BY sort_order ASC, id ASC`,
      [accountId, mediaKeys],
      client,
    );
  }

  async bindToAttempt(
    accountId: string,
    mediaKeys: string[],
    attemptId: string,
    expiresAt: string | Date,
    client?: DbClient,
  ): Promise<AttemptMediaRow[]> {
    if (mediaKeys.length === 0) {
      return [];
    }
    return this.queryRows<AttemptMediaRow>(
      `UPDATE vipaa.attempt_media
       SET attempt_id = $3,
           binding_status = 'BOUND',
           expires_at = $4::timestamptz
       WHERE account_id = $1
         AND media_key = ANY($2::text[])
         AND binding_status = 'PENDING'
         AND attempt_id IS NULL
       RETURNING ${ATTEMPT_MEDIA_COLUMNS}`,
      [accountId, mediaKeys, attemptId, expiresAt],
      client,
    );
  }

  async extendExpiryByAttemptId(
    accountId: string,
    attemptId: string,
    newExpiresAt: string | Date,
    client?: DbClient,
  ): Promise<number> {
    return this.execute(
      `UPDATE vipaa.attempt_media
       SET expires_at = GREATEST(expires_at, $3::timestamptz)
       WHERE account_id = $1
         AND attempt_id = $2
         AND binding_status = 'BOUND'
       RETURNING 1`,
      [accountId, attemptId, newExpiresAt],
      client,
    );
  }

  async listBoundByAttemptAndAccount(
    attemptId: string,
    accountId: string,
    client?: DbClient,
  ): Promise<AttemptMediaRow[]> {
    return this.queryRows<AttemptMediaRow>(
      `SELECT ${ATTEMPT_MEDIA_COLUMNS}
       FROM vipaa.attempt_media
       WHERE attempt_id = $1
         AND account_id = $2
         AND binding_status = 'BOUND'
       ORDER BY sort_order ASC, id ASC`,
      [attemptId, accountId],
      client,
    );
  }

  async listExpiredUncleaned(
    limit: number,
    client?: DbClient,
  ): Promise<AttemptMediaRow[]> {
    return this.queryRows<AttemptMediaRow>(
      `SELECT ${ATTEMPT_MEDIA_COLUMNS}
       FROM vipaa.attempt_media
       WHERE expires_at < NOW()
         AND cleaned_at IS NULL
       ORDER BY expires_at ASC
       LIMIT $1`,
      [limit],
      client,
    );
  }

  async markCleaned(
    ids: string[],
    cleanedAt?: string | Date,
    client?: DbClient,
  ): Promise<number> {
    if (ids.length === 0) {
      return 0;
    }
    return this.execute(
      `UPDATE vipaa.attempt_media
       SET cleaned_at = COALESCE($2::timestamptz, NOW())
       WHERE id = ANY($1::text[])
         AND cleaned_at IS NULL
       RETURNING 1`,
      [ids, cleanedAt ?? null],
      client,
    );
  }
}
