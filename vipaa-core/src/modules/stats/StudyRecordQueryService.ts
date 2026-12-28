/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError } from '@topeetop/shared-core';
import type { AttemptMediaMapper } from '../../db/AttemptMediaMapper.js';
import type {
  AttemptKeysetCursor,
  AttemptRecordMapper,
} from '../../db/AttemptRecordMapper.js';
import type { DbClient } from '../../db/BaseMapper.js';
import type { SubscriptionMapper } from '../../db/SubscriptionMapper.js';
import type { TaskGroupMapper } from '../../db/TaskGroupMapper.js';
import type { TaskMapper } from '../../db/TaskMapper.js';
import type {
  AttemptRecordRow,
  AttemptStatus,
  MediaType,
  PracticeMode,
  QuotaSource,
} from '../../types/index.js';
import {
  addDaysToDateKey,
  getBeijingDate,
  getBeijingDateUtcRange,
} from '../shared/date.utils.js';

export type RecordFilter =
  | 'ALL'
  | 'MISTAKES_DEDUPED'
  | 'FAILED_OR_MISTAKES'
  | 'MANUAL_PASSED'
  | 'SELF_CHECKED';

export type RecordMediaStatus = 'AVAILABLE' | 'EXPIRED' | 'NONE';

export interface MediaReadPresigner {
  presignReadUrl(mediaKey: string, expiresInSec?: number): Promise<string>;
}

export interface StudyRecordQueryServiceDeps {
  attemptRecordMapper: AttemptRecordMapper;
  attemptMediaMapper: AttemptMediaMapper;
  taskMapper: TaskMapper;
  taskGroupMapper: TaskGroupMapper;
  subscriptionMapper: SubscriptionMapper;
  mediaService: MediaReadPresigner;
}

export interface ListRecordsInput {
  accountId: string;
  filter?: RecordFilter;
  date?: string;
  cursor?: string;
  limit?: number;
  now?: Date;
}

export interface RecordListItem {
  attempt_id: string;
  task_id: string;
  task_group_id: string;
  task_group_title: string;
  title: string;
  capability_key: string;
  practice_mode: PracticeMode;
  status: AttemptStatus;
  ai_score: number | null;
  ai_passed: boolean | null;
  has_mistakes: boolean;
  manual_override: boolean;
  is_task_removed: boolean;
  is_group_unsubscribed: boolean;
  created_at: string;
}

export interface ListRecordsResult {
  items: RecordListItem[];
  next_cursor: string | null;
}

export interface GetRecordDetailInput {
  accountId: string;
  attemptId: string;
  now?: Date;
}

export interface RecordMediaUrlItem {
  media_type: MediaType;
  sort_order: number;
  url: string;
}

export interface RecordConsumptionSummary {
  audio_duration_sec: number | null;
  photo_count: number | null;
  quota_source: QuotaSource;
}

export interface RecordDetailResult {
  attempt_id: string;
  task_id: string;
  task_group_id: string;
  task_group_title: string;
  capability_key: string;
  practice_mode: PracticeMode;
  status: AttemptStatus;
  ai_score: number | null;
  ai_passed: boolean | null;
  has_mistakes: boolean;
  manual_override: boolean;
  manual_override_reason: string | null;
  manual_override_at: string | null;
  is_task_removed: boolean;
  is_group_unsubscribed: boolean;
  consumption: RecordConsumptionSummary;
  media_status: RecordMediaStatus;
  media_urls: RecordMediaUrlItem[];
  task_content_snapshot: Record<string, unknown>;
  ai_raw_result: Record<string, unknown> | null;
  created_at: string;
}

const DEFAULT_PAGE_LIMIT = 20;
const MAX_PAGE_LIMIT = 20;
const MISTAKES_WINDOW_DAYS = 90;
const DETAIL_MEDIA_PRESIGN_EXPIRES_SEC = 180;
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;

function toIsoString(value: string | Date): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export function encodeRecordCursor(createdAt: string | Date, id: string): string {
  const payload = `${toIsoString(createdAt)}|${id}`;
  return Buffer.from(payload, 'utf8').toString('base64url');
}

export function decodeRecordCursor(cursor: string): AttemptKeysetCursor {
  if (!cursor || !BASE64URL_PATTERN.test(cursor)) {
    throw new ApiError('Invalid pagination cursor', 400, 'INVALID_CURSOR');
  }

  const decoded = Buffer.from(cursor, 'base64url').toString('utf8');
  const separatorIndex = decoded.indexOf('|');
  if (separatorIndex <= 0 || separatorIndex === decoded.length - 1) {
    throw new ApiError('Invalid pagination cursor', 400, 'INVALID_CURSOR');
  }

  const createdAt = decoded.slice(0, separatorIndex);
  const id = decoded.slice(separatorIndex + 1);
  if (id.includes('|') || Number.isNaN(Date.parse(createdAt))) {
    throw new ApiError('Invalid pagination cursor', 400, 'INVALID_CURSOR');
  }

  return { createdAt, id };
}

function getSnapshotTitle(snapshot: Record<string, unknown>): string {
  const title = snapshot.title;
  return typeof title === 'string' ? title : '';
}

export class StudyRecordQueryService {
  private readonly attemptRecordMapper: AttemptRecordMapper;
  private readonly attemptMediaMapper: AttemptMediaMapper;
  private readonly taskMapper: TaskMapper;
  private readonly taskGroupMapper: TaskGroupMapper;
  private readonly subscriptionMapper: SubscriptionMapper;
  private readonly mediaService: MediaReadPresigner;

  constructor(deps: StudyRecordQueryServiceDeps) {
    this.attemptRecordMapper = deps.attemptRecordMapper;
    this.attemptMediaMapper = deps.attemptMediaMapper;
    this.taskMapper = deps.taskMapper;
    this.taskGroupMapper = deps.taskGroupMapper;
    this.subscriptionMapper = deps.subscriptionMapper;
    this.mediaService = deps.mediaService;
  }

  async listRecords(
    input: ListRecordsInput,
    client?: DbClient,
  ): Promise<ListRecordsResult> {
    if (!input.accountId || input.accountId.trim().length === 0) {
      throw new ApiError('Account ID is required', 400, 'INVALID_ACCOUNT_ID');
    }

    const filter: RecordFilter = input.filter ?? 'ALL';
    const rawLimit = input.limit ?? DEFAULT_PAGE_LIMIT;
    const limit = Math.max(1, Math.min(MAX_PAGE_LIMIT, Math.floor(rawLimit)));
    const parsedCursor = input.cursor ? decodeRecordCursor(input.cursor) : null;
    const now = input.now ?? new Date();

    let rows: AttemptRecordRow[];

    if (input.date) {
      const { startUtc, endUtc } = getBeijingDateUtcRange(input.date);
      const effectiveFilter =
        filter === 'MISTAKES_DEDUPED' ? 'FAILED_OR_MISTAKES' : filter;
      rows = await this.attemptRecordMapper.listFilteredKeyset(
        {
          accountId: input.accountId,
          filter: effectiveFilter,
          startUtc,
          endUtc,
          cursor: parsedCursor,
          limit,
        },
        client,
      );
    } else if (filter === 'MISTAKES_DEDUPED') {
      const today = getBeijingDate(now);
      const sinceDate = addDaysToDateKey(today, -(MISTAKES_WINDOW_DAYS - 1));
      const { startUtc } = getBeijingDateUtcRange(sinceDate);
      rows = await this.attemptRecordMapper.listDedupedMistakes90d(
        input.accountId,
        startUtc,
        limit,
        client,
      );
    } else if (filter === 'ALL') {
      rows = await this.attemptRecordMapper.listByAccountKeyset(
        input.accountId,
        parsedCursor,
        limit,
        client,
      );
    } else {
      rows = await this.attemptRecordMapper.listFilteredKeyset(
        {
          accountId: input.accountId,
          filter,
          cursor: parsedCursor,
          limit,
        },
        client,
      );
    }

    const uniqueTaskIds = [...new Set(rows.map((row) => row.task_id))];
    const uniqueGroupIds = [...new Set(rows.map((row) => row.task_group_id))];

    const [tasks, taskGroups, subscriptions] = await Promise.all([
      Promise.all(
        uniqueTaskIds.map(async (taskId) => ({
          taskId,
          task: await this.taskMapper.findById(taskId, client),
        })),
      ),
      Promise.all(
        uniqueGroupIds.map(async (groupId) => ({
          groupId,
          group: await this.taskGroupMapper.findById(groupId, client),
        })),
      ),
      Promise.all(
        uniqueGroupIds.map(async (groupId) => ({
          groupId,
          subscription: await this.subscriptionMapper.findByAccountAndGroup(
            input.accountId,
            groupId,
            client,
          ),
        })),
      ),
    ]);

    const taskRemovedMap = new Map(
      tasks.map(({ taskId, task }) => [
        taskId,
        task === null || task.status !== 'ACTIVE',
      ]),
    );
    const groupTitleMap = new Map(
      taskGroups.map(({ groupId, group }) => [groupId, group?.title ?? '']),
    );
    const groupUnsubscribedMap = new Map(
      subscriptions.map(({ groupId, subscription }) => [
        groupId,
        subscription === null || subscription.status !== 'SUBSCRIBED',
      ]),
    );

    const items: RecordListItem[] = rows.map((row) => ({
      attempt_id: row.id,
      task_id: row.task_id,
      task_group_id: row.task_group_id,
      task_group_title: groupTitleMap.get(row.task_group_id) ?? '',
      title: getSnapshotTitle(row.task_content_snapshot),
      capability_key: row.capability_key,
      practice_mode: row.practice_mode,
      status: row.status,
      ai_score: row.ai_score,
      ai_passed: row.ai_passed,
      has_mistakes: row.has_mistakes,
      manual_override: row.manual_override,
      is_task_removed: taskRemovedMap.get(row.task_id) ?? true,
      is_group_unsubscribed: groupUnsubscribedMap.get(row.task_group_id) ?? true,
      created_at: toIsoString(row.created_at),
    }));

    const lastRow = rows[rows.length - 1];
    const nextCursor =
      rows.length === limit && lastRow
        ? encodeRecordCursor(lastRow.created_at, lastRow.id)
        : null;

    return {
      items,
      next_cursor: nextCursor,
    };
  }

  async getRecordDetail(
    input: GetRecordDetailInput,
    client?: DbClient,
  ): Promise<RecordDetailResult> {
    if (!input.accountId || input.accountId.trim().length === 0) {
      throw new ApiError('Account ID is required', 400, 'INVALID_ACCOUNT_ID');
    }
    if (!input.attemptId || input.attemptId.trim().length === 0) {
      throw new ApiError('Attempt ID is required', 400, 'INVALID_ATTEMPT_ID');
    }

    const record = await this.attemptRecordMapper.findByIdAndAccount(
      input.attemptId,
      input.accountId,
      client,
    );
    if (!record) {
      throw new ApiError('Attempt record not found', 404, 'ATTEMPT_NOT_FOUND');
    }

    const now = input.now ?? new Date();
    const [task, taskGroup, subscription, mediaRows] = await Promise.all([
      this.taskMapper.findById(record.task_id, client),
      this.taskGroupMapper.findById(record.task_group_id, client),
      this.subscriptionMapper.findByAccountAndGroup(
        input.accountId,
        record.task_group_id,
        client,
      ),
      this.attemptMediaMapper.listBoundByAttemptAndAccount(
        record.id,
        input.accountId,
        client,
      ),
    ]);

    const isTaskRemoved = task === null || task.status !== 'ACTIVE';
    const isGroupUnsubscribed =
      subscription === null || subscription.status !== 'SUBSCRIBED';

    let mediaStatus: RecordMediaStatus;
    let mediaUrls: RecordMediaUrlItem[];

    if (mediaRows.length === 0) {
      mediaStatus = 'NONE';
      mediaUrls = [];
    } else if (
      mediaRows.some(
        (row) =>
          row.cleaned_at !== null ||
          new Date(row.expires_at).getTime() <= now.getTime(),
      )
    ) {
      mediaStatus = 'EXPIRED';
      mediaUrls = [];
    } else {
      mediaStatus = 'AVAILABLE';
      mediaUrls = await Promise.all(
        mediaRows.map(async (row) => ({
          media_type: row.media_type,
          sort_order: row.sort_order,
          url: await this.mediaService.presignReadUrl(
            row.media_key,
            DETAIL_MEDIA_PRESIGN_EXPIRES_SEC,
          ),
        })),
      );
    }

    return {
      attempt_id: record.id,
      task_id: record.task_id,
      task_group_id: record.task_group_id,
      task_group_title: taskGroup?.title ?? '',
      capability_key: record.capability_key,
      practice_mode: record.practice_mode,
      status: record.status,
      ai_score: record.ai_score,
      ai_passed: record.ai_passed,
      has_mistakes: record.has_mistakes,
      manual_override: record.manual_override,
      manual_override_reason: record.manual_override_reason,
      manual_override_at: record.manual_override_at
        ? toIsoString(record.manual_override_at)
        : null,
      is_task_removed: isTaskRemoved,
      is_group_unsubscribed: isGroupUnsubscribed,
      consumption: {
        audio_duration_sec: record.audio_duration_sec,
        photo_count: record.photo_count,
        quota_source: record.quota_source,
      },
      media_status: mediaStatus,
      media_urls: mediaUrls,
      task_content_snapshot: record.task_content_snapshot,
      ai_raw_result: record.ai_raw_result,
      created_at: toIsoString(record.created_at),
    };
  }
}
