/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { ApiError } from '@topeetop/shared-core';
import { AttemptMediaMapper } from '../../src/db/AttemptMediaMapper.js';
import { AttemptRecordMapper } from '../../src/db/AttemptRecordMapper.js';
import { ComplianceAuditLogMapper } from '../../src/db/ComplianceAuditLogMapper.js';
import { DailyStudyStatMapper } from '../../src/db/DailyStudyStatMapper.js';
import { SubscriptionCodeMapper } from '../../src/db/SubscriptionCodeMapper.js';
import { SubscriptionMapper } from '../../src/db/SubscriptionMapper.js';
import { TaskGroupMapper } from '../../src/db/TaskGroupMapper.js';
import { TaskMapper } from '../../src/db/TaskMapper.js';
import { TaskProgressMapper } from '../../src/db/TaskProgressMapper.js';
import { TaskStepMapper } from '../../src/db/TaskStepMapper.js';
import { UserProfileMapper } from '../../src/db/UserProfileMapper.js';
import { SubscriptionLibraryService } from '../../src/modules/content/SubscriptionLibraryService.js';
import { TaskGroupService } from '../../src/modules/content/TaskGroupService.js';
import { StudyRecordQueryService } from '../../src/modules/stats/StudyRecordQueryService.js';
import { StudyQueueService } from '../../src/modules/study/StudyQueueService.js';
import { TaskProgressService } from '../../src/modules/study/TaskProgressService.js';
import { createVipaaRuntime } from '../../src/modules/workflows/VipaaRuntime.js';
import {
  createEphemeralPgContext,
  type PgTestContext,
} from './helpers/pgTestHarness.js';
import {
  seedAttemptRecord,
  seedBaseEntities,
  seedSubscription,
  seedTaskGroup,
  seedTaskProgress,
  seedTaskWithSteps,
  seedUserProfile,
  type SeedBaseEntitiesResult,
} from './helpers/seedFactory.js';

async function expectApiError(
  promise: Promise<unknown>,
  statusCode: number,
  errorCode: string,
): Promise<ApiError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(ApiError);
    const apiError = error as ApiError;
    expect(apiError.statusCode).toBe(statusCode);
    expect(apiError.errorCode).toBe(errorCode);
    return apiError;
  }
  throw new Error(`Expected ApiError(${statusCode}, ${errorCode}) but promise resolved`);
}

describe('L3 IDOR and account isolation against real PostgreSQL', () => {
  let ctx: PgTestContext;
  let base: SeedBaseEntitiesResult;

  let userProfileMapper: UserProfileMapper;
  let complianceAuditLogMapper: ComplianceAuditLogMapper;
  let taskGroupMapper: TaskGroupMapper;
  let taskMapper: TaskMapper;
  let taskStepMapper: TaskStepMapper;
  let subscriptionCodeMapper: SubscriptionCodeMapper;
  let subscriptionMapper: SubscriptionMapper;
  let taskProgressMapper: TaskProgressMapper;
  let attemptRecordMapper: AttemptRecordMapper;
  let attemptMediaMapper: AttemptMediaMapper;
  let dailyStudyStatMapper: DailyStudyStatMapper;

  let taskGroupService: TaskGroupService;
  let studyRecordQueryService: StudyRecordQueryService;
  let subscriptionLibraryService: SubscriptionLibraryService;
  let studyQueueService: StudyQueueService;
  let taskProgressService: TaskProgressService;

  beforeAll(async () => {
    ctx = await createEphemeralPgContext('idor');
    base = await seedBaseEntities(ctx.db);

    userProfileMapper = new UserProfileMapper(ctx.db);
    complianceAuditLogMapper = new ComplianceAuditLogMapper(ctx.db);
    taskGroupMapper = new TaskGroupMapper(ctx.db);
    taskMapper = new TaskMapper(ctx.db);
    taskStepMapper = new TaskStepMapper(ctx.db);
    subscriptionCodeMapper = new SubscriptionCodeMapper(ctx.db);
    subscriptionMapper = new SubscriptionMapper(ctx.db);
    taskProgressMapper = new TaskProgressMapper(ctx.db);
    attemptRecordMapper = new AttemptRecordMapper(ctx.db);
    attemptMediaMapper = new AttemptMediaMapper(ctx.db);
    dailyStudyStatMapper = new DailyStudyStatMapper(ctx.db);

    taskGroupService = new TaskGroupService({
      db: ctx.db,
      taskGroupMapper,
      taskMapper,
      taskProgressMapper,
      taskStepMapper,
      subscriptionMapper,
      subscriptionCodeMapper,
      complianceAuditLogMapper,
      userProfileMapper,
    });
    studyRecordQueryService = new StudyRecordQueryService({
      attemptRecordMapper,
      attemptMediaMapper,
      taskMapper,
      taskGroupMapper,
      subscriptionMapper,
      mediaService: {
        presignReadUrl: async (): Promise<string> => 'https://example.invalid/presigned',
      },
    });
    subscriptionLibraryService = new SubscriptionLibraryService({
      db: ctx.db,
      taskGroupMapper,
      taskMapper,
      subscriptionMapper,
      taskProgressMapper,
    });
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
  });

  afterAll(async () => {
    await ctx.assertInvariantsClean();
    await ctx.dispose();
  });

  it('TaskGroupService.listGroupTasks enforces ownership and existence', async () => {
    const result = await taskGroupService.listGroupTasks(
      base.creator.account_id,
      base.publicGroup.id,
    );
    expect(result.taskGroup.id).toBe(base.publicGroup.id);
    expect(result.tasks).toHaveLength(1);
    expect(result.tasks[0]?.id).toBe(base.task.id);
    expect(result.tasks[0]?.steps).toHaveLength(1);
    expect(result.tasks[0]?.steps[0]?.id).toBe(base.step.id);
    expect(result.tasks[0]?.steps[0]?.payload).toEqual({
      reference_text: 'Seed public task text',
      language: 'en',
    });

    await expectApiError(
      taskGroupService.listGroupTasks(base.learnerB.account_id, base.publicGroup.id),
      403,
      'TASK_GROUP_FORBIDDEN',
    );
    await expectApiError(
      taskGroupService.listGroupTasks(base.creator.account_id, 'GRPMISSING04'),
      404,
      'TASK_GROUP_NOT_FOUND',
    );
  });

  it('StudyRecordQueryService lists and details only the requesting account records', async () => {
    const common = {
      taskGroupId: base.publicGroup.id,
      taskId: base.task.id,
      stepId: base.step.id,
    };
    await seedAttemptRecord(ctx.db, {
      ...common,
      id: 'ATTINT040001',
      accountId: base.learnerA.account_id,
      createdAt: new Date('2026-12-20T01:00:00.000Z'),
      status: 'FAILED',
      aiScore: 60,
      aiPassed: false,
      hasMistakes: true,
      taskContentSnapshot: { title: 'Learner A Attempt 1', reference_text: 'Seed text' },
    });
    await seedAttemptRecord(ctx.db, {
      ...common,
      id: 'ATTINT040002',
      accountId: base.learnerA.account_id,
      createdAt: new Date('2026-12-20T02:00:00.000Z'),
      status: 'PASSED',
      aiScore: 90,
      taskContentSnapshot: { title: 'Learner A Attempt 2', reference_text: 'Seed text' },
    });
    await seedAttemptRecord(ctx.db, {
      ...common,
      id: 'ATTINT040003',
      accountId: base.learnerA.account_id,
      createdAt: new Date('2026-12-20T03:00:00.000Z'),
      status: 'PASSED',
      aiScore: 95,
      taskContentSnapshot: { title: 'Learner A Attempt 3', reference_text: 'Seed text' },
    });
    await seedAttemptRecord(ctx.db, {
      ...common,
      id: 'ATTINT040004',
      accountId: base.learnerB.account_id,
      createdAt: new Date('2026-12-20T04:00:00.000Z'),
      status: 'PASSED',
      aiScore: 88,
      taskContentSnapshot: { title: 'Learner B Attempt 1', reference_text: 'Seed text' },
    });

    const listA = await studyRecordQueryService.listRecords({
      accountId: base.learnerA.account_id,
    });
    expect(listA.items.map((item) => item.attempt_id)).toEqual([
      'ATTINT040003',
      'ATTINT040002',
      'ATTINT040001',
    ]);
    expect(listA.items.some((item) => item.attempt_id === 'ATTINT040004')).toBe(false);
    expect(listA.items[0]?.task_group_title).toBe('Seed Public Group');
    expect(listA.items[0]?.is_task_removed).toBe(false);
    expect(listA.items[0]?.is_group_unsubscribed).toBe(false);
    expect(listA.items[2]?.title).toBe('Learner A Attempt 1');

    const listB = await studyRecordQueryService.listRecords({
      accountId: base.learnerB.account_id,
    });
    expect(listB.items.map((item) => item.attempt_id)).toEqual(['ATTINT040004']);
    expect(listB.items[0]?.title).toBe('Learner B Attempt 1');

    const detailA = await studyRecordQueryService.getRecordDetail({
      accountId: base.learnerA.account_id,
      attemptId: 'ATTINT040001',
    });
    expect(detailA.attempt_id).toBe('ATTINT040001');
    expect(detailA.status).toBe('FAILED');
    expect(detailA.ai_score).toBe(60);
    expect(detailA.manual_override).toBe(false);
    expect(detailA.media_status).toBe('NONE');
    expect(detailA.media_urls).toEqual([]);
    expect(detailA.consumption.quota_source).toBe('DAILY_FREE');
    expect(detailA.task_content_snapshot).toEqual({
      title: 'Learner A Attempt 1',
      reference_text: 'Seed text',
    });
    expect(detailA.is_task_removed).toBe(false);
    expect(detailA.is_group_unsubscribed).toBe(false);

    await expectApiError(
      studyRecordQueryService.getRecordDetail({
        accountId: base.learnerB.account_id,
        attemptId: 'ATTINT040001',
      }),
      404,
      'ATTEMPT_NOT_FOUND',
    );
    await expectApiError(
      studyRecordQueryService.getRecordDetail({
        accountId: base.learnerA.account_id,
        attemptId: 'ATTMISSING04',
      }),
      404,
      'ATTEMPT_NOT_FOUND',
    );
  });

  it('AttemptRecordMapper.findByIdAndAccount and applyManualOverride are account scoped', async () => {
    await seedUserProfile(ctx.db, { accountId: 'ACCINT040001', nickname: 'Owner Attempt' });
    await seedUserProfile(ctx.db, { accountId: 'ACCINT040002', nickname: 'Other Attempt' });
    await seedAttemptRecord(ctx.db, {
      id: 'ATTINT040011',
      accountId: 'ACCINT040001',
      taskGroupId: base.publicGroup.id,
      taskId: base.task.id,
      stepId: base.step.id,
      status: 'FAILED',
      aiScore: 48,
      aiPassed: false,
    });

    expect(
      await attemptRecordMapper.findByIdAndAccount('ATTINT040011', 'ACCINT040002'),
    ).toBeNull();
    expect(
      (await attemptRecordMapper.findByIdAndAccount('ATTINT040011', 'ACCINT040001'))?.ai_score,
    ).toBe(48);

    const overrideAt = new Date('2026-12-20T09:00:00.000Z');
    expect(
      await attemptRecordMapper.applyManualOverride(
        'ATTINT040011',
        'ACCINT040002',
        'IDOR_ATTEMPT',
        overrideAt,
      ),
    ).toBeNull();
    const untouched = await attemptRecordMapper.findByIdAndAccount(
      'ATTINT040011',
      'ACCINT040001',
    );
    expect(untouched?.status).toBe('FAILED');
    expect(untouched?.manual_override).toBe(false);
    expect(untouched?.manual_override_reason).toBeNull();

    const overridden = await attemptRecordMapper.applyManualOverride(
      'ATTINT040011',
      'ACCINT040001',
      'AI_MISJUDGMENT',
      overrideAt,
    );
    expect(overridden?.status).toBe('MANUAL_PASSED');
    expect(overridden?.manual_override).toBe(true);
    expect(overridden?.manual_override_reason).toBe('AI_MISJUDGMENT');
  });

  it('SubscriptionLibraryService.selfSubscribe enforces ownership and publish state', async () => {
    await expectApiError(
      subscriptionLibraryService.selfSubscribe({
        creatorAccountId: base.learnerB.account_id,
        taskGroupId: base.publicGroup.id,
      }),
      403,
      'TASK_GROUP_FORBIDDEN',
    );
    await expectApiError(
      subscriptionLibraryService.selfSubscribe({
        creatorAccountId: base.creator.account_id,
        taskGroupId: 'GRPMISSING04',
      }),
      404,
      'TASK_GROUP_NOT_FOUND',
    );

    const draftGroup = await seedTaskGroup(ctx.db, {
      id: 'GRPINT040001',
      creatorAccountId: base.creator.account_id,
      title: 'Draft Own Group',
      visibility: 'PRIVATE',
      status: 'DRAFT',
    });
    await expectApiError(
      subscriptionLibraryService.selfSubscribe({
        creatorAccountId: base.creator.account_id,
        taskGroupId: draftGroup.id,
      }),
      409,
      'TASK_GROUP_NOT_PUBLISHED',
    );

    const publicOwnedGroup = await seedTaskGroup(ctx.db, {
      id: 'GRPINT040002',
      creatorAccountId: base.creator.account_id,
      title: 'Published Own Public Group',
      visibility: 'PUBLIC',
      status: 'PUBLISHED',
    });
    const first = await subscriptionLibraryService.selfSubscribe({
      creatorAccountId: base.creator.account_id,
      taskGroupId: publicOwnedGroup.id,
    });
    expect(first.isNewSubscription).toBe(true);
    const second = await subscriptionLibraryService.selfSubscribe({
      creatorAccountId: base.creator.account_id,
      taskGroupId: publicOwnedGroup.id,
    });
    expect(second.isNewSubscription).toBe(false);
    expect((await taskGroupMapper.findById(publicOwnedGroup.id))?.subscriber_count).toBe(1);
    const subscription = await subscriptionMapper.findByAccountAndGroup(
      base.creator.account_id,
      publicOwnedGroup.id,
    );
    expect(subscription?.status).toBe('SUBSCRIBED');

    // Per current implementation, selfSubscribe allows the creator to subscribe
    // their own published PRIVATE group; only ownership and publish state gate it.
    const privateSubscription = await subscriptionLibraryService.selfSubscribe({
      creatorAccountId: base.creator.account_id,
      taskGroupId: base.privateGroup.id,
    });
    expect(privateSubscription.isNewSubscription).toBe(true);
    expect((await taskGroupMapper.findById(base.privateGroup.id))?.subscriber_count).toBe(1);
  });

  it('SubscriptionLibraryService.getLibraryShelf only returns the caller subscriptions', async () => {
    const otherGroup = await seedTaskGroup(ctx.db, {
      id: 'GRPINT040003',
      creatorAccountId: base.creator.account_id,
      title: 'Learner B Group',
      visibility: 'PUBLIC',
      status: 'PUBLISHED',
      activeTaskCount: 1,
      subscriberCount: 1,
    });
    await seedSubscription(ctx.db, {
      id: 'SUBINT040001',
      accountId: base.learnerB.account_id,
      taskGroupId: otherGroup.id,
    });

    const shelfA = await subscriptionLibraryService.getLibraryShelf({
      accountId: base.learnerA.account_id,
    });
    expect(shelfA.active.map((item) => item.taskGroupId)).toEqual([base.publicGroup.id]);
    expect(shelfA.unsubscribed).toEqual([]);
    expect(shelfA.active[0]?.title).toBe('Seed Public Group');
    expect(shelfA.active[0]?.masteredCount).toBe(0);
    expect(shelfA.active[0]?.isPinned).toBe(false);

    const shelfB = await subscriptionLibraryService.getLibraryShelf({
      accountId: base.learnerB.account_id,
    });
    expect(shelfB.active.map((item) => item.taskGroupId)).toEqual([otherGroup.id]);
    expect(shelfB.active.some((item) => item.taskGroupId === base.publicGroup.id)).toBe(false);
  });

  it('StudyQueueService.buildTodayQueue only includes the caller subscriptions and tasks', async () => {
    await seedUserProfile(ctx.db, {
      accountId: 'ACCINT040011',
      nickname: 'Queue Owner',
      dailyNewLimit: 3,
      dailyReviewLimit: 7,
    });
    await seedUserProfile(ctx.db, { accountId: 'ACCINT040012', nickname: 'Queue Empty' });
    await seedTaskGroup(ctx.db, {
      id: 'GRPINT040011',
      creatorAccountId: base.creator.account_id,
      title: 'Queue Group',
      visibility: 'PUBLIC',
      status: 'PUBLISHED',
      activeTaskCount: 1,
    });
    const queueTask = await seedTaskWithSteps(ctx.db, {
      id: 'TSKINT040011',
      taskGroupId: 'GRPINT040011',
      title: 'Queue Task One',
    });
    await seedSubscription(ctx.db, {
      id: 'SUBINT040011',
      accountId: 'ACCINT040011',
      taskGroupId: 'GRPINT040011',
    });

    const now = new Date('2026-12-28T04:00:00.000Z');
    const queueOwner = await studyQueueService.buildTodayQueue({
      accountId: 'ACCINT040011',
      now,
    });
    expect(queueOwner.studyDate).toBe('2026-12-28');
    expect(queueOwner.dailyNewLimit).toBe(3);
    expect(queueOwner.dailyReviewLimit).toBe(7);
    expect(queueOwner.newItems.map((item) => item.taskId)).toEqual([queueTask.task.id]);
    expect(queueOwner.reviewItems).toEqual([]);
    expect(queueOwner.totalUnstartedNewCount).toBe(1);
    expect(queueOwner.newItems.some((item) => item.taskId === base.task.id)).toBe(false);

    const queueEmpty = await studyQueueService.buildTodayQueue({
      accountId: 'ACCINT040012',
      now,
    });
    expect(queueEmpty.newItems).toEqual([]);
    expect(queueEmpty.reviewItems).toEqual([]);
    expect(queueEmpty.totalUnstartedNewCount).toBe(0);
    expect(queueEmpty.totalDueReviewCount).toBe(0);
  });

  it('TaskProgressService.advance is scoped per account and leaves other learners untouched', async () => {
    await seedUserProfile(ctx.db, { accountId: 'ACCINT040013', nickname: 'Progress A' });
    await seedUserProfile(ctx.db, { accountId: 'ACCINT040014', nickname: 'Progress B' });
    await seedTaskProgress(ctx.db, {
      id: 'TPRINT040011',
      accountId: 'ACCINT040013',
      taskGroupId: 'GRPINT040011',
      taskId: 'TSKINT040011',
      status: 'UNSTARTED',
      completedReviewRounds: 0,
      nextDueDate: null,
    });

    const advanced = await taskProgressService.advance({
      accountId: 'ACCINT040014',
      taskGroupId: 'GRPINT040011',
      taskId: 'TSKINT040011',
      category: 'SPACED_REPETITION',
      minReviewRounds: 5,
      passed: true,
      isManualOverride: false,
      isFreePractice: false,
      now: new Date('2026-12-28T04:00:00.000Z'),
    });
    expect(advanced.outcome).toBe('FIRST_LEARN_DONE');
    expect(advanced.nextDueDate).toBe('2026-12-29');
    expect(advanced.countsTowardPlan).toBe(true);
    expect(advanced.progress.account_id).toBe('ACCINT040014');
    expect(advanced.progress.status).toBe('LEARNING');

    const ownerProgress = await taskProgressMapper.findByAccountAndTask(
      'ACCINT040013',
      'TSKINT040011',
    );
    expect(ownerProgress?.id).toBe('TPRINT040011');
    expect(ownerProgress?.status).toBe('UNSTARTED');
    expect(ownerProgress?.completed_review_rounds).toBe(0);
    expect(ownerProgress?.next_due_date).toBeNull();

    const rowsA = await taskProgressMapper.listByAccount('ACCINT040013');
    const rowsB = await taskProgressMapper.listByAccount('ACCINT040014');
    expect(rowsA.map((row) => row.id)).toEqual(['TPRINT040011']);
    expect(rowsB.map((row) => row.task_id)).toEqual(['TSKINT040011']);
    expect(rowsB.some((row) => row.id === 'TPRINT040011')).toBe(false);
  });

  it('TaskGroupMapper findByIdAndCreator and deleteByIdAndCreator block other accounts', async () => {
    expect(
      (await taskGroupMapper.findByIdAndCreator(base.publicGroup.id, base.creator.account_id))
        ?.id,
    ).toBe(base.publicGroup.id);
    expect(
      await taskGroupMapper.findByIdAndCreator(base.publicGroup.id, base.learnerB.account_id),
    ).toBeNull();
    expect(
      await taskGroupMapper.findByIdAndCreator('GRPMISSING04', base.creator.account_id),
    ).toBeNull();

    expect(
      await taskGroupMapper.deleteByIdAndCreator(base.publicGroup.id, base.learnerB.account_id),
    ).toBe(false);
    expect((await taskGroupMapper.findById(base.publicGroup.id))?.id).toBe(base.publicGroup.id);

    expect(
      await taskGroupMapper.deleteByIdAndCreator(base.publicGroup.id, base.creator.account_id),
    ).toBe(false);
    expect((await taskGroupMapper.findById(base.publicGroup.id))?.id).toBe(base.publicGroup.id);

    const draftGroup = await seedTaskGroup(ctx.db, {
      id: 'GRPINT040021',
      creatorAccountId: base.creator.account_id,
      title: 'Deletable Draft Group',
      status: 'DRAFT',
    });
    expect(
      await taskGroupMapper.deleteByIdAndCreator(draftGroup.id, base.learnerB.account_id),
    ).toBe(false);
    expect(await taskGroupMapper.findById(draftGroup.id)).not.toBeNull();
    expect(
      await taskGroupMapper.deleteByIdAndCreator(draftGroup.id, base.creator.account_id),
    ).toBe(true);
    expect(await taskGroupMapper.findById(draftGroup.id)).toBeNull();
  });

  it('VipaaRuntime.loadStudyTaskDetail enforces task group access against real PostgreSQL', async () => {
    const runtime = createVipaaRuntime({ dbUrl: ctx.dbUrl });
    try {
      const creatorDetail = await runtime.loadStudyTaskDetail({
        accountId: base.creator.account_id,
        taskId: base.task.id,
      });
      expect(creatorDetail).toEqual({
        taskId: base.task.id,
        taskGroupId: base.publicGroup.id,
        taskGroupTitle: 'Seed Public Group',
        taskTitle: 'Seed Task One',
        category: 'SPACED_REPETITION',
        capabilityKey: 'voice_recite',
        stepId: base.step.id,
        stepOrder: 1,
        promptText: 'Seed public task text',
      });
      expect(creatorDetail).not.toHaveProperty('payload');

      const subscriberDetail = await runtime.loadStudyTaskDetail({
        accountId: base.learnerA.account_id,
        taskId: base.task.id,
      });
      expect(subscriberDetail).toEqual(creatorDetail);

      await expectApiError(
        runtime.loadStudyTaskDetail({
          accountId: base.learnerB.account_id,
          taskId: base.task.id,
        }),
        403,
        'FORBIDDEN',
      );

      const removedTask = await seedTaskWithSteps(ctx.db, {
        id: 'TSKINT040031',
        taskGroupId: base.publicGroup.id,
        title: 'Removed Task',
        status: 'REMOVED',
      });
      await expectApiError(
        runtime.loadStudyTaskDetail({
          accountId: base.creator.account_id,
          taskId: removedTask.task.id,
        }),
        404,
        'TASK_NOT_FOUND',
      );

      await expectApiError(
        runtime.loadStudyTaskDetail({
          accountId: base.creator.account_id,
          taskId: 'TSKMISSING04',
        }),
        404,
        'TASK_NOT_FOUND',
      );

      const archivedGroup = await seedTaskGroup(ctx.db, {
        id: 'GRPINT040031',
        creatorAccountId: base.creator.account_id,
        title: 'Archived Group',
        status: 'TAKEDOWN',
        category: 'SPACED_REPETITION',
      });
      const archivedTask = await seedTaskWithSteps(ctx.db, {
        id: 'TSKINT040032',
        taskGroupId: archivedGroup.id,
        title: 'Archived Task',
        steps: [
          {
            stepOrder: 1,
            capabilityKey: 'voice_recite',
            payload: { reference_text: 'Archived reference text' },
          },
        ],
      });
      await seedSubscription(ctx.db, {
        id: 'SUBINT040031',
        accountId: base.learnerB.account_id,
        taskGroupId: archivedGroup.id,
      });

      const archivedDetail = await runtime.loadStudyTaskDetail({
        accountId: base.learnerB.account_id,
        taskId: archivedTask.task.id,
      });
      expect(archivedDetail.taskGroupTitle).toBe('Archived Group');
      expect(archivedDetail.promptText).toBe('Archived reference text');
    } finally {
      await runtime.close();
    }
  });
});
