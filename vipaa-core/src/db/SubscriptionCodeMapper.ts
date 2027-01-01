/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { generateShortUuid, type DatabaseService } from '@topeetop/shared-core';
import type {
  SubscriptionCodeRow,
  SubscriptionCodeStatus,
  SubscriptionCodeType,
} from '../types/index.js';
import { BaseMapper, type DbClient } from './BaseMapper.js';

export interface CreateSubscriptionCodeInput {
  id?: string;
  taskGroupId: string;
  creatorAccountId: string;
  code: string;
  codeType: SubscriptionCodeType;
  maxUses: number | null;
  usedCount?: number;
  status?: SubscriptionCodeStatus;
  expiresAt?: Date | null;
}

export class SubscriptionCodeMapper extends BaseMapper {
  constructor(db?: DatabaseService) {
    super(db);
  }

  async findByCode(code: string, client?: DbClient): Promise<SubscriptionCodeRow | null> {
    return this.queryOne<SubscriptionCodeRow>(
      `SELECT *
       FROM vipaa.subscription_codes
       WHERE code = $1`,
      [code],
      client,
    );
  }

  async findByIdAndCreator(
    id: string,
    creatorAccountId: string,
    client?: DbClient,
  ): Promise<SubscriptionCodeRow | null> {
    return this.queryOne<SubscriptionCodeRow>(
      `SELECT *
       FROM vipaa.subscription_codes
       WHERE id = $1 AND creator_account_id = $2`,
      [id, creatorAccountId],
      client,
    );
  }

  async listByGroupAndCreator(
    taskGroupId: string,
    creatorAccountId: string,
    client?: DbClient,
  ): Promise<SubscriptionCodeRow[]> {
    return this.queryRows<SubscriptionCodeRow>(
      `SELECT *
       FROM vipaa.subscription_codes
       WHERE task_group_id = $1 AND creator_account_id = $2
       ORDER BY created_at DESC, id DESC`,
      [taskGroupId, creatorAccountId],
      client,
    );
  }

  async listByGroup(taskGroupId: string, client?: DbClient): Promise<SubscriptionCodeRow[]> {
    return this.queryRows<SubscriptionCodeRow>(
      `SELECT *
       FROM vipaa.subscription_codes
       WHERE task_group_id = $1
       ORDER BY created_at DESC, id DESC`,
      [taskGroupId],
      client,
    );
  }

  async expireOverdueByGroup(taskGroupId: string, client?: DbClient): Promise<number> {
    return this.execute(
      `UPDATE vipaa.subscription_codes
       SET status = 'EXPIRED'
       WHERE task_group_id = $1
         AND status = 'ACTIVE'
         AND expires_at IS NOT NULL
         AND expires_at <= NOW()
       RETURNING 1`,
      [taskGroupId],
      client,
    );
  }

  async countActiveByGroup(taskGroupId: string, client?: DbClient): Promise<number> {
    const row = await this.queryOne<{ total: number }>(
      `SELECT COUNT(*)::int AS total
       FROM vipaa.subscription_codes
       WHERE task_group_id = $1
         AND status = 'ACTIVE'
         AND (expires_at IS NULL OR expires_at > NOW())`,
      [taskGroupId],
      client,
    );
    return Number(row?.total ?? 0);
  }

  async create(
    input: CreateSubscriptionCodeInput,
    client?: DbClient,
  ): Promise<SubscriptionCodeRow> {
    const id = input.id ?? generateShortUuid();
    const row = await this.queryOne<SubscriptionCodeRow>(
      `INSERT INTO vipaa.subscription_codes (
         id,
         task_group_id,
         creator_account_id,
         code,
         code_type,
         max_uses,
         used_count,
         status,
         expires_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING *`,
      [
        id,
        input.taskGroupId,
        input.creatorAccountId,
        input.code,
        input.codeType,
        input.maxUses,
        input.usedCount ?? 0,
        input.status ?? 'ACTIVE',
        input.expiresAt ?? null,
      ],
      client,
    );
    if (!row) {
      throw new Error('SUBSCRIPTION_CODE_CREATE_FAILED');
    }
    return row;
  }

  async redeemAtomically(id: string, client?: DbClient): Promise<SubscriptionCodeRow | null> {
    return this.queryOne<SubscriptionCodeRow>(
      `UPDATE vipaa.subscription_codes
       SET used_count = used_count + 1,
           status = CASE WHEN used_count + 1 >= max_uses THEN 'EXHAUSTED' ELSE 'ACTIVE' END
       WHERE id = $1
         AND status = 'ACTIVE'
         AND used_count < max_uses
         AND (expires_at IS NULL OR expires_at > NOW())
       RETURNING *`,
      [id],
      client,
    );
  }

  async revokeByGroupAndId(
    taskGroupId: string,
    id: string,
    client?: DbClient,
  ): Promise<SubscriptionCodeRow | null> {
    return this.queryOne<SubscriptionCodeRow>(
      `UPDATE vipaa.subscription_codes
       SET status = 'REVOKED'
       WHERE task_group_id = $1 AND id = $2 AND status = 'ACTIVE'
       RETURNING *`,
      [taskGroupId, id],
      client,
    );
  }

  async revokeAllActiveByGroup(taskGroupId: string, client?: DbClient): Promise<number> {
    return this.execute(
      `UPDATE vipaa.subscription_codes
       SET status = 'REVOKED'
       WHERE task_group_id = $1 AND status = 'ACTIVE'
       RETURNING 1`,
      [taskGroupId],
      client,
    );
  }

  async deleteByGroup(taskGroupId: string, client?: DbClient): Promise<number> {
    return this.execute(
      `DELETE FROM vipaa.subscription_codes
       WHERE task_group_id = $1
       RETURNING 1`,
      [taskGroupId],
      client,
    );
  }
}
