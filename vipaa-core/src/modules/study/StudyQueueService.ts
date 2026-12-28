/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import {
  ApiError,
  generateShortUuid,
  type DatabaseService,
} from '@topeetop/shared-core';
import type { DbClient } from '../../db/BaseMapper.js';
import type { ComplianceAuditLogMapper } from '../../db/ComplianceAuditLogMapper.js';
import type { DailyStudyStatMapper } from '../../db/DailyStudyStatMapper.js';
import type { SubscriptionMapper } from '../../db/SubscriptionMapper.js';
import type { TaskGroupMapper } from '../../db/TaskGroupMapper.js';
import type { TaskMapper } from '../../db/TaskMapper.js';
import type { TaskProgressMapper } from '../../db/TaskProgressMapper.js';
import type { UserProfileMapper } from '../../db/UserProfileMapper.js';
import type {
  TaskGroupCategory,
  TaskProgressRow,
  UserProfileRow,
} from '../../types/index.js';
import { getBeijingDate } from '../shared/date.utils.js';

export const DEFAULT_DAILY_NEW_LIMIT = 2;
export const DEFAULT_DAILY_REVIEW_LIMIT = 5;
export const MIN_DAILY_NEW_LIMIT = 1;
export const MAX_DAILY_NEW_LIMIT = 30;
export const MIN_DAILY_REVIEW_LIMIT = 5;
export const MAX_DAILY_REVIEW_LIMIT = 100;
export const EXTRA_BATCH_SIZE = 5;

export interface StudyQueueItem {
  taskId: string;
  taskGroupId: string;
  taskGroupTitle: string;
  category: TaskGroupCategory;
  title: string;
  sortOrder: number;
  bucket: 'REVIEW' | 'NEW';
  completedReviewRounds: number;
  nextDueDate: string | null;
  isPinned: boolean;
  isDeferredToTail: boolean;
}

export interface DueReviewCandidate extends StudyQueueItem {
  pinnedAtMs: number;
  subscriptionCreatedAtMs: number;
  deferredToTailDate: string | null;
  deferredAtMs: number;
}

export interface UnstartedTaskCandidate extends StudyQueueItem {
  deferredToTailDate: string | null;
  deferredAtMs: number;
}

export interface GroupedUnstartedTasks {
  taskGroupId: string;
  isPinned: boolean;
  pinnedAtMs: number;
  subscriptionCreatedAtMs: number;
  tasks: UnstartedTaskCandidate[];
}

export interface ExtraBatchSlotInput {
  reviewLimit: number;
  newLimit: number;
  doneReview: number;
  doneNew: number;
  extraReviewSlots: number;
  extraNewSlots: number;
  remainingDueReviews: number;
  remainingUnstartedNew: number;
  batchSize?: number;
}

export interface ExtraBatchSlotResult {
  addReview: number;
  addNew: number;
  newExtraReviewSlots: number;
  newExtraNewSlots: number;
  deltaReviewSlots: number;
  deltaNewSlots: number;
}

export interface TodayQueueResult {
  studyDate: string;
  reviewItems: StudyQueueItem[];
  newItems: StudyQueueItem[];
  completedCount: number;
  totalCount: number;
  overflowReviewCount: number;
  canExtraBatch: boolean;
  allPlannedCleared: boolean;
  effectiveStudySec: number;
  dailyNewLimit: number;
  dailyReviewLimit: number;
  extraReviewSlots: number;
  extraNewSlots: number;
  totalDueReviewCount: number;
  totalUnstartedNewCount: number;
}

export interface RequestExtraBatchResult extends TodayQueueResult {
  addedReviewCount: number;
  addedNewCount: number;
}

export interface UpdateStudySettingsServiceInput {
  accountId: string;
  dailyNewLimit: number;
  dailyReviewLimit: number;
  fuzzyPinyinEnabled?: boolean;
}

export interface StudyQueueServiceDeps {
  db: Pick<DatabaseService, 'executeTx'>;
  userProfileMapper: UserProfileMapper;
  subscriptionMapper: SubscriptionMapper;
  taskGroupMapper: TaskGroupMapper;
  taskMapper: TaskMapper;
  taskProgressMapper: TaskProgressMapper;
  dailyStudyStatMapper: DailyStudyStatMapper;
  complianceAuditLogMapper: ComplianceAuditLogMapper;
}

function toTimestampMs(value: Date | string | null | undefined): number {
  if (!value) {
    return Number.MAX_SAFE_INTEGER;
  }
  const ms = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(ms) ? ms : Number.MAX_SAFE_INTEGER;
}

function stripCandidateFields(
  item: DueReviewCandidate | UnstartedTaskCandidate,
): StudyQueueItem {
  return {
    taskId: item.taskId,
    taskGroupId: item.taskGroupId,
    taskGroupTitle: item.taskGroupTitle,
    category: item.category,
    title: item.title,
    sortOrder: item.sortOrder,
    bucket: item.bucket,
    completedReviewRounds: item.completedReviewRounds,
    nextDueDate: item.nextDueDate,
    isPinned: item.isPinned,
    isDeferredToTail: item.isDeferredToTail,
  };
}

function reorderDeferredToTail<
  T extends { taskId: string; deferredToTailDate: string | null; deferredAtMs: number },
>(items: T[], today: string): T[] {
  const normal: T[] = [];
  const deferred: T[] = [];
  for (const item of items) {
    if (item.deferredToTailDate === today) {
      deferred.push(item);
    } else {
      normal.push(item);
    }
  }
  deferred.sort((a, b) => {
    if (a.deferredAtMs !== b.deferredAtMs) {
      return a.deferredAtMs - b.deferredAtMs;
    }
    return a.taskId.localeCompare(b.taskId);
  });
  return [...normal, ...deferred];
}

export function sortAndTruncateDueReviews(
  candidates: DueReviewCandidate[],
  remReview: number,
  today: string,
): DueReviewCandidate[] {
  const safeLimit = Math.max(0, remReview);
  if (safeLimit === 0 || candidates.length === 0) {
    return [];
  }

  const sorted = [...candidates].sort((a, b) => {
    if (a.isPinned !== b.isPinned) {
      return a.isPinned ? -1 : 1;
    }
    if (a.pinnedAtMs !== b.pinnedAtMs) {
      return a.pinnedAtMs - b.pinnedAtMs;
    }
    const dueA = a.nextDueDate ?? '';
    const dueB = b.nextDueDate ?? '';
    // Shortest overdue first: next_due_date DESC
    if (dueA !== dueB) {
      return dueB.localeCompare(dueA);
    }
    if (a.subscriptionCreatedAtMs !== b.subscriptionCreatedAtMs) {
      return a.subscriptionCreatedAtMs - b.subscriptionCreatedAtMs;
    }
    if (a.sortOrder !== b.sortOrder) {
      return a.sortOrder - b.sortOrder;
    }
    return a.taskId.localeCompare(b.taskId);
  });

  const windowSlice = sorted.slice(0, safeLimit);
  return reorderDeferredToTail(windowSlice, today);
}

function roundRobinPick(
  groups: GroupedUnstartedTasks[],
  limit: number,
): UnstartedTaskCandidate[] {
  if (limit <= 0 || groups.length === 0) {
    return [];
  }

  const picked: UnstartedTaskCandidate[] = [];
  const cursors = groups.map(() => 0);
  // Each group uses dynamic limit = remNew (never a small hardcoded constant)
  const pools = groups.map((group) => group.tasks.slice(0, limit));

  let progressed = true;
  while (picked.length < limit && progressed) {
    progressed = false;
    for (let i = 0; i < pools.length && picked.length < limit; i += 1) {
      const idx = cursors[i];
      if (idx < pools[i].length) {
        picked.push(pools[i][idx]);
        cursors[i] = idx + 1;
        progressed = true;
      }
    }
  }

  return picked;
}

export function selectAndOrderNewTasks(
  groups: GroupedUnstartedTasks[],
  remNew: number,
  today: string,
): UnstartedTaskCandidate[] {
  const safeLimit = Math.max(0, remNew);
  if (safeLimit === 0 || groups.length === 0) {
    return [];
  }

  const pinnedGroups = groups
    .filter((group) => group.isPinned && group.tasks.length > 0)
    .sort((a, b) => {
      if (a.pinnedAtMs !== b.pinnedAtMs) {
        return a.pinnedAtMs - b.pinnedAtMs;
      }
      if (a.subscriptionCreatedAtMs !== b.subscriptionCreatedAtMs) {
        return a.subscriptionCreatedAtMs - b.subscriptionCreatedAtMs;
      }
      return a.taskGroupId.localeCompare(b.taskGroupId);
    });

  const regularGroups = groups
    .filter((group) => !group.isPinned && group.tasks.length > 0)
    .sort((a, b) => {
      if (a.subscriptionCreatedAtMs !== b.subscriptionCreatedAtMs) {
        return a.subscriptionCreatedAtMs - b.subscriptionCreatedAtMs;
      }
      return a.taskGroupId.localeCompare(b.taskGroupId);
    });

  const fromPinned = roundRobinPick(pinnedGroups, safeLimit);
  const remainingSlots = safeLimit - fromPinned.length;
  const fromRegular =
    remainingSlots > 0 ? roundRobinPick(regularGroups, remainingSlots) : [];

  return reorderDeferredToTail([...fromPinned, ...fromRegular], today);
}

export function computeExtraBatchSlots(
  input: ExtraBatchSlotInput,
): ExtraBatchSlotResult {
  const batchSize = input.batchSize ?? EXTRA_BATCH_SIZE;
  const addReview = Math.min(batchSize, Math.max(0, input.remainingDueReviews));
  const addNew = Math.min(
    batchSize - addReview,
    Math.max(0, input.remainingUnstartedNew),
  );

  // Over-completion flattening formula: ensures extra batch always unlocks addReview + addNew visible items
  const newExtraReviewSlots =
    Math.max(input.extraReviewSlots, input.doneReview - input.reviewLimit) +
    addReview;
  const newExtraNewSlots =
    Math.max(input.extraNewSlots, input.doneNew - input.newLimit) + addNew;

  return {
    addReview,
    addNew,
    newExtraReviewSlots,
    newExtraNewSlots,
    deltaReviewSlots: newExtraReviewSlots - input.extraReviewSlots,
    deltaNewSlots: newExtraNewSlots - input.extraNewSlots,
  };
}

export class StudyQueueService {
  private readonly db: Pick<DatabaseService, 'executeTx'>;
  private readonly userProfileMapper: UserProfileMapper;
  private readonly subscriptionMapper: SubscriptionMapper;
  private readonly taskGroupMapper: TaskGroupMapper;
  private readonly taskMapper: TaskMapper;
  private readonly taskProgressMapper: TaskProgressMapper;
  private readonly dailyStudyStatMapper: DailyStudyStatMapper;
  private readonly complianceAuditLogMapper: ComplianceAuditLogMapper;

  constructor(deps: StudyQueueServiceDeps) {
    this.db = deps.db;
    this.userProfileMapper = deps.userProfileMapper;
    this.subscriptionMapper = deps.subscriptionMapper;
    this.taskGroupMapper = deps.taskGroupMapper;
    this.taskMapper = deps.taskMapper;
    this.taskProgressMapper = deps.taskProgressMapper;
    this.dailyStudyStatMapper = deps.dailyStudyStatMapper;
    this.complianceAuditLogMapper = deps.complianceAuditLogMapper;
  }

  async buildTodayQueue(
    input: { accountId: string; now?: Date },
    client?: DbClient,
  ): Promise<TodayQueueResult> {
    const now = input.now ?? new Date();
    const today = getBeijingDate(now);

    const [profile, stat, subscriptions, progressRows] = await Promise.all([
      this.userProfileMapper.findByAccountId(input.accountId, client),
      this.dailyStudyStatMapper.findByAccountAndDate(
        input.accountId,
        today,
        client,
      ),
      // Never filter task_groups.status = 'PUBLISHED': archived/taken-down groups stay active for subscribers
      this.subscriptionMapper.listByAccount(
        input.accountId,
        'SUBSCRIBED',
        client,
      ),
      this.taskProgressMapper.listByAccount(input.accountId, client),
    ]);

    const dailyNewLimit = profile?.daily_new_limit ?? DEFAULT_DAILY_NEW_LIMIT;
    const dailyReviewLimit =
      profile?.daily_review_limit ?? DEFAULT_DAILY_REVIEW_LIMIT;
    const doneTotal = stat?.planned_completed_count ?? 0;
    const doneReview = stat?.planned_review_completed_count ?? 0;
    const doneNew = stat?.planned_new_completed_count ?? 0;
    const extraReviewSlots = stat?.extra_review_slots ?? 0;
    const extraNewSlots = stat?.extra_new_slots ?? 0;
    const allPlannedCleared = stat?.all_planned_cleared ?? false;
    const effectiveStudySec = stat?.effective_study_sec ?? 0;

    const progressByTaskId = new Map<string, TaskProgressRow>();
    for (const row of progressRows) {
      progressByTaskId.set(row.task_id, row);
    }

    const dueReviewCandidates: DueReviewCandidate[] = [];
    const groupedUnstarted: GroupedUnstartedTasks[] = [];
    let totalUnstartedNewCount = 0;

    for (const sub of subscriptions) {
      const [group, activeTasks] = await Promise.all([
        this.taskGroupMapper.findById(sub.task_group_id, client),
        this.taskMapper.listActiveByGroup(sub.task_group_id, client),
      ]);
      if (!group || activeTasks.length === 0) {
        continue;
      }

      const pinnedAtMs = toTimestampMs(sub.pinned_at);
      const subscriptionCreatedAtMs = toTimestampMs(sub.created_at);
      const unstartedInGroup: UnstartedTaskCandidate[] = [];

      for (const task of activeTasks) {
        const progress = progressByTaskId.get(task.id);
        const isDeferredToTail = progress?.deferred_to_tail_date === today;
        const deferredAtMs = toTimestampMs(progress?.deferred_at);

        if (
          progress &&
          progress.status === 'LEARNING' &&
          progress.next_due_date !== null &&
          progress.next_due_date <= today
        ) {
          dueReviewCandidates.push({
            taskId: task.id,
            taskGroupId: group.id,
            taskGroupTitle: group.title,
            category: group.category,
            title: task.title,
            sortOrder: task.sort_order,
            bucket: 'REVIEW',
            completedReviewRounds: progress.completed_review_rounds,
            nextDueDate: progress.next_due_date,
            isPinned: sub.is_pinned,
            isDeferredToTail,
            pinnedAtMs,
            subscriptionCreatedAtMs,
            deferredToTailDate: progress.deferred_to_tail_date,
            deferredAtMs,
          });
          continue;
        }

        if (!progress || progress.status === 'UNSTARTED') {
          unstartedInGroup.push({
            taskId: task.id,
            taskGroupId: group.id,
            taskGroupTitle: group.title,
            category: group.category,
            title: task.title,
            sortOrder: task.sort_order,
            bucket: 'NEW',
            completedReviewRounds: 0,
            nextDueDate: null,
            isPinned: sub.is_pinned,
            isDeferredToTail,
            deferredToTailDate: progress?.deferred_to_tail_date ?? null,
            deferredAtMs,
          });
        }
      }

      if (unstartedInGroup.length > 0) {
        unstartedInGroup.sort((a, b) => {
          if (a.sortOrder !== b.sortOrder) {
            return a.sortOrder - b.sortOrder;
          }
          return a.taskId.localeCompare(b.taskId);
        });
        totalUnstartedNewCount += unstartedInGroup.length;
        groupedUnstarted.push({
          taskGroupId: group.id,
          isPinned: sub.is_pinned,
          pinnedAtMs,
          subscriptionCreatedAtMs,
          tasks: unstartedInGroup,
        });
      }
    }

    const remReview = Math.max(
      0,
      dailyReviewLimit + extraReviewSlots - doneReview,
    );
    const remNew = Math.max(0, dailyNewLimit + extraNewSlots - doneNew);

    const selectedReviews = sortAndTruncateDueReviews(
      dueReviewCandidates,
      remReview,
      today,
    );
    const selectedNew = selectAndOrderNewTasks(groupedUnstarted, remNew, today);

    const totalDueReviewCount = dueReviewCandidates.length;
    const overflowReviewCount = Math.max(
      0,
      totalDueReviewCount - selectedReviews.length,
    );
    const totalCount = doneTotal + selectedReviews.length + selectedNew.length;
    const hasMoreAvailable =
      overflowReviewCount > 0 || totalUnstartedNewCount - selectedNew.length > 0;
    const canExtraBatch =
      selectedReviews.length === 0 &&
      selectedNew.length === 0 &&
      hasMoreAvailable;

    return {
      studyDate: today,
      reviewItems: selectedReviews.map(stripCandidateFields),
      newItems: selectedNew.map(stripCandidateFields),
      completedCount: doneTotal,
      totalCount,
      overflowReviewCount,
      canExtraBatch,
      allPlannedCleared,
      effectiveStudySec,
      dailyNewLimit,
      dailyReviewLimit,
      extraReviewSlots,
      extraNewSlots,
      totalDueReviewCount,
      totalUnstartedNewCount,
    };
  }

  async requestExtraBatch(input: {
    accountId: string;
    now?: Date;
  }): Promise<RequestExtraBatchResult> {
    const now = input.now ?? new Date();
    const today = getBeijingDate(now);

    return this.db.executeTx(async (client) => {
      const stat = await this.dailyStudyStatMapper.findByAccountAndDateForUpdate(
        input.accountId,
        today,
        client,
      );

      const currentQueue = await this.buildTodayQueue(
        { accountId: input.accountId, now },
        client,
      );

      // Idempotent guard: if remaining queue is already non-empty, return as-is
      if (
        currentQueue.reviewItems.length > 0 ||
        currentQueue.newItems.length > 0
      ) {
        return {
          ...currentQueue,
          addedReviewCount: 0,
          addedNewCount: 0,
        };
      }

      const slots = computeExtraBatchSlots({
        reviewLimit: currentQueue.dailyReviewLimit,
        newLimit: currentQueue.dailyNewLimit,
        doneReview: stat?.planned_review_completed_count ?? 0,
        doneNew: stat?.planned_new_completed_count ?? 0,
        extraReviewSlots: stat?.extra_review_slots ?? 0,
        extraNewSlots: stat?.extra_new_slots ?? 0,
        remainingDueReviews: currentQueue.totalDueReviewCount,
        remainingUnstartedNew: currentQueue.totalUnstartedNewCount,
      });

      if (slots.deltaReviewSlots === 0 && slots.deltaNewSlots === 0) {
        return {
          ...currentQueue,
          addedReviewCount: 0,
          addedNewCount: 0,
        };
      }

      await this.dailyStudyStatMapper.addExtraSlots(
        stat?.id ?? generateShortUuid(),
        input.accountId,
        today,
        slots.deltaReviewSlots,
        slots.deltaNewSlots,
        client,
      );

      const refreshedQueue = await this.buildTodayQueue(
        { accountId: input.accountId, now },
        client,
      );

      return {
        ...refreshedQueue,
        addedReviewCount: slots.addReview,
        addedNewCount: slots.addNew,
      };
    });
  }

  async updateStudySettings(
    input: UpdateStudySettingsServiceInput,
    client?: DbClient,
  ): Promise<UserProfileRow> {
    if (
      !Number.isInteger(input.dailyNewLimit) ||
      input.dailyNewLimit < MIN_DAILY_NEW_LIMIT ||
      input.dailyNewLimit > MAX_DAILY_NEW_LIMIT
    ) {
      throw new ApiError(
        'Daily new task limit must be an integer between 1 and 30',
        400,
        'INVALID_DAILY_NEW_LIMIT',
      );
    }

    if (
      !Number.isInteger(input.dailyReviewLimit) ||
      input.dailyReviewLimit < MIN_DAILY_REVIEW_LIMIT ||
      input.dailyReviewLimit > MAX_DAILY_REVIEW_LIMIT
    ) {
      throw new ApiError(
        'Daily review limit must be an integer between 5 and 100',
        400,
        'INVALID_DAILY_REVIEW_LIMIT',
      );
    }

    const updated = await this.userProfileMapper.updateStudySettings(
      input.accountId,
      {
        dailyNewLimit: input.dailyNewLimit,
        dailyReviewLimit: input.dailyReviewLimit,
        ...(input.fuzzyPinyinEnabled !== undefined
          ? { fuzzyPinyinEnabled: input.fuzzyPinyinEnabled }
          : {}),
      },
      client,
    );

    if (!updated) {
      throw new ApiError('Account not found', 404, 'ACCOUNT_NOT_FOUND');
    }

    await this.complianceAuditLogMapper.insert(
      {
        accountId: input.accountId,
        actorId: input.accountId,
        eventType: 'STUDY_SETTINGS_UPDATED',
        payload: {
          daily_new_limit: input.dailyNewLimit,
          daily_review_limit: input.dailyReviewLimit,
          ...(input.fuzzyPinyinEnabled !== undefined
            ? { fuzzy_pinyin_enabled: input.fuzzyPinyinEnabled }
            : {}),
        },
      },
      client,
    );

    return updated;
  }
}
