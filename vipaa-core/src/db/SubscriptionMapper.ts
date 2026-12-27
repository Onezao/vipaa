/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { generateShortUuid, type DatabaseService } from '@topeetop/shared-core';
import type { SubscriptionRow, SubscriptionStatus } from '../types/schema.js';
import { BaseMapper, type DbClient } from './BaseMapper.js';

export interface UpsertSubscribeInput {
  id?: string;
  accountId: string;
  taskGroupId: string;
  sourceCodeId?: string | null;
}

export interface UpsertSubscribeResult extends SubscriptionRow {
  is_new_insert: boolean;
}

export class SubscriptionMapper extends BaseMapper {
  constructor(db?: DatabaseService) {
    super(db);
  }

  async findByAccountAndGroup(
    accountId: string,
    taskGroupId: string,
    client?: DbClient,
  ): Promise<SubscriptionRow | null> {
    return this.queryOne<SubscriptionRow>(
      `SELECT *
       FROM vipaa.subscriptions
       WHERE account_id = $1 AND task_group_id = $2`,
      [accountId, taskGroupId],
      client,
    );
  }

  async existsAnyForGroup(taskGroupId: string, client?: DbClient): Promise<boolean> {
    const row = await this.queryOne<{ exists: boolean }>(
      `SELECT EXISTS(
         SELECT 1
         FROM vipaa.subscriptions
         WHERE task_group_id = $1
       ) AS exists`,
      [taskGroupId],
      client,
    );
    return Boolean(row?.exists);
  }

  async listByAccount(
    accountId: string,
    status?: SubscriptionStatus,
    client?: DbClient,
  ): Promise<SubscriptionRow[]> {
    if (status) {
      return this.queryRows<SubscriptionRow>(
        `SELECT *
         FROM vipaa.subscriptions
         WHERE account_id = $1 AND status = $2
         ORDER BY is_pinned DESC, pinned_at DESC NULLS LAST, updated_at DESC, id DESC`,
        [accountId, status],
        client,
      );
    }

    return this.queryRows<SubscriptionRow>(
      `SELECT *
       FROM vipaa.subscriptions
       WHERE account_id = $1
       ORDER BY is_pinned DESC, pinned_at DESC NULLS LAST, updated_at DESC, id DESC`,
      [accountId],
      client,
    );
  }

  async countPinnedByAccount(accountId: string, client?: DbClient): Promise<number> {
    const row = await this.queryOne<{ total: number }>(
      `SELECT COUNT(*)::int AS total
       FROM vipaa.subscriptions
       WHERE account_id = $1
         AND status = 'SUBSCRIBED'
         AND is_pinned = TRUE`,
      [accountId],
      client,
    );
    return Number(row?.total ?? 0);
  }

  async upsertSubscribe(
    input: UpsertSubscribeInput,
    client?: DbClient,
  ): Promise<UpsertSubscribeResult> {
    const id = input.id ?? generateShortUuid();
    const row = await this.queryOne<UpsertSubscribeResult>(
      `INSERT INTO vipaa.subscriptions (
         id,
         account_id,
         task_group_id,
         source_code_id,
         status
       )
       VALUES ($1, $2, $3, $4, 'SUBSCRIBED')
       ON CONFLICT (account_id, task_group_id) DO UPDATE
       SET status = 'SUBSCRIBED',
           source_code_id = COALESCE(EXCLUDED.source_code_id, vipaa.subscriptions.source_code_id),
           updated_at = NOW()
       RETURNING *, (xmax = 0) AS is_new_insert`,
      [id, input.accountId, input.taskGroupId, input.sourceCodeId ?? null],
      client,
    );
    if (!row) {
      throw new Error('SUBSCRIPTION_UPSERT_FAILED');
    }
    return row;
  }

  async updatePinned(
    accountId: string,
    taskGroupId: string,
    isPinned: boolean,
    client?: DbClient,
  ): Promise<SubscriptionRow | null> {
    return this.queryOne<SubscriptionRow>(
      `UPDATE vipaa.subscriptions
       SET is_pinned = $3,
           pinned_at = CASE WHEN $3 THEN NOW() ELSE NULL END,
           updated_at = NOW()
       WHERE account_id = $1
         AND task_group_id = $2
         AND status = 'SUBSCRIBED'
       RETURNING *`,
      [accountId, taskGroupId, isPinned],
      client,
    );
  }

  async updateLastViewedNewAt(
    accountId: string,
    taskGroupId: string,
    viewedAt: Date = new Date(),
    client?: DbClient,
  ): Promise<SubscriptionRow | null> {
    return this.queryOne<SubscriptionRow>(
      `UPDATE vipaa.subscriptions
       SET last_viewed_new_at = $3,
           updated_at = NOW()
       WHERE account_id = $1 AND task_group_id = $2
       RETURNING *`,
      [accountId, taskGroupId, viewedAt],
      client,
    );
  }

  async unsubscribe(
    accountId: string,
    taskGroupId: string,
    client?: DbClient,
  ): Promise<SubscriptionRow | null> {
    return this.queryOne<SubscriptionRow>(
      `UPDATE vipaa.subscriptions
       SET status = 'UNSUBSCRIBED',
           is_pinned = FALSE,
           pinned_at = NULL,
           updated_at = NOW()
       WHERE account_id = $1
         AND task_group_id = $2
         AND status = 'SUBSCRIBED'
       RETURNING *`,
      [accountId, taskGroupId],
      client,
    );
  }
}
