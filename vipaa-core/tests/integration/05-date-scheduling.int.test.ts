/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { AttemptRecordMapper } from '../../src/db/AttemptRecordMapper.js';
import { ComplianceAuditLogMapper } from '../../src/db/ComplianceAuditLogMapper.js';
import { DailyAiQuotaMapper } from '../../src/db/DailyAiQuotaMapper.js';
import { DailyGlobalAiCostMapper } from '../../src/db/DailyGlobalAiCostMapper.js';
import { DailyStudyStatMapper } from '../../src/db/DailyStudyStatMapper.js';
import { TaskGroupMapper } from '../../src/db/TaskGroupMapper.js';
import { TaskMapper } from '../../src/db/TaskMapper.js';
import { TaskProgressMapper } from '../../src/db/TaskProgressMapper.js';
import { UserProfileMapper } from '../../src/db/UserProfileMapper.js';
import { SubscriptionMapper } from '../../src/db/SubscriptionMapper.js';
import { StudyStatsService } from '../../src/modules/stats/StudyStatsService.js';
import { StudyQueueService } from '../../src/modules/study/StudyQueueService.js';
import { TaskProgressService } from '../../src/modules/study/TaskProgressService.js';
import {
  createEphemeralPgContext,
  type PgTestContext,
} from './helpers/pgTestHarness.js';
import {
  seedDailyStudyStat,
  seedSubscription,
  seedTaskGroup,
  seedTaskProgress,
  seedTaskWithSteps,
  seedUserProfile,
} from './helpers/seedFactory.js';

const FIXED_NOW = new Date('2026-12-28T04:00:00.000Z');
const TODAY = '2026-12-28';

function requireDefined<T>(value: T | null | undefined, label: string): T {
  if (value === null || value === undefined) {
    throw new Error(`${label}_MISSING`);
  }
  return value;
}

function expectDateString(value: unknown, expected: string): void {
  expect(typeof value).toBe('string');
  expect(value).toBe(expected);
}

describe('L3 PostgreSQL DATE parsing and review scheduling against real PostgreSQL', () => {
  let ctx: PgTestContext;

  let taskProgressMapper: TaskProgressMapper;
  let dailyStudyStatMapper: DailyStudyStatMapper;
  let dailyAiQuotaMapper: DailyAiQuotaMapper;
  let dailyGlobalAiCostMapper: DailyGlobalAiCostMapper;
  let attemptRecordMapper: AttemptRecordMapper;
  let userProfileMapper: UserProfileMapper;
  let subscriptionMapper: SubscriptionMapper;
  let taskGroupMapper: TaskGroupMapper;
  let taskMapper: TaskMapper;
  let complianceAuditLogMapper: ComplianceAuditLogMapper;

  let studyQueueService: StudyQueueService;
  let taskProgressService: TaskProgressService;
  let studyStatsService: StudyStatsService;

  beforeAll(async () => {
    ctx = await createEphemeralPgContext('datescheduling');

    taskProgressMapper = new TaskProgressMapper(ctx.db);
    dailyStudyStatMapper = new DailyStudyStatMapper(ctx.db);
    dailyAiQuotaMapper = new DailyAiQuotaMapper(ctx.db);
    dailyGlobalAiCostMapper = new DailyGlobalAiCostMapper(ctx.db);
    attemptRecordMapper = new AttemptRecordMapper(ctx.db);
    userProfileMapper = new UserProfileMapper(ctx.db);
    subscriptionMapper = new SubscriptionMapper(ctx.db);
    taskGroupMapper = new TaskGroupMapper(ctx.db);
    taskMapper = new TaskMapper(ctx.db);
    complianceAuditLogMapper = new ComplianceAuditLogMapper(ctx.db);

    studyQueueService = new StudyQueueService({
      db: ctx.db,
      userProfileMapper,
      subscriptionMapper,
      taskGroupMapper,
      taskMapper,
      taskProgressMapper,
      dailyStudyStatMapper,
      complianceAuditLogMapper,
    });
    taskProgressService = new TaskProgressService({
      db: ctx.db,
      taskProgressMapper,
      attemptRecordMapper,
      taskMapper,
      taskGroupMapper,
      subscriptionMapper,
      complianceAuditLogMapper,
    });
    studyStatsService = new StudyStatsService({
      dailyStudyStatMapper,
      attemptRecordMapper,
    });
  });

  afterAll(async () => {
    await ctx.assertInvariantsClean();
    await ctx.dispose();
  });

  describe('DATE column type contract', () => {
    it('TaskProgressMapper returns DATE columns as YYYY-MM-DD strings on insert, update, and read', async () => {
      await seedUserProfile(ctx.db, {
        accountId: 'ACCINT050001',
        nickname: 'Date Mapper User',
      });
      await seedTaskGroup(ctx.db, {
        id: 'GRPINT050001',
        creatorAccountId: 'ACCINT050001',
        title: 'Date Mapper Group',
        visibility: 'PUBLIC',
        status: 'PUBLISHED',
        activeTaskCount: 1,
      });
      await seedTaskWithSteps(ctx.db, {
        id: 'TSKINT050001',
        taskGroupId: 'GRPINT050001',
        title: 'Date Mapper Task',
      });

      const deferredAt = new Date('2026-12-28T01:00:00.000Z');
      const inserted = await taskProgressMapper.upsertProgress({
        id: 'TPRINT050001',
        accountId: 'ACCINT050001',
        taskGroupId: 'GRPINT050001',
        taskId: 'TSKINT050001',
        currentStepOrder: 1,
        status: 'LEARNING',
        completedReviewRounds: 1,
        nextDueDate: '2026-12-28',
        firstFailedDate: '2026-12-27',
        deferredToTailDate: '2026-12-28',
        deferredAt,
      });
      expectDateString(inserted.next_due_date, '2026-12-28');
      expectDateString(inserted.first_failed_date, '2026-12-27');
      expectDateString(inserted.deferred_to_tail_date, '2026-12-28');

      const found = requireDefined(
        await taskProgressMapper.findByAccountAndTask(
          'ACCINT050001',
          'TSKINT050001',
        ),
        'PROGRESS_FOUND',
      );
      expectDateString(found.next_due_date, '2026-12-28');
      expectDateString(found.first_failed_date, '2026-12-27');
      expectDateString(found.deferred_to_tail_date, '2026-12-28');

      const listed = (await taskProgressMapper.listByAccount('ACCINT050001')).find(
        (row) => row.task_id === 'TSKINT050001',
      );
      const listedRow = requireDefined(listed, 'PROGRESS_LISTED');
      expectDateString(listedRow.next_due_date, '2026-12-28');
      expectDateString(listedRow.first_failed_date, '2026-12-27');
      expectDateString(listedRow.deferred_to_tail_date, '2026-12-28');

      const deferredResult = await taskProgressMapper.setDeferredToTail(
        'ACCINT050001',
        'TSKINT050001',
        '2026-12-29',
        deferredAt,
      );
      const deferredRow = requireDefined(deferredResult, 'PROGRESS_DEFERRED');
      expectDateString(deferredRow.deferred_to_tail_date, '2026-12-29');
      expectDateString(deferredRow.next_due_date, '2026-12-28');
      expectDateString(deferredRow.first_failed_date, '2026-12-27');

      const afterDefer = requireDefined(
        await taskProgressMapper.findByAccountAndTask(
          'ACCINT050001',
          'TSKINT050001',
        ),
        'PROGRESS_AFTER_DEFER',
      );
      expectDateString(afterDefer.deferred_to_tail_date, '2026-12-29');
      expectDateString(afterDefer.next_due_date, '2026-12-28');
      expectDateString(afterDefer.first_failed_date, '2026-12-27');

      const updated = await taskProgressMapper.upsertProgress({
        id: 'TPRINT050001',
        accountId: 'ACCINT050001',
        taskGroupId: 'GRPINT050001',
        taskId: 'TSKINT050001',
        currentStepOrder: 1,
        status: 'LEARNING',
        completedReviewRounds: 2,
        nextDueDate: '2026-12-31',
        firstFailedDate: null,
        deferredToTailDate: null,
        deferredAt: null,
      });
      expect(updated.id).toBe('TPRINT050001');
      expectDateString(updated.next_due_date, '2026-12-31');
      expect(updated.first_failed_date).toBeNull();
      expect(updated.deferred_to_tail_date).toBeNull();

      const afterUpdate = requireDefined(
        await taskProgressMapper.findByAccountAndTask(
          'ACCINT050001',
          'TSKINT050001',
        ),
        'PROGRESS_AFTER_UPDATE',
      );
      expect(afterUpdate.completed_review_rounds).toBe(2);
      expectDateString(afterUpdate.next_due_date, '2026-12-31');
      expect(afterUpdate.first_failed_date).toBeNull();
      expect(afterUpdate.deferred_to_tail_date).toBeNull();
    });

    it('DailyStudyStatMapper returns study_date as a YYYY-MM-DD string', async () => {
      await seedUserProfile(ctx.db, {
        accountId: 'ACCINT050002',
        nickname: 'Study Stat Date User',
      });

      const recorded = await dailyStudyStatMapper.recordAttemptCompletion({
        id: 'DSTINT050001',
        accountId: 'ACCINT050002',
        studyDate: '2026-12-28',
        attemptDelta: 1,
        plannedCompletedDelta: 1,
        plannedReviewCompletedDelta: 0,
        plannedNewCompletedDelta: 1,
        allPlannedCleared: false,
        heatmapLevel: 1,
      });
      expectDateString(recorded.study_date, '2026-12-28');

      const found = requireDefined(
        await dailyStudyStatMapper.findByAccountAndDate(
          'ACCINT050002',
          '2026-12-28',
        ),
        'STUDY_STAT_FOUND',
      );
      expectDateString(found.study_date, '2026-12-28');

      const range = await dailyStudyStatMapper.listByAccountAndDateRange(
        'ACCINT050002',
        '2026-12-27',
        '2026-12-28',
      );
      expect(range).toHaveLength(1);
      expectDateString(range[0]?.study_date, '2026-12-28');
    });

    it('DailyAiQuotaMapper returns quota_date as a YYYY-MM-DD string', async () => {
      await seedUserProfile(ctx.db, {
        accountId: 'ACCINT050003',
        nickname: 'Quota Date User',
      });

      const quota = await dailyAiQuotaMapper.incrementVoiceSec(
        'QUOINT050001',
        'ACCINT050003',
        '2026-12-28',
        30,
      );
      expectDateString(quota.quota_date, '2026-12-28');

      const found = requireDefined(
        await dailyAiQuotaMapper.findByAccountAndDate(
          'ACCINT050003',
          '2026-12-28',
        ),
        'QUOTA_FOUND',
      );
      expectDateString(found.quota_date, '2026-12-28');
    });

    it('DailyGlobalAiCostMapper returns cost_date as a YYYY-MM-DD string', async () => {
      const cost = await dailyGlobalAiCostMapper.incrementCost({
        costDate: '2026-12-28',
        asrUsedSecDelta: 5,
        estimatedCostFenDelta: 3,
      });
      expectDateString(cost.cost_date, '2026-12-28');

      const found = requireDefined(
        await dailyGlobalAiCostMapper.findByDate('2026-12-28'),
        'GLOBAL_COST_FOUND',
      );
      expectDateString(found.cost_date, '2026-12-28');
    });
  });

  describe('StudyQueueService due review restoration', () => {
    beforeAll(async () => {
      await seedUserProfile(ctx.db, {
        accountId: 'ACCINT050020',
        nickname: 'Queue Creator',
      });
      await seedUserProfile(ctx.db, {
        accountId: 'ACCINT050021',
        nickname: 'Queue Learner Full',
        dailyNewLimit: 2,
        dailyReviewLimit: 5,
      });
      await seedUserProfile(ctx.db, {
        accountId: 'ACCINT050022',
        nickname: 'Queue Learner Limited',
        dailyNewLimit: 2,
        dailyReviewLimit: 1,
      });
      await seedTaskGroup(ctx.db, {
        id: 'GRPINT050020',
        creatorAccountId: 'ACCINT050020',
        title: 'Queue Date Group',
        category: 'SPACED_REPETITION',
        visibility: 'PUBLIC',
        status: 'PUBLISHED',
        activeTaskCount: 4,
      });
      await seedTaskWithSteps(ctx.db, {
        id: 'TSKINT050021',
        taskGroupId: 'GRPINT050020',
        sortOrder: 1,
        title: 'Due Today Task',
      });
      await seedTaskWithSteps(ctx.db, {
        id: 'TSKINT050022',
        taskGroupId: 'GRPINT050020',
        sortOrder: 2,
        title: 'Overdue Task',
      });
      await seedTaskWithSteps(ctx.db, {
        id: 'TSKINT050023',
        taskGroupId: 'GRPINT050020',
        sortOrder: 3,
        title: 'Deferred Tail Task',
      });
      await seedTaskWithSteps(ctx.db, {
        id: 'TSKINT050024',
        taskGroupId: 'GRPINT050020',
        sortOrder: 4,
        title: 'Future Due Task',
      });
      await seedSubscription(ctx.db, {
        id: 'SUBINT050021',
        accountId: 'ACCINT050021',
        taskGroupId: 'GRPINT050020',
      });
      await seedSubscription(ctx.db, {
        id: 'SUBINT050022',
        accountId: 'ACCINT050022',
        taskGroupId: 'GRPINT050020',
      });

      const accounts = [
        { accountId: 'ACCINT050021', progressPrefix: 'TPRINT05020' },
        { accountId: 'ACCINT050022', progressPrefix: 'TPRINT05021' },
      ];
      for (const account of accounts) {
        await seedTaskProgress(ctx.db, {
          id: `${account.progressPrefix}1`,
          accountId: account.accountId,
          taskGroupId: 'GRPINT050020',
          taskId: 'TSKINT050021',
          status: 'LEARNING',
          completedReviewRounds: 1,
          nextDueDate: TODAY,
        });
        await seedTaskProgress(ctx.db, {
          id: `${account.progressPrefix}2`,
          accountId: account.accountId,
          taskGroupId: 'GRPINT050020',
          taskId: 'TSKINT050022',
          status: 'LEARNING',
          completedReviewRounds: 2,
          nextDueDate: '2026-12-27',
        });
        await seedTaskProgress(ctx.db, {
          id: `${account.progressPrefix}3`,
          accountId: account.accountId,
          taskGroupId: 'GRPINT050020',
          taskId: 'TSKINT050023',
          status: 'LEARNING',
          completedReviewRounds: 1,
          nextDueDate: TODAY,
          deferredToTailDate: TODAY,
          deferredAt: new Date('2026-12-28T01:00:00.000Z'),
        });
        await seedTaskProgress(ctx.db, {
          id: `${account.progressPrefix}4`,
          accountId: account.accountId,
          taskGroupId: 'GRPINT050020',
          taskId: 'TSKINT050024',
          status: 'LEARNING',
          completedReviewRounds: 0,
          nextDueDate: '2026-12-29',
        });
      }
    });

    it('restores due LEARNING reviews, excludes future due tasks, and respects deferred-to-tail markers', async () => {
      const queue = await studyQueueService.buildTodayQueue({
        accountId: 'ACCINT050021',
        now: FIXED_NOW,
      });

      expect(queue.studyDate).toBe(TODAY);
      expect(queue.dailyReviewLimit).toBe(5);
      expect(queue.reviewItems.map((item) => item.taskId)).toEqual([
        'TSKINT050021',
        'TSKINT050022',
        'TSKINT050023',
      ]);
      expect(queue.newItems).toEqual([]);
      expect(queue.totalDueReviewCount).toBe(3);
      expect(queue.totalUnstartedNewCount).toBe(0);
      expect(queue.overflowReviewCount).toBe(0);

      const dueToday = requireDefined(
        queue.reviewItems.find((item) => item.taskId === 'TSKINT050021'),
        'QUEUE_DUE_TODAY',
      );
      expect(dueToday.bucket).toBe('REVIEW');
      expectDateString(dueToday.nextDueDate, TODAY);
      expect(dueToday.isDeferredToTail).toBe(false);

      const overdue = requireDefined(
        queue.reviewItems.find((item) => item.taskId === 'TSKINT050022'),
        'QUEUE_OVERDUE',
      );
      expect(overdue.bucket).toBe('REVIEW');
      expectDateString(overdue.nextDueDate, '2026-12-27');
      expect(overdue.isDeferredToTail).toBe(false);

      const deferred = requireDefined(
        queue.reviewItems.find((item) => item.taskId === 'TSKINT050023'),
        'QUEUE_DEFERRED',
      );
      expect(deferred.bucket).toBe('REVIEW');
      expectDateString(deferred.nextDueDate, TODAY);
      expect(deferred.isDeferredToTail).toBe(true);
      expect(queue.reviewItems[queue.reviewItems.length - 1]?.taskId).toBe(
        'TSKINT050023',
      );

      const deferredProgress = requireDefined(
        await taskProgressMapper.findByAccountAndTask(
          'ACCINT050021',
          'TSKINT050023',
        ),
        'QUEUE_DEFERRED_PROGRESS',
      );
      const deferredToTailDate = deferredProgress.deferred_to_tail_date;
      expectDateString(deferredToTailDate, TODAY);

      const allItemIds = [...queue.reviewItems, ...queue.newItems].map(
        (item) => item.taskId,
      );
      expect(allItemIds).not.toContain('TSKINT050024');
    });

    it('truncates selected due reviews using dailyReviewLimit without leaking future tasks', async () => {
      const queue = await studyQueueService.buildTodayQueue({
        accountId: 'ACCINT050022',
        now: FIXED_NOW,
      });

      expect(queue.dailyReviewLimit).toBe(1);
      expect(queue.reviewItems).toHaveLength(1);
      expect(queue.reviewItems[0]?.taskId).toBe('TSKINT050021');
      expect(queue.reviewItems[0]?.bucket).toBe('REVIEW');
      expectDateString(queue.reviewItems[0]?.nextDueDate, TODAY);
      expect(queue.newItems).toEqual([]);
      expect(queue.totalDueReviewCount).toBe(3);
      expect(queue.overflowReviewCount).toBe(2);
      expect(queue.totalUnstartedNewCount).toBe(0);
    });
  });

  describe('TaskProgressService.advance review scheduling', () => {
    beforeAll(async () => {
      await seedUserProfile(ctx.db, {
        accountId: 'ACCINT050030',
        nickname: 'Advance Date User',
      });
      await seedTaskGroup(ctx.db, {
        id: 'GRPINT050030',
        creatorAccountId: 'ACCINT050030',
        title: 'Advance Date Group',
        category: 'SPACED_REPETITION',
        visibility: 'PRIVATE',
        status: 'PUBLISHED',
        activeTaskCount: 4,
      });
      await seedTaskWithSteps(ctx.db, {
        id: 'TSKINT050031',
        taskGroupId: 'GRPINT050030',
        title: 'Advance Passed Task',
      });
      await seedTaskWithSteps(ctx.db, {
        id: 'TSKINT050032',
        taskGroupId: 'GRPINT050030',
        title: 'Advance Failed Task',
      });
      await seedTaskWithSteps(ctx.db, {
        id: 'TSKINT050033',
        taskGroupId: 'GRPINT050030',
        title: 'Advance Rollback Task',
      });
      await seedTaskWithSteps(ctx.db, {
        id: 'TSKINT050034',
        taskGroupId: 'GRPINT050030',
        title: 'Advance Future Task',
      });
    });

    it('advances a due LEARNING task to the next round (+3 days)', async () => {
      await seedTaskProgress(ctx.db, {
        id: 'TPRINT050301',
        accountId: 'ACCINT050030',
        taskGroupId: 'GRPINT050030',
        taskId: 'TSKINT050031',
        status: 'LEARNING',
        completedReviewRounds: 0,
        nextDueDate: TODAY,
      });

      const result = await taskProgressService.advance({
        accountId: 'ACCINT050030',
        taskGroupId: 'GRPINT050030',
        taskId: 'TSKINT050031',
        category: 'SPACED_REPETITION',
        minReviewRounds: 5,
        passed: true,
        isManualOverride: false,
        isFreePractice: false,
        now: FIXED_NOW,
      });

      expect(result.outcome).toBe('ADVANCED_NEXT_ROUND');
      expect(result.nextDueDate).toBe('2026-12-31');
      expect(result.nextIntervalDays).toBe(3);
      expect(result.countsTowardPlan).toBe(true);
      expect(result.planBucket).toBe('REVIEW');
      expect(result.canRestartReview).toBe(false);
      expect(result.progress.completed_review_rounds).toBe(1);
      expectDateString(result.progress.next_due_date, '2026-12-31');
      expect(result.progress.first_failed_date).toBeNull();

      const row = requireDefined(
        await taskProgressMapper.findByAccountAndTask(
          'ACCINT050030',
          'TSKINT050031',
        ),
        'ADVANCED_ROW',
      );
      expect(row.completed_review_rounds).toBe(1);
      expect(row.status).toBe('LEARNING');
      expectDateString(row.next_due_date, '2026-12-31');
      expect(row.first_failed_date).toBeNull();
    });

    it('records first_failed_date as a YYYY-MM-DD string when a due LEARNING task fails', async () => {
      await seedTaskProgress(ctx.db, {
        id: 'TPRINT050302',
        accountId: 'ACCINT050030',
        taskGroupId: 'GRPINT050030',
        taskId: 'TSKINT050032',
        status: 'LEARNING',
        completedReviewRounds: 0,
        nextDueDate: TODAY,
      });

      const result = await taskProgressService.advance({
        accountId: 'ACCINT050030',
        taskGroupId: 'GRPINT050030',
        taskId: 'TSKINT050032',
        category: 'SPACED_REPETITION',
        minReviewRounds: 5,
        passed: false,
        isManualOverride: false,
        isFreePractice: false,
        now: FIXED_NOW,
      });

      expect(result.outcome).toBe('NOT_PASSED_RETRY');
      expect(result.nextDueDate).toBe(TODAY);
      expect(result.countsTowardPlan).toBe(false);
      expect(result.planBucket).toBeNull();
      expectDateString(result.progress.next_due_date, TODAY);
      expectDateString(result.progress.first_failed_date, TODAY);

      const row = requireDefined(
        await taskProgressMapper.findByAccountAndTask(
          'ACCINT050030',
          'TSKINT050032',
        ),
        'FAILED_ROW',
      );
      expect(row.status).toBe('LEARNING');
      expect(row.completed_review_rounds).toBe(0);
      expectDateString(row.next_due_date, TODAY);
      expectDateString(row.first_failed_date, TODAY);
    });

    it('rolls back via CONSOLIDATED_ROLLBACK when passing after a same-day failure', async () => {
      await seedTaskProgress(ctx.db, {
        id: 'TPRINT050303',
        accountId: 'ACCINT050030',
        taskGroupId: 'GRPINT050030',
        taskId: 'TSKINT050033',
        status: 'LEARNING',
        completedReviewRounds: 1,
        nextDueDate: TODAY,
        firstFailedDate: TODAY,
      });

      const result = await taskProgressService.advance({
        accountId: 'ACCINT050030',
        taskGroupId: 'GRPINT050030',
        taskId: 'TSKINT050033',
        category: 'SPACED_REPETITION',
        minReviewRounds: 5,
        passed: true,
        isManualOverride: false,
        isFreePractice: false,
        now: FIXED_NOW,
      });

      expect(result.outcome).toBe('CONSOLIDATED_ROLLBACK');
      expect(result.nextDueDate).toBe('2026-12-29');
      expect(result.nextIntervalDays).toBe(1);
      expect(result.countsTowardPlan).toBe(true);
      expect(result.planBucket).toBe('REVIEW');
      expect(result.progress.completed_review_rounds).toBe(0);
      expectDateString(result.progress.next_due_date, '2026-12-29');
      expect(result.progress.first_failed_date).toBeNull();

      const row = requireDefined(
        await taskProgressMapper.findByAccountAndTask(
          'ACCINT050030',
          'TSKINT050033',
        ),
        'ROLLBACK_ROW',
      );
      expect(row.status).toBe('LEARNING');
      expect(row.completed_review_rounds).toBe(0);
      expectDateString(row.next_due_date, '2026-12-29');
      expect(row.first_failed_date).toBeNull();
    });

    it('keeps future-due LEARNING scheduling fields untouched on free practice', async () => {
      const deferredAt = new Date('2026-12-27T02:00:00.000Z');
      await seedTaskProgress(ctx.db, {
        id: 'TPRINT050304',
        accountId: 'ACCINT050030',
        taskGroupId: 'GRPINT050030',
        taskId: 'TSKINT050034',
        status: 'LEARNING',
        completedReviewRounds: 2,
        nextDueDate: '2026-12-29',
        firstFailedDate: null,
        deferredToTailDate: '2026-12-27',
        deferredAt,
      });

      const before = requireDefined(
        await taskProgressMapper.findByAccountAndTask(
          'ACCINT050030',
          'TSKINT050034',
        ),
        'FUTURE_BEFORE',
      );
      expectDateString(before.next_due_date, '2026-12-29');
      expectDateString(before.deferred_to_tail_date, '2026-12-27');

      const result = await taskProgressService.advance({
        accountId: 'ACCINT050030',
        taskGroupId: 'GRPINT050030',
        taskId: 'TSKINT050034',
        category: 'SPACED_REPETITION',
        minReviewRounds: 5,
        passed: true,
        isManualOverride: false,
        isFreePractice: true,
        now: FIXED_NOW,
      });

      expect(result.outcome).toBe('FREE_PRACTICE_RECORDED');
      expect(result.nextDueDate).toBe('2026-12-29');
      expect(result.nextIntervalDays).toBeNull();
      expect(result.countsTowardPlan).toBe(false);
      expect(result.planBucket).toBeNull();
      expect(result.canRestartReview).toBe(false);
      expectDateString(result.progress.next_due_date, '2026-12-29');

      const after = requireDefined(
        await taskProgressMapper.findByAccountAndTask(
          'ACCINT050030',
          'TSKINT050034',
        ),
        'FUTURE_AFTER',
      );
      expect(after.status).toBe(before.status);
      expect(after.completed_review_rounds).toBe(before.completed_review_rounds);
      expectDateString(after.next_due_date, '2026-12-29');
      expect(after.first_failed_date).toBe(before.first_failed_date);
      expectDateString(after.deferred_to_tail_date, '2026-12-27');
      expect(after.deferred_at?.getTime()).toBe(before.deferred_at?.getTime());
    });
  });

  describe('StudyStatsService date-key alignment', () => {
    it('builds the Beijing heatmap, streak, and today key from DATE strings', async () => {
      await seedUserProfile(ctx.db, {
        accountId: 'ACCINT050040',
        nickname: 'Stats Date User',
      });
      await seedDailyStudyStat(ctx.db, {
        id: 'DSTINT050401',
        accountId: 'ACCINT050040',
        studyDate: '2026-12-27',
        effectiveStudySec: 400,
        attemptCount: 3,
        plannedCompletedCount: 2,
        allPlannedCleared: false,
        heatmapLevel: 2,
      });
      await seedDailyStudyStat(ctx.db, {
        id: 'DSTINT050402',
        accountId: 'ACCINT050040',
        studyDate: '2026-12-28',
        effectiveStudySec: 200,
        attemptCount: 2,
        plannedCompletedCount: 1,
        allPlannedCleared: true,
        heatmapLevel: 1,
      });

      const overview = await studyStatsService.getOverview({
        accountId: 'ACCINT050040',
        days: 14,
        now: FIXED_NOW,
      });

      expect(overview.today).toBe(TODAY);
      expect(overview.days).toBe(14);
      expect(overview.heatmap).toHaveLength(14);
      expect(overview.heatmap[0]?.date).toBe('2026-12-15');

      const lastDay = requireDefined(
        overview.heatmap[overview.heatmap.length - 1],
        'HEATMAP_LAST_DAY',
      );
      expect(lastDay).toEqual({
        date: '2026-12-28',
        effective_study_sec: 200,
        attempt_count: 2,
        all_planned_cleared: true,
        heatmap_level: 1,
      });

      const previousDay = requireDefined(
        overview.heatmap[overview.heatmap.length - 2],
        'HEATMAP_PREVIOUS_DAY',
      );
      expect(previousDay).toEqual({
        date: '2026-12-27',
        effective_study_sec: 400,
        attempt_count: 3,
        all_planned_cleared: false,
        heatmap_level: 2,
      });

      expect(overview.current_streak_days).toBe(2);
      expect(overview.today_effective_study_sec).toBe(200);
      expect(overview.today_remaining_sec_to_light).toBe(0);
    });
  });
});
