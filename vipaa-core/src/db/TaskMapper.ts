/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { generateShortUuid, type DatabaseService } from '@topeetop/shared-core';
import type { TaskRow, TaskStatus } from '../types/index.js';
import { BaseMapper, type DbClient } from './BaseMapper.js';

const MAX_TASK_BATCH_SIZE = 300;

export interface CreateTaskInput {
  id?: string;
  taskGroupId: string;
  sortOrder?: number;
  title: string;
  estimatedDurationSec?: number | null;
  status?: TaskStatus;
  contentDedupeHash?: string | null;
}

export interface UpdateTaskContentInput {
  title: string;
  estimatedDurationSec?: number | null;
  contentDedupeHash?: string | null;
}

export interface TaskReorderItem {
  id: string;
  sortOrder: number;
}

export class TaskMapper extends BaseMapper {
  constructor(db?: DatabaseService) {
    super(db);
  }

  async findById(id: string, client?: DbClient): Promise<TaskRow | null> {
    return this.queryOne<TaskRow>(
      `SELECT *
       FROM vipaa.tasks
       WHERE id = $1`,
      [id],
      client,
    );
  }

  async findByIdAndGroup(
    id: string,
    taskGroupId: string,
    client?: DbClient,
  ): Promise<TaskRow | null> {
    return this.queryOne<TaskRow>(
      `SELECT *
       FROM vipaa.tasks
       WHERE id = $1 AND task_group_id = $2`,
      [id, taskGroupId],
      client,
    );
  }

  async listActiveByGroup(taskGroupId: string, client?: DbClient): Promise<TaskRow[]> {
    return this.queryRows<TaskRow>(
      `SELECT *
       FROM vipaa.tasks
       WHERE task_group_id = $1 AND status = 'ACTIVE'
       ORDER BY sort_order ASC, id ASC`,
      [taskGroupId],
      client,
    );
  }

  async findActiveDedupeHashesByGroup(taskGroupId: string, client?: DbClient): Promise<string[]> {
    const rows = await this.queryRows<{ content_dedupe_hash: string }>(
      `SELECT content_dedupe_hash
       FROM vipaa.tasks
       WHERE task_group_id = $1
         AND status = 'ACTIVE'
         AND content_dedupe_hash IS NOT NULL`,
      [taskGroupId],
      client,
    );
    return rows.map((row) => row.content_dedupe_hash);
  }

  async create(input: CreateTaskInput, client?: DbClient): Promise<TaskRow> {
    const id = input.id ?? generateShortUuid();
    const row = await this.queryOne<TaskRow>(
      `INSERT INTO vipaa.tasks (
         id,
         task_group_id,
         sort_order,
         title,
         estimated_duration_sec,
         status,
         content_dedupe_hash
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING *`,
      [
        id,
        input.taskGroupId,
        input.sortOrder ?? 0,
        input.title,
        input.estimatedDurationSec ?? null,
        input.status ?? 'ACTIVE',
        input.contentDedupeHash ?? null,
      ],
      client,
    );
    if (!row) {
      throw new Error('TASK_CREATE_FAILED');
    }
    return row;
  }

  async createBatch(inputs: CreateTaskInput[], client?: DbClient): Promise<TaskRow[]> {
    if (inputs.length === 0) {
      return [];
    }
    if (inputs.length > MAX_TASK_BATCH_SIZE) {
      throw new Error('TASK_BATCH_LIMIT_EXCEEDED');
    }

    const params: unknown[] = [];
    const valueTuples: string[] = [];

    for (const input of inputs) {
      const base = params.length;
      params.push(
        input.id ?? generateShortUuid(),
        input.taskGroupId,
        input.sortOrder ?? 0,
        input.title,
        input.estimatedDurationSec ?? null,
        input.status ?? 'ACTIVE',
        input.contentDedupeHash ?? null,
      );
      valueTuples.push(
        `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7})`,
      );
    }

    return this.queryRows<TaskRow>(
      `INSERT INTO vipaa.tasks (
         id,
         task_group_id,
         sort_order,
         title,
         estimated_duration_sec,
         status,
         content_dedupe_hash
       )
       VALUES ${valueTuples.join(', ')}
       RETURNING *`,
      params,
      client,
    );
  }

  async updateContentAndHash(
    id: string,
    taskGroupId: string,
    input: UpdateTaskContentInput,
    client?: DbClient,
  ): Promise<TaskRow | null> {
    return this.queryOne<TaskRow>(
      `UPDATE vipaa.tasks
       SET title = $3,
           estimated_duration_sec = $4,
           content_dedupe_hash = $5,
           updated_at = NOW()
       WHERE id = $1 AND task_group_id = $2
       RETURNING *`,
      [
        id,
        taskGroupId,
        input.title,
        input.estimatedDurationSec ?? null,
        input.contentDedupeHash ?? null,
      ],
      client,
    );
  }

  async reorderBatch(
    taskGroupId: string,
    items: TaskReorderItem[],
    client?: DbClient,
  ): Promise<number> {
    if (items.length === 0) {
      return 0;
    }

    const ids = items.map((item) => item.id);
    const sortOrders = items.map((item) => item.sortOrder);

    return this.execute(
      `UPDATE vipaa.tasks AS task_row
       SET sort_order = ordered.sort_order,
           updated_at = NOW()
       FROM unnest($2::varchar[], $3::int[]) AS ordered(id, sort_order)
       WHERE task_row.task_group_id = $1
         AND task_row.id = ordered.id
         AND task_row.status = 'ACTIVE'
       RETURNING 1`,
      [taskGroupId, ids, sortOrders],
      client,
    );
  }

  async softRemove(id: string, taskGroupId: string, client?: DbClient): Promise<TaskRow | null> {
    return this.queryOne<TaskRow>(
      `UPDATE vipaa.tasks
       SET status = 'REMOVED',
           removed_at = NOW(),
           updated_at = NOW()
       WHERE id = $1 AND task_group_id = $2 AND status = 'ACTIVE'
       RETURNING *`,
      [id, taskGroupId],
      client,
    );
  }

  async deleteById(id: string, taskGroupId?: string, client?: DbClient): Promise<boolean> {
    if (taskGroupId) {
      const affected = await this.execute(
        `DELETE FROM vipaa.tasks
         WHERE id = $1 AND task_group_id = $2
         RETURNING 1`,
        [id, taskGroupId],
        client,
      );
      return affected > 0;
    }

    const affected = await this.execute(
      `DELETE FROM vipaa.tasks
       WHERE id = $1
       RETURNING 1`,
      [id],
      client,
    );
    return affected > 0;
  }

  async deleteByGroup(taskGroupId: string, client?: DbClient): Promise<number> {
    return this.execute(
      `DELETE FROM vipaa.tasks
       WHERE task_group_id = $1
       RETURNING 1`,
      [taskGroupId],
      client,
    );
  }
}
