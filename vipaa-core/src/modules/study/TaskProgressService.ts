/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import {
  ApiError,
  generateShortUuid,
  type DatabaseService,
} from '@topeetop/shared-core';
import type { AttemptRecordMapper } from '../../db/AttemptRecordMapper.js';
import type { DbClient } from '../../db/BaseMapper.js';
import type { ComplianceAuditLogMapper } from '../../db/ComplianceAuditLogMapper.js';
import type { SubscriptionMapper } from '../../db/SubscriptionMapper.js';
import type { TaskGroupMapper } from '../../db/TaskGroupMapper.js';
import type { TaskMapper } from '../../db/TaskMapper.js';
import type { TaskProgressMapper } from '../../db/TaskProgressMapper.js';
import type {
  HeatmapLevel,
  TaskGroupCategory,
  TaskProgressRow,
} from '../../types/index.js';
import {
  addDaysToDateKey,
  getBeijingDate,
  getBeijingDateUtcRange,
} from '../shared/date.utils.js';

export const REVIEW_INTERVAL_DAYS = [1, 3, 10, 30, 60] as const;

export function computeHeatmapLevel(
  effectiveStudySec: number,
  allPlannedCleared: boolean,
): HeatmapLevel {
  if (effectiveStudySec > 900) {
    return 3;
  }
  if (effectiveStudySec >= 360) {
    return 2;
  }
  if (effectiveStudySec >= 180 || allPlannedCleared) {
    return 1;
  }
  return 0;
}

export type TaskProgressOutcome =
  | 'ONE_TIME_MASTERED'
  | 'FIRST_LEARN_DONE'
  | 'NOT_PASSED_RETRY'
  | 'ADVANCED_NEXT_ROUND'
  | 'MASTERED'
  | 'CONSOLIDATED_ROLLBACK'
  | 'FREE_PRACTICE_RECORDED'
  | 'MASTERED_FREE_PRACTICE';

export interface AdvanceTaskProgressInput {
  accountId: string;
  taskGroupId: string;
  taskId: string;
  category: TaskGroupCategory;
  minReviewRounds: number;
  passed: boolean;
  isManualOverride: boolean;
  isFreePractice: boolean;
  today?: string;
  now?: Date;
}

export interface AdvanceTaskProgressResult {
  progress: TaskProgressRow;
  outcome: TaskProgressOutcome;
  nextDueDate: string | null;
  nextIntervalDays: number | null;
  countsTowardPlan: boolean;
  planBucket: 'REVIEW' | 'NEW' | null;
  canRestartReview: boolean;
}

export interface RestartReviewInput {
  accountId: string;
  taskId: string;
  today?: string;
  now?: Date;
}

export interface RestartReviewResult {
  progress: TaskProgressRow;
  outcome: 'REVIEW_RESTARTED';
  nextDueDate: string;
}

export interface DeferToTailInput {
  accountId: string;
  taskId: string;
  taskGroupId: string;
  today?: string;
  now?: Date;
}

export interface DeferToTailResult {
  progress: TaskProgressRow;
  deferredToTailDate: string;
}

export interface TaskProgressServiceDeps {
  db?: Pick<DatabaseService, 'executeTx'>;
  taskProgressMapper: TaskProgressMapper;
  attemptRecordMapper: AttemptRecordMapper;
  taskMapper: TaskMapper;
  taskGroupMapper: TaskGroupMapper;
  subscriptionMapper: SubscriptionMapper;
  complianceAuditLogMapper: ComplianceAuditLogMapper;
}

function normalizeMinReviewRounds(raw: number): number {
  if (!Number.isFinite(raw)) {
    return REVIEW_INTERVAL_DAYS.length;
  }
  const rounded = Math.floor(raw);
  if (rounded < 1) {
    return 1;
  }
  if (rounded > REVIEW_INTERVAL_DAYS.length) {
    return REVIEW_INTERVAL_DAYS.length;
  }
  return rounded;
}

export class TaskProgressService {
  private readonly db?: Pick<DatabaseService, 'executeTx'>;
  private readonly taskProgressMapper: TaskProgressMapper;
  private readonly attemptRecordMapper: AttemptRecordMapper;
  private readonly taskMapper: TaskMapper;
  private readonly taskGroupMapper: TaskGroupMapper;
  private readonly subscriptionMapper: SubscriptionMapper;
  private readonly complianceAuditLogMapper: ComplianceAuditLogMapper;

  constructor(deps: TaskProgressServiceDeps) {
    this.db = deps.db;
    this.taskProgressMapper = deps.taskProgressMapper;
    this.attemptRecordMapper = deps.attemptRecordMapper;
    this.taskMapper = deps.taskMapper;
    this.taskGroupMapper = deps.taskGroupMapper;
    this.subscriptionMapper = deps.subscriptionMapper;
    this.complianceAuditLogMapper = deps.complianceAuditLogMapper;
  }

  async advance(
    input: AdvanceTaskProgressInput,
    client?: DbClient,
  ): Promise<AdvanceTaskProgressResult> {
    const now = input.now ?? new Date();
    const today = input.today ?? getBeijingDate(now);
    const minReviewRounds = normalizeMinReviewRounds(input.minReviewRounds);

    const existing = await this.taskProgressMapper.findByAccountAndTaskForUpdate(
      input.accountId,
      input.taskId,
      client,
    );

    const currentStatus = existing?.status ?? 'UNSTARTED';
    const currentStepOrder = existing?.current_step_order ?? 1;
    const completedRounds = existing?.completed_review_rounds ?? 0;
    const currentNextDueDate = existing?.next_due_date ?? null;
    const currentFirstFailedDate = existing?.first_failed_date ?? null;

    if (input.category === 'ONE_TIME') {
      if (currentStatus === 'MASTERED' && existing) {
        return {
          progress: existing,
          outcome: 'MASTERED_FREE_PRACTICE',
          nextDueDate: null,
          nextIntervalDays: null,
          countsTowardPlan: false,
          planBucket: null,
          canRestartReview: false,
        };
      }

      if (input.passed) {
        const progress = await this.taskProgressMapper.upsertProgress(
          {
            id: existing?.id ?? generateShortUuid(),
            accountId: input.accountId,
            taskGroupId: input.taskGroupId,
            taskId: input.taskId,
            currentStepOrder,
            status: 'MASTERED',
            completedReviewRounds: 1,
            nextDueDate: null,
            firstFailedDate: null,
            deferredToTailDate: null,
            deferredAt: null,
          },
          client,
        );
        return {
          progress,
          outcome: 'ONE_TIME_MASTERED',
          nextDueDate: null,
          nextIntervalDays: null,
          countsTowardPlan: true,
          planBucket: 'NEW',
          canRestartReview: false,
        };
      }

      const progress =
        existing ??
        (await this.taskProgressMapper.upsertProgress(
          {
            id: generateShortUuid(),
            accountId: input.accountId,
            taskGroupId: input.taskGroupId,
            taskId: input.taskId,
            currentStepOrder: 1,
            status: 'UNSTARTED',
            completedReviewRounds: 0,
            nextDueDate: null,
            firstFailedDate: null,
            deferredToTailDate: null,
            deferredAt: null,
          },
          client,
        ));
      return {
        progress,
        outcome: 'NOT_PASSED_RETRY',
        nextDueDate: progress.next_due_date,
        nextIntervalDays: null,
        countsTowardPlan: false,
        planBucket: null,
        canRestartReview: false,
      };
    }

    // SPACED_REPETITION
    if (currentStatus === 'MASTERED' && existing) {
      return {
        progress: existing,
        outcome: 'MASTERED_FREE_PRACTICE',
        nextDueDate: null,
        nextIntervalDays: null,
        countsTowardPlan: false,
        planBucket: null,
        canRestartReview: !input.passed,
      };
    }

    const isDue =
      currentStatus === 'LEARNING' &&
      (currentNextDueDate === null || currentNextDueDate <= today);

    // Free practice on not-due LEARNING item must leave all scheduling fields untouched
    if (currentStatus === 'LEARNING' && !isDue && existing) {
      return {
        progress: existing,
        outcome: 'FREE_PRACTICE_RECORDED',
        nextDueDate: currentNextDueDate,
        nextIntervalDays: null,
        countsTowardPlan: false,
        planBucket: null,
        canRestartReview: false,
      };
    }

    if (!input.passed) {
      if (isDue) {
        const nextFirstFailedDate =
          currentFirstFailedDate === today ? currentFirstFailedDate : today;
        const progress =
          existing && currentFirstFailedDate === today
            ? existing
            : await this.taskProgressMapper.upsertProgress(
                {
                  id: existing?.id ?? generateShortUuid(),
                  accountId: input.accountId,
                  taskGroupId: input.taskGroupId,
                  taskId: input.taskId,
                  currentStepOrder,
                  status: 'LEARNING',
                  completedReviewRounds: completedRounds,
                  nextDueDate: currentNextDueDate,
                  firstFailedDate: nextFirstFailedDate,
                  deferredToTailDate: existing?.deferred_to_tail_date ?? null,
                  deferredAt: existing?.deferred_at ?? null,
                },
                client,
              );
        return {
          progress,
          outcome: 'NOT_PASSED_RETRY',
          nextDueDate: progress.next_due_date,
          nextIntervalDays: null,
          countsTowardPlan: false,
          planBucket: null,
          canRestartReview: false,
        };
      }

      const progress =
        existing ??
        (await this.taskProgressMapper.upsertProgress(
          {
            id: generateShortUuid(),
            accountId: input.accountId,
            taskGroupId: input.taskGroupId,
            taskId: input.taskId,
            currentStepOrder: 1,
            status: 'UNSTARTED',
            completedReviewRounds: 0,
            nextDueDate: null,
            firstFailedDate: null,
            deferredToTailDate: null,
            deferredAt: null,
          },
          client,
        ));
      return {
        progress,
        outcome: 'NOT_PASSED_RETRY',
        nextDueDate: progress.next_due_date,
        nextIntervalDays: null,
        countsTowardPlan: false,
        planBucket: null,
        canRestartReview: false,
      };
    }

    // Passed on UNSTARTED (or no row) -> first learn done, schedule round 1 (+1d)
    if (currentStatus === 'UNSTARTED' || !existing) {
      const intervalDays = REVIEW_INTERVAL_DAYS[0];
      const nextDueDate = addDaysToDateKey(today, intervalDays);
      const progress = await this.taskProgressMapper.upsertProgress(
        {
          id: existing?.id ?? generateShortUuid(),
          accountId: input.accountId,
          taskGroupId: input.taskGroupId,
          taskId: input.taskId,
          currentStepOrder,
          status: 'LEARNING',
          completedReviewRounds: 0,
          nextDueDate,
          firstFailedDate: null,
          deferredToTailDate: null,
          deferredAt: null,
        },
        client,
      );
      return {
        progress,
        outcome: 'FIRST_LEARN_DONE',
        nextDueDate,
        nextIntervalDays: intervalDays,
        countsTowardPlan: true,
        planBucket: 'NEW',
        canRestartReview: false,
      };
    }

    // Passed on due LEARNING -> round i = completedRounds + 1
    const roundNumber = completedRounds + 1;

    if (roundNumber >= 2 && currentFirstFailedDate === today) {
      let exemptForAiMisjudgment = false;
      if (input.isManualOverride) {
        const { startUtc, endUtc } = getBeijingDateUtcRange(today);
        const hasEarlierRealFailure =
          await this.attemptRecordMapper.hasEarlierUnoverriddenFailureToday(
            input.accountId,
            input.taskId,
            startUtc,
            endUtc,
            client,
          );
        exemptForAiMisjudgment = !hasEarlierRealFailure;
      }

      if (!exemptForAiMisjudgment) {
        const rollbackRound = Math.max(1, roundNumber - 1);
        const intervalDays = REVIEW_INTERVAL_DAYS[rollbackRound - 1];
        const nextDueDate = addDaysToDateKey(today, intervalDays);
        const progress = await this.taskProgressMapper.upsertProgress(
          {
            id: existing.id,
            accountId: input.accountId,
            taskGroupId: input.taskGroupId,
            taskId: input.taskId,
            currentStepOrder,
            status: 'LEARNING',
            completedReviewRounds: rollbackRound - 1,
            nextDueDate,
            firstFailedDate: null,
            deferredToTailDate: null,
            deferredAt: null,
          },
          client,
        );
        return {
          progress,
          outcome: 'CONSOLIDATED_ROLLBACK',
          nextDueDate,
          nextIntervalDays: intervalDays,
          countsTowardPlan: true,
          planBucket: 'REVIEW',
          canRestartReview: false,
        };
      }
    }

    // Normal advance
    if (roundNumber >= minReviewRounds) {
      const progress = await this.taskProgressMapper.upsertProgress(
        {
          id: existing.id,
          accountId: input.accountId,
          taskGroupId: input.taskGroupId,
          taskId: input.taskId,
          currentStepOrder,
          status: 'MASTERED',
          completedReviewRounds: minReviewRounds,
          nextDueDate: null,
          firstFailedDate: null,
          deferredToTailDate: null,
          deferredAt: null,
        },
        client,
      );
      return {
        progress,
        outcome: 'MASTERED',
        nextDueDate: null,
        nextIntervalDays: null,
        countsTowardPlan: true,
        planBucket: 'REVIEW',
        canRestartReview: false,
      };
    }

    const intervalDays = REVIEW_INTERVAL_DAYS[roundNumber];
    const nextDueDate = addDaysToDateKey(today, intervalDays);
    const progress = await this.taskProgressMapper.upsertProgress(
      {
        id: existing.id,
        accountId: input.accountId,
        taskGroupId: input.taskGroupId,
        taskId: input.taskId,
        currentStepOrder,
        status: 'LEARNING',
        completedReviewRounds: roundNumber,
        nextDueDate,
        firstFailedDate: null,
        deferredToTailDate: null,
        deferredAt: null,
      },
      client,
    );
    return {
      progress,
      outcome: 'ADVANCED_NEXT_ROUND',
      nextDueDate,
      nextIntervalDays: intervalDays,
      countsTowardPlan: true,
      planBucket: 'REVIEW',
      canRestartReview: false,
    };
  }

  async restartReview(
    input: RestartReviewInput,
    client?: DbClient,
  ): Promise<RestartReviewResult> {
    const run = async (txClient?: DbClient): Promise<RestartReviewResult> => {
      const now = input.now ?? new Date();
      const today = input.today ?? getBeijingDate(now);

      const task = await this.taskMapper.findById(input.taskId, txClient);
      if (!task || task.status !== 'ACTIVE') {
        throw new ApiError('Task not found', 404, 'TASK_NOT_FOUND');
      }

      const subscription = await this.subscriptionMapper.findByAccountAndGroup(
        input.accountId,
        task.task_group_id,
        txClient,
      );
      if (!subscription || subscription.status !== 'SUBSCRIBED') {
        throw new ApiError(
          'Task group is not subscribed',
          403,
          'TASK_GROUP_NOT_SUBSCRIBED',
        );
      }

      // Never filter task_groups.status = 'PUBLISHED': archived/taken-down groups stay usable for subscribers
      const group = await this.taskGroupMapper.findById(
        task.task_group_id,
        txClient,
      );
      if (!group) {
        throw new ApiError('Task group not found', 404, 'TASK_GROUP_NOT_FOUND');
      }

      if (group.category !== 'SPACED_REPETITION') {
        throw new ApiError(
          'One-time task cannot restart review',
          409,
          'ONE_TIME_TASK_CANNOT_RESTART_REVIEW',
        );
      }

      const existing =
        await this.taskProgressMapper.findByAccountAndTaskForUpdate(
          input.accountId,
          input.taskId,
          txClient,
        );
      if (!existing || existing.status !== 'MASTERED') {
        throw new ApiError(
          'Only mastered tasks can restart review',
          409,
          'TASK_NOT_MASTERED',
        );
      }

      const nextDueDate = addDaysToDateKey(today, REVIEW_INTERVAL_DAYS[0]);
      const progress = await this.taskProgressMapper.upsertProgress(
        {
          id: existing.id,
          accountId: input.accountId,
          taskGroupId: task.task_group_id,
          taskId: input.taskId,
          currentStepOrder: existing.current_step_order,
          status: 'LEARNING',
          completedReviewRounds: 0,
          nextDueDate,
          firstFailedDate: null,
          deferredToTailDate: null,
          deferredAt: null,
        },
        txClient,
      );

      await this.complianceAuditLogMapper.insert(
        {
          accountId: input.accountId,
          actorId: input.accountId,
          eventType: 'TASK_REVIEW_RESTARTED',
          payload: {
            task_id: input.taskId,
            task_group_id: task.task_group_id,
            next_due_date: nextDueDate,
          },
        },
        txClient,
      );

      return {
        progress,
        outcome: 'REVIEW_RESTARTED',
        nextDueDate,
      };
    };

    if (!client && this.db) {
      return this.db.executeTx((txClient) => run(txClient));
    }
    return run(client);
  }

  async deferToTail(
    input: DeferToTailInput,
    client?: DbClient,
  ): Promise<DeferToTailResult> {
    const run = async (txClient?: DbClient): Promise<DeferToTailResult> => {
      const now = input.now ?? new Date();
      const today = input.today ?? getBeijingDate(now);

      const task = await this.taskMapper.findById(input.taskId, txClient);
      if (!task || task.task_group_id !== input.taskGroupId) {
        throw new ApiError('Task not found', 404, 'TASK_NOT_FOUND');
      }

      const subscription = await this.subscriptionMapper.findByAccountAndGroup(
        input.accountId,
        task.task_group_id,
        txClient,
      );
      if (!subscription || subscription.status !== 'SUBSCRIBED') {
        throw new ApiError(
          'Task group is not subscribed',
          403,
          'TASK_GROUP_NOT_SUBSCRIBED',
        );
      }

      const existing =
        await this.taskProgressMapper.findByAccountAndTaskForUpdate(
          input.accountId,
          input.taskId,
          txClient,
        );

      const progress = await this.taskProgressMapper.upsertProgress(
        {
          id: existing?.id ?? generateShortUuid(),
          accountId: input.accountId,
          taskGroupId: input.taskGroupId,
          taskId: input.taskId,
          currentStepOrder: existing?.current_step_order ?? 1,
          status: existing?.status ?? 'UNSTARTED',
          completedReviewRounds: existing?.completed_review_rounds ?? 0,
          nextDueDate: existing?.next_due_date ?? null,
          firstFailedDate: existing?.first_failed_date ?? null,
          deferredToTailDate: today,
          deferredAt: now,
        },
        txClient,
      );

      return {
        progress,
        deferredToTailDate: today,
      };
    };

    if (!client && this.db) {
      return this.db.executeTx((txClient) => run(txClient));
    }
    return run(client);
  }
}
