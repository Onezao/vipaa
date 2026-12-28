/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { describe, expect, it, jest } from '@jest/globals';
import type { DatabaseService } from '@topeetop/shared-core';
import type { AttemptRecordMapper } from '../../src/db/AttemptRecordMapper.js';
import type { DbClient } from '../../src/db/BaseMapper.js';
import type {
  ComplianceAuditLogMapper,
  InsertComplianceAuditLogInput,
} from '../../src/db/ComplianceAuditLogMapper.js';
import type { SubscriptionMapper } from '../../src/db/SubscriptionMapper.js';
import type { TaskGroupMapper } from '../../src/db/TaskGroupMapper.js';
import type { TaskMapper } from '../../src/db/TaskMapper.js';
import type {
  TaskProgressMapper,
  UpsertTaskProgressInput,
} from '../../src/db/TaskProgressMapper.js';
import { addDaysToDateKey } from '../../src/modules/shared/date.utils.js';
import {
  computeHeatmapLevel,
  REVIEW_INTERVAL_DAYS,
  TaskProgressService,
} from '../../src/modules/study/TaskProgressService.js';
import type {
  SubscriptionRow,
  TaskGroupRow,
  TaskProgressRow,
  TaskRow,
} from '../../src/types/index.js';

function createMockDb(): Pick<DatabaseService, 'executeTx'> {
  const client: DbClient = {
    query: jest.fn(async () => ({ rows: [], rowCount: 0 })),
  };
  return {
    executeTx: jest.fn(async <T>(fn: (txClient: DbClient) => Promise<T>) =>
      fn(client),
    ) as DatabaseService['executeTx'],
  };
}

function makeProgressRow(
  overrides: Partial<TaskProgressRow> = {},
): TaskProgressRow {
  const now = new Date('2026-12-27T04:00:00.000Z');
  return {
    id: 'tp_000000001',
    account_id: 'acc_00000001',
    task_group_id: 'grp_00000001',
    task_id: 'tsk_00000001',
    current_step_order: 1,
    status: 'UNSTARTED',
    completed_review_rounds: 0,
    next_due_date: null,
    first_failed_date: null,
    deferred_to_tail_date: null,
    deferred_at: null,
    created_at: now,
    updated_at: now,
    ...overrides,
  };
}

function makeTaskGroup(overrides: Partial<TaskGroupRow> = {}): TaskGroupRow {
  const now = new Date('2026-12-01T00:00:00.000Z');
  return {
    id: 'grp_00000001',
    creator_account_id: 'creator_0001',
    title: 'Poems',
    category: 'SPACED_REPETITION',
    sub_category: null,
    subject: 'chinese',
    group_type: null,
    visibility: 'PRIVATE',
    min_review_rounds: 5,
    step_template_key: 'SINGLE_STEP',
    status: 'PUBLISHED',
    takedown_reason: null,
    subscriber_count: 1,
    active_task_count: 10,
    is_official_starter: false,
    latest_task_added_at: null,
    created_at: now,
    updated_at: now,
    ...overrides,
  };
}

function makeTask(overrides: Partial<TaskRow> = {}): TaskRow {
  const now = new Date('2026-12-01T00:00:00.000Z');
  return {
    id: 'tsk_00000001',
    task_group_id: 'grp_00000001',
    sort_order: 1,
    title: 'Task 1',
    estimated_duration_sec: 120,
    status: 'ACTIVE',
    content_dedupe_hash: null,
    removed_at: null,
    created_at: now,
    updated_at: now,
    ...overrides,
  };
}

function makeSubscription(
  overrides: Partial<SubscriptionRow> = {},
): SubscriptionRow {
  const now = new Date('2026-12-01T00:00:00.000Z');
  return {
    id: 'sub_00000001',
    account_id: 'acc_00000001',
    task_group_id: 'grp_00000001',
    source_code_id: null,
    status: 'SUBSCRIBED',
    is_pinned: false,
    pinned_at: null,
    last_viewed_new_at: null,
    created_at: now,
    updated_at: now,
    ...overrides,
  };
}

function createTaskProgressTestHarness(initialRow: TaskProgressRow | null = null) {
  let stored: TaskProgressRow | null = initialRow ? { ...initialRow } : null;
  const auditLogs: InsertComplianceAuditLogInput[] = [];

  const taskProgressMapper = {
    findByAccountAndTaskForUpdate: jest.fn(async () =>
      stored ? { ...stored } : null,
    ),
    upsertProgress: jest.fn(async (input: UpsertTaskProgressInput) => {
      stored = makeProgressRow({
        id: input.id,
        account_id: input.accountId,
        task_group_id: input.taskGroupId,
        task_id: input.taskId,
        current_step_order: input.currentStepOrder,
        status: input.status,
        completed_review_rounds: input.completedReviewRounds,
        next_due_date: input.nextDueDate,
        first_failed_date: input.firstFailedDate,
        deferred_to_tail_date: input.deferredToTailDate ?? null,
        deferred_at: input.deferredAt ? new Date(input.deferredAt) : null,
      });
      return { ...stored };
    }),
  } as unknown as TaskProgressMapper;

  const attemptRecordMapper = {
    hasEarlierUnoverriddenFailureToday: jest.fn(async () => false),
  } as unknown as AttemptRecordMapper;

  const taskMapper = {
    findById: jest.fn(async () => makeTask()),
  } as unknown as TaskMapper;

  const taskGroupMapper = {
    findById: jest.fn(async () => makeTaskGroup()),
  } as unknown as TaskGroupMapper;

  const subscriptionMapper = {
    findByAccountAndGroup: jest.fn(async () => makeSubscription()),
  } as unknown as SubscriptionMapper;

  const complianceAuditLogMapper = {
    insert: jest.fn(async (input: InsertComplianceAuditLogInput) => {
      auditLogs.push(input);
      return input;
    }),
  } as unknown as ComplianceAuditLogMapper;

  const db = createMockDb();
  const service = new TaskProgressService({
    db,
    taskProgressMapper,
    attemptRecordMapper,
    taskMapper,
    taskGroupMapper,
    subscriptionMapper,
    complianceAuditLogMapper,
  });

  return {
    service,
    getStored: () => (stored ? { ...stored } : null),
    setStored: (row: TaskProgressRow | null) => {
      stored = row ? { ...row } : null;
    },
    auditLogs,
    attemptRecordMapper,
    taskProgressMapper,
    taskMapper,
    taskGroupMapper,
    subscriptionMapper,
  };
}

describe('computeHeatmapLevel', () => {
  it('evaluates 179 / 180 / 360 / 901 boundaries and allPlannedCleared', () => {
    expect(computeHeatmapLevel(0, false)).toBe(0);
    expect(computeHeatmapLevel(179, false)).toBe(0);
    expect(computeHeatmapLevel(179, true)).toBe(1);
    expect(computeHeatmapLevel(180, false)).toBe(1);
    expect(computeHeatmapLevel(359, false)).toBe(1);
    expect(computeHeatmapLevel(360, false)).toBe(2);
    expect(computeHeatmapLevel(900, false)).toBe(2);
    expect(computeHeatmapLevel(901, false)).toBe(3);
  });
});

describe('TaskProgressService', () => {
  it('transitions ONE_TIME task directly to MASTERED on pass', async () => {
    const h = createTaskProgressTestHarness(null);
    const result = await h.service.advance({
      accountId: 'acc_00000001',
      taskGroupId: 'grp_00000001',
      taskId: 'tsk_00000001',
      category: 'ONE_TIME',
      minReviewRounds: 1,
      passed: true,
      isManualOverride: false,
      isFreePractice: false,
      today: '2026-12-27',
    });

    expect(result.outcome).toBe('ONE_TIME_MASTERED');
    expect(result.progress.status).toBe('MASTERED');
    expect(result.progress.completed_review_rounds).toBe(1);
    expect(result.progress.next_due_date).toBeNull();
    expect(result.countsTowardPlan).toBe(true);
    expect(result.planBucket).toBe('NEW');
    expect(result.canRestartReview).toBe(false);
  });

  it.each([1, 3, 5])(
    'progresses SPACED_REPETITION across full 1/3/10/30/60 schedule for K=%i',
    async (minRounds) => {
      const h = createTaskProgressTestHarness(null);
      let today = '2026-12-01';

      // Initial learn
      const learn = await h.service.advance({
        accountId: 'acc_00000001',
        taskGroupId: 'grp_00000001',
        taskId: 'tsk_00000001',
        category: 'SPACED_REPETITION',
        minReviewRounds: minRounds,
        passed: true,
        isManualOverride: false,
        isFreePractice: false,
        today,
      });

      expect(learn.outcome).toBe('FIRST_LEARN_DONE');
      expect(learn.progress.status).toBe('LEARNING');
      expect(learn.progress.completed_review_rounds).toBe(0);
      expect(learn.nextDueDate).toBe(addDaysToDateKey(today, REVIEW_INTERVAL_DAYS[0]));

      for (let round = 1; round <= minRounds; round += 1) {
        today = learn.nextDueDate && round === 1
          ? learn.nextDueDate
          : h.getStored()!.next_due_date!;

        const res = await h.service.advance({
          accountId: 'acc_00000001',
          taskGroupId: 'grp_00000001',
          taskId: 'tsk_00000001',
          category: 'SPACED_REPETITION',
          minReviewRounds: minRounds,
          passed: true,
          isManualOverride: false,
          isFreePractice: false,
          today,
        });

        if (round === minRounds) {
          expect(res.outcome).toBe('MASTERED');
          expect(res.progress.status).toBe('MASTERED');
          expect(res.progress.completed_review_rounds).toBe(minRounds);
          expect(res.nextDueDate).toBeNull();
        } else {
          expect(res.outcome).toBe('ADVANCED_NEXT_ROUND');
          expect(res.progress.status).toBe('LEARNING');
          expect(res.progress.completed_review_rounds).toBe(round);
          const expectedInterval = REVIEW_INTERVAL_DAYS[round];
          expect(res.nextIntervalDays).toBe(expectedInterval);
          expect(res.nextDueDate).toBe(addDaysToDateKey(today, expectedInterval));
        }
      }
    },
  );

  it.each([
    { round: 2, completedBefore: 1, expectedRollbackRounds: 0, expectedDays: 1 },
    { round: 3, completedBefore: 2, expectedRollbackRounds: 1, expectedDays: 3 },
    { round: 4, completedBefore: 3, expectedRollbackRounds: 2, expectedDays: 10 },
    { round: 5, completedBefore: 4, expectedRollbackRounds: 3, expectedDays: 30 },
  ])(
    'rolls back round $round on same-day fail then retry (i_new = max(1, i-1))',
    async ({ completedBefore, expectedRollbackRounds, expectedDays }) => {
      const today = '2026-12-27';
      const h = createTaskProgressTestHarness(
        makeProgressRow({
          status: 'LEARNING',
          completed_review_rounds: completedBefore,
          next_due_date: today,
          first_failed_date: null,
        }),
      );

      const failRes = await h.service.advance({
        accountId: 'acc_00000001',
        taskGroupId: 'grp_00000001',
        taskId: 'tsk_00000001',
        category: 'SPACED_REPETITION',
        minReviewRounds: 5,
        passed: false,
        isManualOverride: false,
        isFreePractice: false,
        today,
      });
      expect(failRes.outcome).toBe('NOT_PASSED_RETRY');
      expect(h.getStored()?.first_failed_date).toBe(today);

      const passRes = await h.service.advance({
        accountId: 'acc_00000001',
        taskGroupId: 'grp_00000001',
        taskId: 'tsk_00000001',
        category: 'SPACED_REPETITION',
        minReviewRounds: 5,
        passed: true,
        isManualOverride: false,
        isFreePractice: false,
        today,
      });

      expect(passRes.outcome).toBe('CONSOLIDATED_ROLLBACK');
      expect(passRes.progress.status).toBe('LEARNING');
      expect(passRes.progress.completed_review_rounds).toBe(expectedRollbackRounds);
      expect(passRes.nextIntervalDays).toBe(expectedDays);
      expect(passRes.nextDueDate).toBe(addDaysToDateKey(today, expectedDays));
      expect(passRes.progress.first_failed_date).toBeNull();
    },
  );

  it('exempts AI misjudgment manual override when no earlier unoverridden failure exists today', async () => {
    const today = '2026-12-27';
    const h = createTaskProgressTestHarness(
      makeProgressRow({
        status: 'LEARNING',
        completed_review_rounds: 3, // round 4 (30d)
        next_due_date: today,
        first_failed_date: today,
      }),
    );

    (
      h.attemptRecordMapper.hasEarlierUnoverriddenFailureToday as jest.MockedFunction<
        AttemptRecordMapper['hasEarlierUnoverriddenFailureToday']
      >
    ).mockResolvedValueOnce(false);

    const exemptRes = await h.service.advance({
      accountId: 'acc_00000001',
      taskGroupId: 'grp_00000001',
      taskId: 'tsk_00000001',
      category: 'SPACED_REPETITION',
      minReviewRounds: 5,
      passed: true,
      isManualOverride: true,
      isFreePractice: false,
      today,
    });

    expect(exemptRes.outcome).toBe('ADVANCED_NEXT_ROUND');
    expect(exemptRes.progress.completed_review_rounds).toBe(4);
    expect(exemptRes.nextIntervalDays).toBe(60);
    expect(exemptRes.nextDueDate).toBe(addDaysToDateKey(today, 60));

    // When an earlier unoverridden failure exists today, rollback MUST still happen
    h.setStored(
      makeProgressRow({
        status: 'LEARNING',
        completed_review_rounds: 3,
        next_due_date: today,
        first_failed_date: today,
      }),
    );
    (
      h.attemptRecordMapper.hasEarlierUnoverriddenFailureToday as jest.MockedFunction<
        AttemptRecordMapper['hasEarlierUnoverriddenFailureToday']
      >
    ).mockResolvedValueOnce(true);

    const rollbackRes = await h.service.advance({
      accountId: 'acc_00000001',
      taskGroupId: 'grp_00000001',
      taskId: 'tsk_00000001',
      category: 'SPACED_REPETITION',
      minReviewRounds: 5,
      passed: true,
      isManualOverride: true,
      isFreePractice: false,
      today,
    });

    expect(rollbackRes.outcome).toBe('CONSOLIDATED_ROLLBACK');
    expect(rollbackRes.progress.completed_review_rounds).toBe(2);
    expect(rollbackRes.nextIntervalDays).toBe(10);
  });

  it('handles free practice 3-state routing without mutating not-due or MASTERED rows', async () => {
    const today = '2026-12-27';
    const futureDue = '2027-01-05';
    const h = createTaskProgressTestHarness(
      makeProgressRow({
        status: 'LEARNING',
        completed_review_rounds: 2,
        next_due_date: futureDue,
        first_failed_date: null,
      }),
    );

    // Not-due LEARNING (failed free practice) -> no mutation, no first_failed_date
    const notDueRes = await h.service.advance({
      accountId: 'acc_00000001',
      taskGroupId: 'grp_00000001',
      taskId: 'tsk_00000001',
      category: 'SPACED_REPETITION',
      minReviewRounds: 5,
      passed: false,
      isManualOverride: false,
      isFreePractice: true,
      today,
    });
    expect(notDueRes.outcome).toBe('FREE_PRACTICE_RECORDED');
    expect(notDueRes.progress.next_due_date).toBe(futureDue);
    expect(notDueRes.progress.first_failed_date).toBeNull();
    expect(notDueRes.countsTowardPlan).toBe(false);

    // MASTERED SPACED_REPETITION failed -> stays MASTERED, canRestartReview=true
    h.setStored(
      makeProgressRow({
        status: 'MASTERED',
        completed_review_rounds: 5,
        next_due_date: null,
      }),
    );
    const masteredFail = await h.service.advance({
      accountId: 'acc_00000001',
      taskGroupId: 'grp_00000001',
      taskId: 'tsk_00000001',
      category: 'SPACED_REPETITION',
      minReviewRounds: 5,
      passed: false,
      isManualOverride: false,
      isFreePractice: true,
      today,
    });
    expect(masteredFail.outcome).toBe('MASTERED_FREE_PRACTICE');
    expect(masteredFail.progress.status).toBe('MASTERED');
    expect(masteredFail.canRestartReview).toBe(true);

    // MASTERED ONE_TIME failed -> canRestartReview=false
    const oneTimeFail = await h.service.advance({
      accountId: 'acc_00000001',
      taskGroupId: 'grp_00000001',
      taskId: 'tsk_00000001',
      category: 'ONE_TIME',
      minReviewRounds: 1,
      passed: false,
      isManualOverride: false,
      isFreePractice: true,
      today,
    });
    expect(oneTimeFail.outcome).toBe('MASTERED_FREE_PRACTICE');
    expect(oneTimeFail.canRestartReview).toBe(false);
  });

  it('blocks restartReview for ONE_TIME (409) and allows MASTERED SPACED_REPETITION even if TAKEDOWN', async () => {
    const h = createTaskProgressTestHarness(
      makeProgressRow({
        status: 'MASTERED',
        completed_review_rounds: 1,
        next_due_date: null,
      }),
    );

    (
      h.taskGroupMapper.findById as jest.MockedFunction<TaskGroupMapper['findById']>
    ).mockResolvedValueOnce(makeTaskGroup({ category: 'ONE_TIME' }));

    await expect(
      h.service.restartReview({
        accountId: 'acc_00000001',
        taskId: 'tsk_00000001',
        today: '2026-12-27',
      }),
    ).rejects.toMatchObject({
      statusCode: 409,
      errorCode: 'ONE_TIME_TASK_CANNOT_RESTART_REVIEW',
    });

    (
      h.taskGroupMapper.findById as jest.MockedFunction<TaskGroupMapper['findById']>
    ).mockResolvedValueOnce(
      makeTaskGroup({ category: 'SPACED_REPETITION', status: 'TAKEDOWN' }),
    );

    const restarted = await h.service.restartReview({
      accountId: 'acc_00000001',
      taskId: 'tsk_00000001',
      today: '2026-12-27',
    });

    expect(restarted.outcome).toBe('REVIEW_RESTARTED');
    expect(restarted.progress.status).toBe('LEARNING');
    expect(restarted.progress.completed_review_rounds).toBe(0);
    expect(restarted.nextDueDate).toBe('2026-12-28');
    expect(h.auditLogs).toHaveLength(1);
    expect(h.auditLogs[0].eventType).toBe('TASK_REVIEW_RESTARTED');
  });

  it('lazy-upserts deferToTail without changing status or next_due_date', async () => {
    const h = createTaskProgressTestHarness(null);
    const res = await h.service.deferToTail({
      accountId: 'acc_00000001',
      taskId: 'tsk_00000001',
      taskGroupId: 'grp_00000001',
      today: '2026-12-27',
      now: new Date('2026-12-27T05:00:00.000Z'),
    });

    expect(res.deferredToTailDate).toBe('2026-12-27');
    expect(res.progress.status).toBe('UNSTARTED');
    expect(res.progress.deferred_to_tail_date).toBe('2026-12-27');
    expect(res.progress.next_due_date).toBeNull();
  });

  it('rejects deferToTail with 404 TASK_NOT_FOUND when task is missing or belongs to another group', async () => {
    const h = createTaskProgressTestHarness(null);
    const findTaskMock = h.taskMapper.findById as jest.MockedFunction<
      TaskMapper['findById']
    >;

    findTaskMock.mockResolvedValueOnce(null);
    await expect(
      h.service.deferToTail({
        accountId: 'acc_00000001',
        taskId: 'tsk_missing1',
        taskGroupId: 'grp_00000001',
        today: '2026-12-27',
      }),
    ).rejects.toMatchObject({
      statusCode: 404,
      errorCode: 'TASK_NOT_FOUND',
    });

    findTaskMock.mockResolvedValueOnce(
      makeTask({ task_group_id: 'grp_other_01' }),
    );
    await expect(
      h.service.deferToTail({
        accountId: 'acc_00000001',
        taskId: 'tsk_00000001',
        taskGroupId: 'grp_00000001',
        today: '2026-12-27',
      }),
    ).rejects.toMatchObject({
      statusCode: 404,
      errorCode: 'TASK_NOT_FOUND',
    });

    expect(
      h.taskProgressMapper.findByAccountAndTaskForUpdate,
    ).not.toHaveBeenCalled();
    expect(h.taskProgressMapper.upsertProgress).not.toHaveBeenCalled();
  });

  it('rejects deferToTail with 403 TASK_GROUP_NOT_SUBSCRIBED when caller is not subscribed or unsubscribed', async () => {
    const h = createTaskProgressTestHarness(null);
    const findSubMock = h.subscriptionMapper
      .findByAccountAndGroup as jest.MockedFunction<
      SubscriptionMapper['findByAccountAndGroup']
    >;

    findSubMock.mockResolvedValueOnce(null);
    await expect(
      h.service.deferToTail({
        accountId: 'acc_00000001',
        taskId: 'tsk_00000001',
        taskGroupId: 'grp_00000001',
        today: '2026-12-27',
      }),
    ).rejects.toMatchObject({
      statusCode: 403,
      errorCode: 'TASK_GROUP_NOT_SUBSCRIBED',
    });

    findSubMock.mockResolvedValueOnce(
      makeSubscription({ status: 'UNSUBSCRIBED' }),
    );
    await expect(
      h.service.deferToTail({
        accountId: 'acc_00000001',
        taskId: 'tsk_00000001',
        taskGroupId: 'grp_00000001',
        today: '2026-12-27',
      }),
    ).rejects.toMatchObject({
      statusCode: 403,
      errorCode: 'TASK_GROUP_NOT_SUBSCRIBED',
    });

    expect(
      h.taskProgressMapper.findByAccountAndTaskForUpdate,
    ).not.toHaveBeenCalled();
    expect(h.taskProgressMapper.upsertProgress).not.toHaveBeenCalled();
  });
});
