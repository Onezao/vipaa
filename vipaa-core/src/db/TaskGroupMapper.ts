/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { generateShortUuid, type DatabaseService } from '@topeetop/shared-core';
import type {
  TakedownReason,
  TaskGroupCategory,
  TaskGroupRow,
  TaskGroupStatus,
  TaskGroupVisibility,
} from '../types/index.js';
import { BaseMapper, type DbClient } from './BaseMapper.js';

export interface CreateTaskGroupInput {
  id?: string;
  creatorAccountId: string;
  title: string;
  category: TaskGroupCategory;
  subCategory?: string | null;
  subject?: string | null;
  groupType?: string | null;
  visibility?: TaskGroupVisibility;
  minReviewRounds?: number;
  stepTemplateKey?: string;
  status?: TaskGroupStatus;
  takedownReason?: TakedownReason | null;
  isOfficialStarter?: boolean;
}

export interface UpdateTaskGroupMetaInput {
  title?: string;
  subject?: string;
  minReviewRounds?: number;
}

export class TaskGroupMapper extends BaseMapper {
  constructor(db?: DatabaseService) {
    super(db);
  }

  async findById(id: string, client?: DbClient): Promise<TaskGroupRow | null> {
    return this.queryOne<TaskGroupRow>(
      `SELECT *
       FROM vipaa.task_groups
       WHERE id = $1`,
      [id],
      client,
    );
  }

  async findByIdForUpdate(id: string, client?: DbClient): Promise<TaskGroupRow | null> {
    return this.queryOne<TaskGroupRow>(
      `SELECT *
       FROM vipaa.task_groups
       WHERE id = $1
       FOR UPDATE`,
      [id],
      client,
    );
  }

  async findByIdAndCreator(
    id: string,
    creatorAccountId: string,
    client?: DbClient,
  ): Promise<TaskGroupRow | null> {
    return this.queryOne<TaskGroupRow>(
      `SELECT *
       FROM vipaa.task_groups
       WHERE id = $1 AND creator_account_id = $2`,
      [id, creatorAccountId],
      client,
    );
  }

  async listByCreator(
    creatorAccountId: string,
    status?: TaskGroupStatus,
    client?: DbClient,
  ): Promise<TaskGroupRow[]> {
    if (status) {
      return this.queryRows<TaskGroupRow>(
        `SELECT *
         FROM vipaa.task_groups
         WHERE creator_account_id = $1 AND status = $2
         ORDER BY updated_at DESC, id DESC`,
        [creatorAccountId, status],
        client,
      );
    }

    return this.queryRows<TaskGroupRow>(
      `SELECT *
       FROM vipaa.task_groups
       WHERE creator_account_id = $1
       ORDER BY updated_at DESC, id DESC`,
      [creatorAccountId],
      client,
    );
  }

  async countNonDeletedByCreator(creatorAccountId: string, client?: DbClient): Promise<number> {
    const row = await this.queryOne<{ total: number }>(
      `SELECT COUNT(*)::int AS total
       FROM vipaa.task_groups
       WHERE creator_account_id = $1`,
      [creatorAccountId],
      client,
    );
    return Number(row?.total ?? 0);
  }

  async listOfficialStarterGroups(client?: DbClient): Promise<TaskGroupRow[]> {
    return this.queryRows<TaskGroupRow>(
      `SELECT *
       FROM vipaa.task_groups
       WHERE is_official_starter = TRUE AND status = 'PUBLISHED'
       ORDER BY created_at ASC, id ASC`,
      [],
      client,
    );
  }

  async listOfficialStarterGroupsForManagement(client?: DbClient): Promise<TaskGroupRow[]> {
    return this.queryRows<TaskGroupRow>(
      `SELECT *
       FROM vipaa.task_groups
       WHERE is_official_starter = TRUE
       ORDER BY created_at ASC, id ASC`,
      [],
      client,
    );
  }

  async create(input: CreateTaskGroupInput, client?: DbClient): Promise<TaskGroupRow> {
    const id = input.id ?? generateShortUuid();
    const row = await this.queryOne<TaskGroupRow>(
      `INSERT INTO vipaa.task_groups (
         id,
         creator_account_id,
         title,
         category,
         sub_category,
         subject,
         group_type,
         visibility,
         min_review_rounds,
         step_template_key,
         status,
         takedown_reason,
         is_official_starter
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
       RETURNING *`,
      [
        id,
        input.creatorAccountId,
        input.title,
        input.category,
        input.subCategory ?? null,
        input.subject ?? 'OTHER',
        input.groupType ?? null,
        input.visibility ?? 'PRIVATE',
        input.minReviewRounds ?? 5,
        input.stepTemplateKey ?? 'SINGLE_STEP',
        input.status ?? 'DRAFT',
        input.takedownReason ?? null,
        input.isOfficialStarter ?? false,
      ],
      client,
    );
    if (!row) {
      throw new Error('TASK_GROUP_CREATE_FAILED');
    }
    return row;
  }

  async updateMeta(
    id: string,
    input: UpdateTaskGroupMetaInput,
    client?: DbClient,
  ): Promise<TaskGroupRow | null> {
    return this.queryOne<TaskGroupRow>(
      `UPDATE vipaa.task_groups
       SET title = COALESCE($2, title),
           subject = COALESCE($3, subject),
           min_review_rounds = COALESCE($4, min_review_rounds),
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [id, input.title ?? null, input.subject ?? null, input.minReviewRounds ?? null],
      client,
    );
  }

  async updateStatus(
    id: string,
    status: TaskGroupStatus,
    takedownReason: TakedownReason | null = null,
    client?: DbClient,
  ): Promise<TaskGroupRow | null> {
    return this.queryOne<TaskGroupRow>(
      `UPDATE vipaa.task_groups
       SET status = $2,
           takedown_reason = $3,
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [id, status, takedownReason],
      client,
    );
  }

  async incrementActiveTaskCount(
    id: string,
    delta: number,
    latestTaskAddedAt?: Date | null,
    client?: DbClient,
  ): Promise<TaskGroupRow | null> {
    return this.queryOne<TaskGroupRow>(
      `UPDATE vipaa.task_groups
       SET active_task_count = GREATEST(0, active_task_count + $2),
           latest_task_added_at = COALESCE($3, latest_task_added_at),
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [id, delta, latestTaskAddedAt ?? null],
      client,
    );
  }

  async incrementSubscriberCount(
    id: string,
    delta = 1,
    client?: DbClient,
  ): Promise<TaskGroupRow | null> {
    return this.queryOne<TaskGroupRow>(
      `UPDATE vipaa.task_groups
       SET subscriber_count = GREATEST(0, subscriber_count + $2),
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [id, delta],
      client,
    );
  }

  async deleteByIdAndCreator(
    id: string,
    creatorAccountId: string,
    client?: DbClient,
  ): Promise<boolean> {
    const affected = await this.execute(
      `DELETE FROM vipaa.task_groups
       WHERE id = $1
         AND creator_account_id = $2
         AND (status = 'DRAFT' OR (status = 'PUBLISHED' AND subscriber_count = 0))
       RETURNING 1`,
      [id, creatorAccountId],
      client,
    );
    return affected > 0;
  }
}
