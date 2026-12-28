/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { describe, expect, it, jest } from '@jest/globals';
import type { DatabaseService } from '@topeetop/shared-core';
import type { DbClient } from '../../src/db/BaseMapper.js';
import type {
  ComplianceAuditLogMapper,
  InsertComplianceAuditLogInput,
} from '../../src/db/ComplianceAuditLogMapper.js';
import type { DailyStudyStatMapper } from '../../src/db/DailyStudyStatMapper.js';
import type { SubscriptionMapper } from '../../src/db/SubscriptionMapper.js';
import type { TaskGroupMapper } from '../../src/db/TaskGroupMapper.js';
import type { TaskMapper } from '../../src/db/TaskMapper.js';
import type { TaskProgressMapper } from '../../src/db/TaskProgressMapper.js';
import type {
  UpdateStudySettingsInput,
  UserProfileMapper,
} from '../../src/db/UserProfileMapper.js';
import {
  computeExtraBatchSlots,
  selectAndOrderNewTasks,
  sortAndTruncateDueReviews,
  StudyQueueService,
  type DueReviewCandidate,
  type GroupedUnstartedTasks,
} from '../../src/modules/study/StudyQueueService.js';
import type {
  DailyStudyStatRow,
  SubscriptionRow,
  TaskGroupRow,
  TaskProgressRow,
  TaskRow,
  UserProfileRow,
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
