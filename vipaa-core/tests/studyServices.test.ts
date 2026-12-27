/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { describe, expect, it, jest } from '@jest/globals';
import { ApiError, type DatabaseService } from '@topeetop/shared-core';
import type { AttemptRecordMapper } from '../src/db/AttemptRecordMapper.js';
import type { DbClient } from '../src/db/BaseMapper.js';
import type {
  ComplianceAuditLogMapper,
  InsertComplianceAuditLogInput,
} from '../src/db/ComplianceAuditLogMapper.js';
import type {
  DailyStudyStatMapper,
  RecordAttemptCompletionInput,
  UpsertHeartbeatInput,
} from '../src/db/DailyStudyStatMapper.js';
import type { SubscriptionMapper } from '../src/db/SubscriptionMapper.js';
import type { TaskGroupMapper } from '../src/db/TaskGroupMapper.js';
import type { TaskMapper } from '../src/db/TaskMapper.js';
import type {
  TaskProgressMapper,
  UpsertTaskProgressInput,
} from '../src/db/TaskProgressMapper.js';
import type {
  UpdateStudySettingsInput,
  UserProfileMapper,
} from '../src/db/UserProfileMapper.js';
import {
  StudyHeartbeatService,
  MAX_DAILY_EFFECTIVE_STUDY_SEC,
} from '../src/services/StudyHeartbeatService.js';
import {
  computeExtraBatchSlots,
  selectAndOrderNewTasks,
  sortAndTruncateDueReviews,
  StudyQueueService,
  type DueReviewCandidate,
  type GroupedUnstartedTasks,
} from '../src/services/StudyQueueService.js';
import {
  computeHeatmapLevel,
  REVIEW_INTERVAL_DAYS,
  TaskProgressService,
} from '../src/services/TaskProgressService.js';
import type {
  DailyStudyStatRow,
  SubscriptionRow,
  TaskGroupRow,
  TaskProgressRow,
  TaskRow,
  UserProfileRow,
} from '../src/types/schema.js';
import { addDaysToDateKey } from '../src/utils/dateUtils.js';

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

function makeDailyStat(
  overrides: Partial<DailyStudyStatRow> = {},
): DailyStudyStatRow {
  return {
    id: 'dst_00000001',
    account_id: 'acc_00000001',
    study_date: '2026-12-27',
    effective_study_sec: 0,
    recent_heartbeat_batches: [],
    attempt_count: 0,
    planned_completed_count: 0,
    planned_review_completed_count: 0,
    planned_new_completed_count: 0,
    extra_review_slots: 0,
    extra_new_slots: 0,
    all_planned_cleared: false,
    heatmap_level: 0,
    updated_at: new Date('2026-12-27T04:00:00.000Z'),
    ...overrides,
  };
}

function makeProfile(
  overrides: Partial<UserProfileRow> = {},
): UserProfileRow {
  const now = new Date('2026-12-01T00:00:00.000Z');
  return {
    account_id: 'acc_00000001',
    account_status: 'ACTIVE',
    nickname: 'Student',
    avatar_key: null,
    bio: null,
    gender: null,
    locale: 'zh-CN',
    daily_new_limit: 2,
    daily_review_limit: 5,
    fuzzy_pinyin_enabled: false,
    is_creator_whitelisted: false,
    is_permanent_root_admin: false,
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
});

describe('StudyQueueService', () => {
  it('orders due reviews shortest overdue first (next_due_date DESC) and keeps deferred items inside today window', () => {
    const today = '2026-12-27';
    const base: Omit<
      DueReviewCandidate,
      'taskId' | 'nextDueDate' | 'deferredToTailDate' | 'deferredAtMs'
    > = {
      taskGroupId: 'grp_1',
      taskGroupTitle: 'G1',
      category: 'SPACED_REPETITION',
      title: 'T',
      sortOrder: 1,
      bucket: 'REVIEW',
      completedReviewRounds: 1,
      isPinned: false,
      isDeferredToTail: false,
      pinnedAtMs: Number.MAX_SAFE_INTEGER,
      subscriptionCreatedAtMs: 1000,
    };

    const candidates: DueReviewCandidate[] = [
      { ...base, taskId: 'old_10d', nextDueDate: '2026-12-17', deferredToTailDate: null, deferredAtMs: Number.MAX_SAFE_INTEGER },
      { ...base, taskId: 'due_1d', nextDueDate: '2026-12-26', deferredToTailDate: today, deferredAtMs: 500 },
      { ...base, taskId: 'due_2d', nextDueDate: '2026-12-25', deferredToTailDate: null, deferredAtMs: Number.MAX_SAFE_INTEGER },
    ];

    // Window = 2: truncates old_10d BEFORE moving due_1d to tail -> due_1d MUST stay inside today!
    const result = sortAndTruncateDueReviews(candidates, 2, today);
    expect(result.map((item) => item.taskId)).toEqual(['due_2d', 'due_1d']);
  });

  it('prioritizes pinned groups before round-robin regular groups with dynamic remNew', () => {
    const makeCandidate = (taskGroupId: string, taskId: string, sortOrder: number) => ({
      taskId,
      taskGroupId,
      taskGroupTitle: taskGroupId,
      category: 'SPACED_REPETITION' as const,
      title: taskId,
      sortOrder,
      bucket: 'NEW' as const,
      completedReviewRounds: 0,
      nextDueDate: null,
      isPinned: taskGroupId === 'pinned',
      isDeferredToTail: false,
      deferredToTailDate: null,
      deferredAtMs: Number.MAX_SAFE_INTEGER,
    });

    const groups: GroupedUnstartedTasks[] = [
      {
        taskGroupId: 'reg_a',
        isPinned: false,
        pinnedAtMs: Number.MAX_SAFE_INTEGER,
        subscriptionCreatedAtMs: 100,
        tasks: [makeCandidate('reg_a', 'a1', 1), makeCandidate('reg_a', 'a2', 2)],
      },
      {
        taskGroupId: 'reg_b',
        isPinned: false,
        pinnedAtMs: Number.MAX_SAFE_INTEGER,
        subscriptionCreatedAtMs: 200,
        tasks: [makeCandidate('reg_b', 'b1', 1), makeCandidate('reg_b', 'b2', 2)],
      },
      {
        taskGroupId: 'pinned',
        isPinned: true,
        pinnedAtMs: 10,
        subscriptionCreatedAtMs: 300,
        tasks: [
          makeCandidate('pinned', 'p1', 1),
          makeCandidate('pinned', 'p2', 2),
          makeCandidate('pinned', 'p3', 3),
        ],
      },
    ];

    const picked = selectAndOrderNewTasks(groups, 5, '2026-12-27');
    expect(picked.map((item) => item.taskId)).toEqual(['p1', 'p2', 'p3', 'a1', 'b1']);
  });

  it('applies over-completion flattening formula for extraBatch (limit=5, done=11, add=5 => 5 visible)', () => {
    const slots = computeExtraBatchSlots({
      reviewLimit: 5,
      newLimit: 2,
      doneReview: 11,
      doneNew: 2,
      extraReviewSlots: 0,
      extraNewSlots: 0,
      remainingDueReviews: 8,
      remainingUnstartedNew: 4,
    });

    expect(slots.addReview).toBe(5);
    expect(slots.addNew).toBe(0);
    expect(slots.newExtraReviewSlots).toBe(11);
    expect(slots.deltaReviewSlots).toBe(11);
    const visibleAfterExtra = Math.max(0, 5 + slots.newExtraReviewSlots - 11);
    expect(visibleAfterExtra).toBe(5);
  });

  it('builds dynamic denominator never inverted and includes TAKEDOWN groups', async () => {
    const db = createMockDb();
    let currentStat = makeDailyStat({
      planned_completed_count: 6,
      planned_review_completed_count: 4,
      planned_new_completed_count: 2,
      extra_review_slots: 0,
      extra_new_slots: 0,
    });

    const userProfileMapper = {
      findByAccountId: jest.fn(async () =>
        makeProfile({ daily_new_limit: 1, daily_review_limit: 5 }),
      ),
      updateStudySettings: jest.fn(
        async (_id: string, input: UpdateStudySettingsInput) =>
          makeProfile({
            daily_new_limit: input.dailyNewLimit ?? 2,
            daily_review_limit: input.dailyReviewLimit ?? 5,
          }),
      ),
    } as unknown as UserProfileMapper;

    const subscriptionMapper = {
      listByAccount: jest.fn(async () => [
        makeSubscription({ task_group_id: 'grp_takedown' }),
      ]),
    } as unknown as SubscriptionMapper;

    const taskGroupMapper = {
      findById: jest.fn(async () =>
        makeTaskGroup({
          id: 'grp_takedown',
          status: 'TAKEDOWN',
          takedown_reason: 'CREATOR',
        }),
      ),
    } as unknown as TaskGroupMapper;

    const taskMapper = {
      listActiveByGroup: jest.fn(async () => [
        makeTask({ id: 'tsk_due_1', task_group_id: 'grp_takedown', sort_order: 1 }),
        makeTask({ id: 'tsk_due_2', task_group_id: 'grp_takedown', sort_order: 2 }),
      ]),
    } as unknown as TaskMapper;

    const taskProgressMapper = {
      listByAccount: jest.fn(async () => [
        makeProgressRow({
          task_id: 'tsk_due_1',
          task_group_id: 'grp_takedown',
          status: 'LEARNING',
          next_due_date: '2026-12-26',
        }),
        makeProgressRow({
          task_id: 'tsk_due_2',
          task_group_id: 'grp_takedown',
          status: 'LEARNING',
          next_due_date: '2026-12-25',
        }),
      ]),
    } as unknown as TaskProgressMapper;

    const dailyStudyStatMapper = {
      findByAccountAndDate: jest.fn(async () => currentStat),
      findByAccountAndDateForUpdate: jest.fn(async () => currentStat),
      addExtraSlots: jest.fn(
        async (
          _id: string,
          _acc: string,
          _date: string,
          dRev: number,
          dNew: number,
        ) => {
          currentStat = makeDailyStat({
            ...currentStat,
            extra_review_slots: currentStat.extra_review_slots + dRev,
            extra_new_slots: currentStat.extra_new_slots + dNew,
          });
          return currentStat;
        },
      ),
    } as unknown as DailyStudyStatMapper;

    const complianceAuditLogMapper = {
      insert: jest.fn(async (input) => input),
    } as unknown as ComplianceAuditLogMapper;

    const service = new StudyQueueService({
      db,
      userProfileMapper,
      subscriptionMapper,
      taskGroupMapper,
      taskMapper,
      taskProgressMapper,
      dailyStudyStatMapper,
      complianceAuditLogMapper,
    });

    const queue = await service.buildTodayQueue({
      accountId: 'acc_00000001',
      now: new Date('2026-12-27T04:00:00.000Z'),
    });

    // Limit lowered below done (doneNew=2 > limit=1), yet totalCount >= completedCount (never inverted!)
    expect(queue.completedCount).toBe(6);
    expect(queue.reviewItems.map((item) => item.taskId)).toEqual(['tsk_due_1']);
    expect(queue.newItems).toHaveLength(0);
    expect(queue.totalCount).toBe(7);
    expect(queue.overflowReviewCount).toBe(1);

    // Calling requestExtraBatch when remaining queue > 0 is idempotent (adds 0)
    const noopExtra = await service.requestExtraBatch({
      accountId: 'acc_00000001',
      now: new Date('2026-12-27T04:00:00.000Z'),
    });
    expect(noopExtra.addedReviewCount).toBe(0);
    expect(noopExtra.addedNewCount).toBe(0);

    // Invalid study settings rejected
    await expect(
      service.updateStudySettings({
        accountId: 'acc_00000001',
        dailyNewLimit: 31,
        dailyReviewLimit: 5,
      }),
    ).rejects.toMatchObject({
      statusCode: 400,
      errorCode: 'INVALID_DAILY_NEW_LIMIT',
    });

    await expect(
      service.updateStudySettings({
        accountId: 'acc_00000001',
        dailyNewLimit: 2,
        dailyReviewLimit: 4,
      }),
    ).rejects.toMatchObject({
      statusCode: 400,
      errorCode: 'INVALID_DAILY_REVIEW_LIMIT',
    });
  });

  it('handles empty inputs, pinned/tie-break sorting, and deferred ordering in pure helpers', () => {
    const today = '2026-12-27';
    expect(sortAndTruncateDueReviews([], 5, today)).toEqual([]);
    expect(selectAndOrderNewTasks([], 5, today)).toEqual([]);

    const makeReview = (
      overrides: Partial<DueReviewCandidate> & { taskId: string },
    ): DueReviewCandidate => ({
      taskGroupId: 'grp_1',
      taskGroupTitle: 'G1',
      category: 'SPACED_REPETITION',
      title: overrides.taskId,
      sortOrder: 1,
      bucket: 'REVIEW',
      completedReviewRounds: 1,
      nextDueDate: '2026-12-26',
      isPinned: false,
      isDeferredToTail: false,
      pinnedAtMs: Number.MAX_SAFE_INTEGER,
      subscriptionCreatedAtMs: 1000,
      deferredToTailDate: null,
      deferredAtMs: Number.MAX_SAFE_INTEGER,
      ...overrides,
    });

    // Zero limit
    expect(
      sortAndTruncateDueReviews([makeReview({ taskId: 'r1' })], 0, today),
    ).toEqual([]);

    const sorted = sortAndTruncateDueReviews(
      [
        makeReview({ taskId: 'reg_tie_b', sortOrder: 2, subscriptionCreatedAtMs: 200 }),
        makeReview({ taskId: 'reg_tie_a', sortOrder: 2, subscriptionCreatedAtMs: 200 }),
        makeReview({ taskId: 'reg_order_1', sortOrder: 1, subscriptionCreatedAtMs: 200 }),
        makeReview({ taskId: 'reg_sub_early', sortOrder: 5, subscriptionCreatedAtMs: 100 }),
        makeReview({ taskId: 'pin_late', isPinned: true, pinnedAtMs: 500, deferredToTailDate: today, deferredAtMs: 20 }),
        makeReview({ taskId: 'pin_early', isPinned: true, pinnedAtMs: 100, deferredToTailDate: today, deferredAtMs: 10 }),
        makeReview({ taskId: 'pin_def_tie_b', isPinned: true, pinnedAtMs: 100, deferredToTailDate: today, deferredAtMs: 10 }),
        makeReview({ taskId: 'reg_def_late', nextDueDate: '2026-12-20', deferredToTailDate: today, deferredAtMs: 30 }),
      ],
      10,
      today,
    );
    expect(sorted.map((item) => item.taskId)).toEqual([
      'reg_sub_early',
      'reg_order_1',
      'reg_tie_a',
      'reg_tie_b',
      'pin_def_tie_b',
      'pin_early',
      'pin_late',
      'reg_def_late',
    ]);

    const makeNew = (taskGroupId: string, taskId: string, deferredAtMs = Number.MAX_SAFE_INTEGER) => ({
      taskId,
      taskGroupId,
      taskGroupTitle: taskGroupId,
      category: 'SPACED_REPETITION' as const,
      title: taskId,
      sortOrder: 1,
      bucket: 'NEW' as const,
      completedReviewRounds: 0,
      nextDueDate: null,
      isPinned: taskGroupId.startsWith('pin'),
      isDeferredToTail: deferredAtMs !== Number.MAX_SAFE_INTEGER,
      deferredToTailDate: deferredAtMs !== Number.MAX_SAFE_INTEGER ? today : null,
      deferredAtMs,
    });

    expect(
      selectAndOrderNewTasks(
        [
          {
            taskGroupId: 'pin_a',
            isPinned: true,
            pinnedAtMs: 10,
            subscriptionCreatedAtMs: 100,
            tasks: [makeNew('pin_a', 'pa1')],
          },
        ],
        0,
        today,
      ),
    ).toEqual([]);

    const picked = selectAndOrderNewTasks(
      [
        {
          taskGroupId: 'pin_sub_2',
          isPinned: true,
          pinnedAtMs: 10,
          subscriptionCreatedAtMs: 200,
          tasks: [makeNew('pin_sub_2', 'ps2')],
        },
        {
          taskGroupId: 'pin_grp_b',
          isPinned: true,
          pinnedAtMs: 10,
          subscriptionCreatedAtMs: 100,
          tasks: [makeNew('pin_grp_b', 'pgb')],
        },
        {
          taskGroupId: 'pin_grp_a',
          isPinned: true,
          pinnedAtMs: 10,
          subscriptionCreatedAtMs: 100,
          tasks: [makeNew('pin_grp_a', 'pga', 50)],
        },
        {
          taskGroupId: 'pin_early',
          isPinned: true,
          pinnedAtMs: 5,
          subscriptionCreatedAtMs: 500,
          tasks: [makeNew('pin_early', 'pe1')],
        },
        {
          taskGroupId: 'reg_b',
          isPinned: false,
          pinnedAtMs: Number.MAX_SAFE_INTEGER,
          subscriptionCreatedAtMs: 100,
          tasks: [makeNew('reg_b', 'rb1')],
        },
        {
          taskGroupId: 'reg_a',
          isPinned: false,
          pinnedAtMs: Number.MAX_SAFE_INTEGER,
          subscriptionCreatedAtMs: 100,
          tasks: [makeNew('reg_a', 'ra1')],
        },
      ],
      6,
      today,
    );
    expect(picked.map((item) => item.taskId)).toEqual([
      'pe1',
      'pgb',
      'ps2',
      'ra1',
      'rb1',
      'pga',
    ]);
  });

  it('skips missing/empty groups, handles invalid dates, executes extra batch, and handles no-more-tasks', async () => {
    const db = createMockDb();
    let currentStat: DailyStudyStatRow | null = makeDailyStat({
      planned_completed_count: 7,
      planned_review_completed_count: 5,
      planned_new_completed_count: 2,
      extra_review_slots: 0,
      extra_new_slots: 0,
    });

    const userProfileMapper = {
      findByAccountId: jest.fn(async () => null),
      updateStudySettings: jest.fn(),
    } as unknown as UserProfileMapper;

    const subscriptionMapper = {
      listByAccount: jest.fn(async () => [
        makeSubscription({ id: 'sub_missing', task_group_id: 'grp_missing' }),
        makeSubscription({ id: 'sub_empty', task_group_id: 'grp_empty' }),
        makeSubscription({
          id: 'sub_ok',
          task_group_id: 'grp_ok',
          pinned_at: 'not-a-valid-date' as unknown as Date,
          created_at: new Date('2026-12-01T00:00:00.000Z'),
        }),
      ]),
    } as unknown as SubscriptionMapper;

    const taskGroupMapper = {
      findById: jest.fn(async (groupId: string) => {
        if (groupId === 'grp_missing') {
          return null;
        }
        return makeTaskGroup({ id: groupId });
      }),
    } as unknown as TaskGroupMapper;

    const activeTasksOk: TaskRow[] = [
      makeTask({ id: 'tsk_new_b', task_group_id: 'grp_ok', sort_order: 2 }),
      makeTask({ id: 'tsk_new_a', task_group_id: 'grp_ok', sort_order: 2 }),
      makeTask({ id: 'tsk_new_1', task_group_id: 'grp_ok', sort_order: 1 }),
      makeTask({ id: 'tsk_rev_1', task_group_id: 'grp_ok', sort_order: 0 }),
    ];

    const taskMapper = {
      listActiveByGroup: jest.fn(async (groupId: string) => {
        if (groupId === 'grp_empty') {
          return [];
        }
        return activeTasksOk;
      }),
    } as unknown as TaskMapper;

    const taskProgressMapper = {
      listByAccount: jest.fn(async () => [
        makeProgressRow({
          task_id: 'tsk_rev_1',
          task_group_id: 'grp_ok',
          status: 'LEARNING',
          next_due_date: '2026-12-26',
        }),
      ]),
    } as unknown as TaskProgressMapper;

    const addExtraSlots = jest.fn(
      async (
        _id: string,
        _acc: string,
        _date: string,
        dRev: number,
        dNew: number,
      ) => {
        currentStat = makeDailyStat({
          ...(currentStat ?? makeDailyStat()),
          extra_review_slots: (currentStat?.extra_review_slots ?? 0) + dRev,
          extra_new_slots: (currentStat?.extra_new_slots ?? 0) + dNew,
        });
        return currentStat;
      },
    );

    const dailyStudyStatMapper = {
      findByAccountAndDate: jest.fn(async () => currentStat),
      findByAccountAndDateForUpdate: jest.fn(async () => currentStat),
      addExtraSlots,
    } as unknown as DailyStudyStatMapper;

    const complianceAuditLogMapper = {
      insert: jest.fn(async (input) => input),
    } as unknown as ComplianceAuditLogMapper;

    const service = new StudyQueueService({
      db,
      userProfileMapper,
      subscriptionMapper,
      taskGroupMapper,
      taskMapper,
      taskProgressMapper,
      dailyStudyStatMapper,
      complianceAuditLogMapper,
    });

    const now = new Date('2026-12-27T04:00:00.000Z');
    const before = await service.buildTodayQueue({ accountId: 'acc_00000001', now });
    expect(before.dailyNewLimit).toBe(2);
    expect(before.dailyReviewLimit).toBe(5);
    expect(before.reviewItems).toHaveLength(0);
    expect(before.newItems).toHaveLength(0);
    expect(before.canExtraBatch).toBe(true);

    const extra = await service.requestExtraBatch({ accountId: 'acc_00000001', now });
    expect(extra.addedReviewCount).toBe(1);
    expect(extra.addedNewCount).toBe(3);
    expect(addExtraSlots).toHaveBeenCalledTimes(1);
    expect(extra.reviewItems.map((item) => item.taskId)).toEqual(['tsk_rev_1']);
    expect(extra.newItems.map((item) => item.taskId)).toEqual([
      'tsk_new_1',
      'tsk_new_a',
      'tsk_new_b',
    ]);

    // When all tasks are mastered and no stat exists, requestExtraBatch adds 0
    currentStat = null;
    (
      taskProgressMapper.listByAccount as jest.MockedFunction<
        TaskProgressMapper['listByAccount']
      >
    ).mockResolvedValue(
      activeTasksOk.map((t) =>
        makeProgressRow({
          task_id: t.id,
          task_group_id: 'grp_ok',
          status: 'MASTERED',
          next_due_date: null,
        }),
      ),
    );
    addExtraSlots.mockClear();
    const emptyExtra = await service.requestExtraBatch({
      accountId: 'acc_00000001',
      now,
    });
    expect(emptyExtra.addedReviewCount).toBe(0);
    expect(emptyExtra.addedNewCount).toBe(0);
    expect(emptyExtra.canExtraBatch).toBe(false);
    expect(addExtraSlots).not.toHaveBeenCalled();
  });

  it('updates study settings with audit log and returns 404 when account is missing', async () => {
    const db = createMockDb();
    const auditLogs: InsertComplianceAuditLogInput[] = [];
    const updateStudySettingsMock = jest.fn<UserProfileMapper['updateStudySettings']>();

    const service = new StudyQueueService({
      db,
      userProfileMapper: {
        updateStudySettings: updateStudySettingsMock,
      } as unknown as UserProfileMapper,
      subscriptionMapper: {} as SubscriptionMapper,
      taskGroupMapper: {} as TaskGroupMapper,
      taskMapper: {} as TaskMapper,
      taskProgressMapper: {} as TaskProgressMapper,
      dailyStudyStatMapper: {} as DailyStudyStatMapper,
      complianceAuditLogMapper: {
        insert: jest.fn(async (input: InsertComplianceAuditLogInput) => {
          auditLogs.push(input);
          return input;
        }),
      } as unknown as ComplianceAuditLogMapper,
    });

    updateStudySettingsMock.mockResolvedValueOnce(null);
    await expect(
      service.updateStudySettings({
        accountId: 'missing_acc',
        dailyNewLimit: 3,
        dailyReviewLimit: 10,
      }),
    ).rejects.toMatchObject({
      statusCode: 404,
      errorCode: 'ACCOUNT_NOT_FOUND',
    });

    const updatedProfile = makeProfile({
      daily_new_limit: 4,
      daily_review_limit: 12,
      fuzzy_pinyin_enabled: true,
    });
    updateStudySettingsMock.mockResolvedValueOnce(updatedProfile);
    const res1 = await service.updateStudySettings({
      accountId: 'acc_00000001',
      dailyNewLimit: 4,
      dailyReviewLimit: 12,
      fuzzyPinyinEnabled: true,
    });
    expect(res1).toBe(updatedProfile);
    expect(auditLogs[0]).toMatchObject({
      accountId: 'acc_00000001',
      actorId: 'acc_00000001',
      eventType: 'STUDY_SETTINGS_UPDATED',
      payload: {
        daily_new_limit: 4,
        daily_review_limit: 12,
        fuzzy_pinyin_enabled: true,
      },
    });

    updateStudySettingsMock.mockResolvedValueOnce(updatedProfile);
    await service.updateStudySettings({
      accountId: 'acc_00000001',
      dailyNewLimit: 4,
      dailyReviewLimit: 12,
    });
    expect(auditLogs[1]?.payload).toEqual({
      daily_new_limit: 4,
      daily_review_limit: 12,
    });
  });
});

describe('StudyHeartbeatService', () => {
  function createHeartbeatHarness(initial?: DailyStudyStatRow | null) {
    const store = new Map<string, DailyStudyStatRow>();
    if (initial) {
      store.set(`${initial.account_id}:${initial.study_date}`, { ...initial });
    }

    const dailyStudyStatMapper = {
      findByAccountAndDate: jest.fn(async (accountId: string, studyDate: string) => {
        const found = store.get(`${accountId}:${studyDate}`);
        return found ? { ...found } : null;
      }),
      upsertHeartbeat: jest.fn(async (input: UpsertHeartbeatInput) => {
        const key = `${input.accountId}:${input.studyDate}`;
        const existing = store.get(key);
        if (existing?.recent_heartbeat_batches.includes(input.batchId)) {
          return null;
        }
        const batches = [...(existing?.recent_heartbeat_batches ?? []), input.batchId].slice(-20);
        const updated = makeDailyStat({
          ...(existing ?? { id: input.id, account_id: input.accountId, study_date: input.studyDate }),
          effective_study_sec: (existing?.effective_study_sec ?? 0) + input.deltaSec,
          recent_heartbeat_batches: batches,
        });
        store.set(key, updated);
        return { ...updated };
      }),
      recordAttemptCompletion: jest.fn(
        async (input: RecordAttemptCompletionInput) => {
        const key = `${input.accountId}:${input.studyDate}`;
        const existing = store.get(key) ?? makeDailyStat({ id: input.id, account_id: input.accountId, study_date: input.studyDate });
        const updated = makeDailyStat({
          ...existing,
          all_planned_cleared: existing.all_planned_cleared || input.allPlannedCleared,
          heatmap_level: Math.max(existing.heatmap_level, input.heatmapLevel) as DailyStudyStatRow['heatmap_level'],
        });
        store.set(key, updated);
        return { ...updated };
      }),
    } as unknown as DailyStudyStatMapper;

    const service = new StudyHeartbeatService({ dailyStudyStatMapper });
    return { service, store };
  }

  const fixedNow = new Date('2026-12-27T04:00:00.000Z'); // 2026-12-27 12:00 CST

  it('rejects delta outside 1..90, future dates, and expired dates (< yesterday)', async () => {
    const { service } = createHeartbeatHarness();

    await expect(
      service.recordHeartbeat({
        accountId: 'acc_00000001',
        batchId: 'b1',
        studyDate: '2026-12-27',
        deltaSec: 0,
        now: fixedNow,
      }),
    ).rejects.toMatchObject({
      statusCode: 400,
      errorCode: 'INVALID_HEARTBEAT_DELTA',
    });

    await expect(
      service.recordHeartbeat({
        accountId: 'acc_00000001',
        batchId: 'b2',
        studyDate: '2026-12-27',
        deltaSec: 91,
        now: fixedNow,
      }),
    ).rejects.toMatchObject({
      statusCode: 400,
      errorCode: 'INVALID_HEARTBEAT_DELTA',
    });

    await expect(
      service.recordHeartbeat({
        accountId: 'acc_00000001',
        batchId: 'b3',
        studyDate: '2026-12-28',
        deltaSec: 30,
        now: fixedNow,
      }),
    ).rejects.toMatchObject({
      statusCode: 400,
      errorCode: 'INVALID_HEARTBEAT_DATE',
    });

    await expect(
      service.recordHeartbeat({
        accountId: 'acc_00000001',
        batchId: 'b4',
        studyDate: '2026-12-25',
        deltaSec: 30,
        now: fixedNow,
      }),
    ).rejects.toMatchObject({
      statusCode: 422,
      errorCode: 'HEARTBEAT_STUDY_DATE_EXPIRED',
    });
  });

  it('deduplicates repeated batch_id and recomputes heatmap_level across thresholds', async () => {
    const { service } = createHeartbeatHarness();

    const first = await service.recordHeartbeat({
      accountId: 'acc_00000001',
      batchId: 'b1',
      studyDate: '2026-12-27',
      deltaSec: 90,
      now: fixedNow,
    });
    expect(first.applied).toBe(true);
    expect(first.effectiveStudySec).toBe(90);
    expect(first.heatmapLevel).toBe(0);

    const dup = await service.recordHeartbeat({
      accountId: 'acc_00000001',
      batchId: 'b1',
      studyDate: '2026-12-27',
      deltaSec: 90,
      now: fixedNow,
    });
    expect(dup.applied).toBe(false);
    expect(dup.duplicated).toBe(true);
    expect(dup.effectiveStudySec).toBe(90);

    const second = await service.recordHeartbeat({
      accountId: 'acc_00000001',
      batchId: 'b2',
      studyDate: '2026-12-27',
      deltaSec: 90,
      now: fixedNow,
    });
    expect(second.effectiveStudySec).toBe(180);
    expect(second.heatmapLevel).toBe(1);
  });

  it('caps yesterday catch-up heartbeats at 180 seconds total', async () => {
    const { service } = createHeartbeatHarness();

    const r1 = await service.recordHeartbeat({
      accountId: 'acc_00000001',
      batchId: 'y1',
      studyDate: '2026-12-26',
      deltaSec: 90,
      now: fixedNow,
    });
    const r2 = await service.recordHeartbeat({
      accountId: 'acc_00000001',
      batchId: 'y2',
      studyDate: '2026-12-26',
      deltaSec: 90,
      now: fixedNow,
    });
    const r3 = await service.recordHeartbeat({
      accountId: 'acc_00000001',
      batchId: 'y3',
      studyDate: '2026-12-26',
      deltaSec: 90,
      now: fixedNow,
    });

    expect(r1.clampedDeltaSec).toBe(90);
    expect(r2.clampedDeltaSec).toBe(90);
    expect(r3.applied).toBe(false);
    expect(r3.clampedDeltaSec).toBe(0);
    expect(r3.effectiveStudySec).toBe(180);
  });

  it('soft-caps daily effective study seconds at 14400', async () => {
    const { service } = createHeartbeatHarness(
      makeDailyStat({
        study_date: '2026-12-27',
        effective_study_sec: MAX_DAILY_EFFECTIVE_STUDY_SEC - 20,
        heatmap_level: 3,
      }),
    );

    const res = await service.recordHeartbeat({
      accountId: 'acc_00000001',
      batchId: 'cap1',
      studyDate: '2026-12-27',
      deltaSec: 60,
      now: fixedNow,
    });

    expect(res.applied).toBe(true);
    expect(res.clampedDeltaSec).toBe(20);
    expect(res.effectiveStudySec).toBe(MAX_DAILY_EFFECTIVE_STUDY_SEC);
  });
});
