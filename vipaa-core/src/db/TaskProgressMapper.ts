/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { TaskProgressRow, TaskProgressStatus } from '../types/index.js';
import { BaseMapper, type DbClient } from './BaseMapper.js';

export interface UpsertTaskProgressInput {
  id: string;
  accountId: string;
  taskGroupId: string;
  taskId: string;
  currentStepOrder: number;
  status: TaskProgressStatus;
  completedReviewRounds: number;
  nextDueDate: string | null;
  firstFailedDate: string | null;
  deferredToTailDate?: string | null;
  deferredAt?: string | Date | null;
}

const TASK_PROGRESS_COLUMNS = `
  id, account_id, task_group_id, task_id, current_step_order, status,
  completed_review_rounds, next_due_date, first_failed_date,
  deferred_to_tail_date, deferred_at, created_at, updated_at
`;

export class TaskProgressMapper extends BaseMapper {
  async findByAccountAndTask(
    accountId: string,
    taskId: string,
    client?: DbClient,
  ): Promise<TaskProgressRow | null> {
    return this.queryOne<TaskProgressRow>(
      `SELECT ${TASK_PROGRESS_COLUMNS}
       FROM vipaa.task_progress
       WHERE account_id = $1 AND task_id = $2`,
      [accountId, taskId],
      client,
    );
  }

  async findByAccountAndTaskForUpdate(
    accountId: string,
    taskId: string,
    client?: DbClient,
  ): Promise<TaskProgressRow | null> {
    return this.queryOne<TaskProgressRow>(
      `SELECT ${TASK_PROGRESS_COLUMNS}
       FROM vipaa.task_progress
       WHERE account_id = $1 AND task_id = $2
       FOR UPDATE`,
      [accountId, taskId],
      client,
    );
  }

  async listByAccount(
    accountId: string,
    client?: DbClient,
  ): Promise<TaskProgressRow[]> {
    return this.queryRows<TaskProgressRow>(
      `SELECT ${TASK_PROGRESS_COLUMNS}
       FROM vipaa.task_progress
       WHERE account_id = $1`,
      [accountId],
      client,
    );
  }

  async upsertProgress(
    input: UpsertTaskProgressInput,
    client?: DbClient,
  ): Promise<TaskProgressRow> {
    const row = await this.queryOne<TaskProgressRow>(
      `INSERT INTO vipaa.task_progress (
         id, account_id, task_group_id, task_id, current_step_order, status,
         completed_review_rounds, next_due_date, first_failed_date,
         deferred_to_tail_date, deferred_at, updated_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::date, $9::date, $10::date, $11::timestamptz, NOW())
       ON CONFLICT (account_id, task_id) DO UPDATE SET
         current_step_order = EXCLUDED.current_step_order,
         status = EXCLUDED.status,
         completed_review_rounds = EXCLUDED.completed_review_rounds,
         next_due_date = EXCLUDED.next_due_date,
         first_failed_date = EXCLUDED.first_failed_date,
         deferred_to_tail_date = EXCLUDED.deferred_to_tail_date,
         deferred_at = EXCLUDED.deferred_at,
         updated_at = NOW()
       RETURNING ${TASK_PROGRESS_COLUMNS}`,
      [
        input.id,
        input.accountId,
        input.taskGroupId,
        input.taskId,
        input.currentStepOrder,
        input.status,
        input.completedReviewRounds,
        input.nextDueDate,
        input.firstFailedDate,
        input.deferredToTailDate ?? null,
        input.deferredAt ?? null,
      ],
      client,
    );
    if (!row) {
      throw new Error('TASK_PROGRESS_UPSERT_FAILED');
    }
    return row;
  }

  async setDeferredToTail(
    accountId: string,
    taskId: string,
    deferredToTailDate: string,
    deferredAt: string | Date,
    client?: DbClient,
  ): Promise<TaskProgressRow | null> {
    return this.queryOne<TaskProgressRow>(
      `UPDATE vipaa.task_progress
       SET deferred_to_tail_date = $3::date,
           deferred_at = $4::timestamptz,
           updated_at = NOW()
       WHERE account_id = $1 AND task_id = $2
       RETURNING ${TASK_PROGRESS_COLUMNS}`,
      [accountId, taskId, deferredToTailDate, deferredAt],
      client,
    );
  }

  async clearDeferredToTail(
    accountId: string,
    taskId: string,
    client?: DbClient,
  ): Promise<TaskProgressRow | null> {
    return this.queryOne<TaskProgressRow>(
      `UPDATE vipaa.task_progress
       SET deferred_to_tail_date = NULL,
           deferred_at = NULL,
           updated_at = NOW()
       WHERE account_id = $1 AND task_id = $2
       RETURNING ${TASK_PROGRESS_COLUMNS}`,
      [accountId, taskId],
      client,
    );
  }

  async listDueReviews(
    accountId: string,
    todayBeijingDate: string,
    limit: number,
    client?: DbClient,
  ): Promise<TaskProgressRow[]> {
    return this.queryRows<TaskProgressRow>(
      `SELECT
         tp.id, tp.account_id, tp.task_group_id, tp.task_id, tp.current_step_order,
         tp.status, tp.completed_review_rounds, tp.next_due_date, tp.first_failed_date,
         tp.deferred_to_tail_date, tp.deferred_at, tp.created_at, tp.updated_at
       FROM vipaa.task_progress tp
       INNER JOIN vipaa.tasks t
         ON t.id = tp.task_id
       INNER JOIN vipaa.subscriptions s
         ON s.account_id = tp.account_id
        AND s.task_group_id = tp.task_group_id
       WHERE tp.account_id = $1
         AND tp.status = 'LEARNING'
         AND tp.next_due_date IS NOT NULL
         AND tp.next_due_date <= $2::date
         AND t.status = 'ACTIVE'
         AND s.status = 'SUBSCRIBED'
       ORDER BY tp.next_due_date DESC, tp.updated_at ASC, tp.id ASC
       LIMIT $3`,
      [accountId, todayBeijingDate, limit],
      client,
    );
  }

  async countMasteredActiveByGroup(
    accountId: string,
    taskGroupId: string,
    client?: DbClient,
  ): Promise<number> {
    const row = await this.queryOne<{ total: string | number }>(
      `SELECT COUNT(*)::int AS total
       FROM vipaa.task_progress tp
       INNER JOIN vipaa.tasks t
         ON t.id = tp.task_id
       WHERE tp.account_id = $1
         AND tp.task_group_id = $2
         AND tp.status = 'MASTERED'
         AND t.status = 'ACTIVE'`,
      [accountId, taskGroupId],
      client,
    );
    return Number(row?.total ?? 0);
  }

  async deleteByGroup(taskGroupId: string, client?: DbClient): Promise<number> {
    return this.execute(
      `DELETE FROM vipaa.task_progress
       WHERE task_group_id = $1
       RETURNING 1`,
      [taskGroupId],
      client,
    );
  }
}
