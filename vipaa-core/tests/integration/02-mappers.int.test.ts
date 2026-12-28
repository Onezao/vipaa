/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { AttemptRecordMapper } from '../../src/db/AttemptRecordMapper.js';
import { DailyAiQuotaMapper } from '../../src/db/DailyAiQuotaMapper.js';
import { DailyGlobalAiCostMapper } from '../../src/db/DailyGlobalAiCostMapper.js';
import { DailyStudyStatMapper } from '../../src/db/DailyStudyStatMapper.js';
import { GradingIdempotencyRecordMapper } from '../../src/db/GradingIdempotencyRecordMapper.js';
import { SubscriptionMapper } from '../../src/db/SubscriptionMapper.js';
import { TaskGroupMapper } from '../../src/db/TaskGroupMapper.js';
import { TaskMapper } from '../../src/db/TaskMapper.js';
import { TaskProgressMapper } from '../../src/db/TaskProgressMapper.js';
import { TaskStepMapper } from '../../src/db/TaskStepMapper.js';
import type { TaskProgressRow } from '../../src/types/index.js';
import {
  createEphemeralPgContext,
  type PgTestContext,
} from './helpers/pgTestHarness.js';
import {
  seedAttemptRecord,
  seedBaseEntities,
  seedDailyStudyStat,
  seedSubscription,
  seedSubscriptionCode,
  seedTaskGroup,
  seedTaskProgress,
  seedTaskWithSteps,
  seedUserProfile,
  type SeedBaseEntitiesResult,
} from './helpers/seedFactory.js';

function toDateKey(value: string | Date | null): string | null {
  if (value === null) {
    return null;
  }
  if (typeof value === 'string') {
    return value.slice(0, 10);
  }
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, '0');
  const day = String(value.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

describe('L3 mappers against real PostgreSQL', () => {
  let ctx: PgTestContext;
  let base: SeedBaseEntitiesResult;

  let taskMapper: TaskMapper;
  let taskStepMapper: TaskStepMapper;
  let attemptRecordMapper: AttemptRecordMapper;
  let dailyStudyStatMapper: DailyStudyStatMapper;
  let subscriptionMapper: SubscriptionMapper;
  let dailyAiQuotaMapper: DailyAiQuotaMapper;
  let dailyGlobalAiCostMapper: DailyGlobalAiCostMapper;
  let gradingIdempotencyMapper: GradingIdempotencyRecordMapper;
  let taskGroupMapper: TaskGroupMapper;
  let taskProgressMapper: TaskProgressMapper;

  beforeAll(async () => {
    ctx = await createEphemeralPgContext('mappers');
    base = await seedBaseEntities(ctx.db);

    taskMapper = new TaskMapper(ctx.db);
    taskStepMapper = new TaskStepMapper(ctx.db);
    attemptRecordMapper = new AttemptRecordMapper(ctx.db);
    dailyStudyStatMapper = new DailyStudyStatMapper(ctx.db);
    subscriptionMapper = new SubscriptionMapper(ctx.db);
    dailyAiQuotaMapper = new DailyAiQuotaMapper(ctx.db);
    dailyGlobalAiCostMapper = new DailyGlobalAiCostMapper(ctx.db);
    gradingIdempotencyMapper = new GradingIdempotencyRecordMapper(ctx.db);
    taskGroupMapper = new TaskGroupMapper(ctx.db);
    taskProgressMapper = new TaskProgressMapper(ctx.db);
  });

  afterAll(async () => {
    await ctx.assertInvariantsClean();
    await ctx.dispose();
  });

  describe('TaskMapper', () => {
    it('createBatch writes rows with typed columns and reorderBatch only touches active tasks', async () => {
      const group = await seedTaskGroup(ctx.db, {
        id: 'GRPINT020001',
        creatorAccountId: base.creator.account_id,
        title: 'Batch Group',
        status: 'DRAFT',
      });

      const hashA = 'a'.repeat(64);
      const hashB = 'b'.repeat(64);
      const hashC = 'c'.repeat(64);
      const created = await taskMapper.createBatch([
        {
          id: 'TSKINT020001',
          taskGroupId: group.id,
          sortOrder: 0,
          title: 'Batch Task A',
          estimatedDurationSec: 30,
          status: 'ACTIVE',
          contentDedupeHash: hashA,
        },
        {
          id: 'TSKINT020002',
          taskGroupId: group.id,
          sortOrder: 1,
          title: 'Batch Task B',
          contentDedupeHash: hashB,
        },
        {
          id: 'TSKINT020003',
          taskGroupId: group.id,
          sortOrder: 2,
          title: 'Batch Task Removed',
          status: 'REMOVED',
          contentDedupeHash: hashC,
        },
        {
          id: 'TSKINT020004',
          taskGroupId: group.id,
          sortOrder: 3,
          title: 'Batch Task Null Hash',
          contentDedupeHash: null,
        },
      ]);
      expect(created).toHaveLength(4);
      const taskA = created.find((row) => row.id === 'TSKINT020001');
      expect(taskA?.estimated_duration_sec).toBe(30);
      expect(taskA?.sort_order).toBe(0);
      expect(typeof taskA?.sort_order).toBe('number');
      expect(taskA?.created_at).toBeInstanceOf(Date);
      expect(taskA?.content_dedupe_hash).toBe(hashA);
      expect(created.find((row) => row.id === 'TSKINT020002')?.estimated_duration_sec).toBeNull();
      expect(created.find((row) => row.id === 'TSKINT020003')?.status).toBe('REMOVED');
      expect(created.find((row) => row.id === 'TSKINT020004')?.content_dedupe_hash).toBeNull();

      expect(await taskMapper.createBatch([])).toEqual([]);
      const tooMany = Array.from({ length: 301 }, (_, index) => ({
        taskGroupId: group.id,
        title: `Too many ${index}`,
      }));
      await expect(taskMapper.createBatch(tooMany)).rejects.toThrow(
        'TASK_BATCH_LIMIT_EXCEEDED',
      );

      const affected = await taskMapper.reorderBatch(group.id, [
        { id: 'TSKINT020004', sortOrder: 5 },
        { id: 'TSKINT020001', sortOrder: 10 },
        { id: 'TSKINT020003', sortOrder: 99 },
      ]);
      expect(affected).toBe(2);
      expect((await taskMapper.findById('TSKINT020001'))?.sort_order).toBe(10);
      expect((await taskMapper.findById('TSKINT020004'))?.sort_order).toBe(5);
      expect((await taskMapper.findById('TSKINT020003'))?.sort_order).toBe(2);
      expect(await taskMapper.reorderBatch(group.id, [])).toBe(0);
      expect(
        await taskMapper.reorderBatch('GRPINT020002', [{ id: 'TSKINT020001', sortOrder: 0 }]),
      ).toBe(0);

      const hashes = await taskMapper.findActiveDedupeHashesByGroup(group.id);
      expect([...hashes].sort()).toEqual([hashA, hashB].sort());
      expect(hashes).not.toContain(hashC);

      const emptyGroup = await seedTaskGroup(ctx.db, {
        id: 'GRPINT020002',
        creatorAccountId: base.creator.account_id,
        title: 'Empty Group',
        status: 'DRAFT',
      });
      expect(await taskMapper.findActiveDedupeHashesByGroup(emptyGroup.id)).toEqual([]);
    });
  });

  describe('TaskStepMapper', () => {
    it('listByTaskIds orders by task_id and step_order and parses JSONB payload', async () => {
      const group = await seedTaskGroup(ctx.db, {
        id: 'GRPINT020003',
        creatorAccountId: base.creator.account_id,
        title: 'Step Group',
        status: 'DRAFT',
      });
      await seedTaskWithSteps(ctx.db, {
        id: 'TSKINT020011',
        taskGroupId: group.id,
        steps: [
          {
            id: 'STPINT020012',
            stepOrder: 2,
            payload: { reference_text: 'Second step', language: 'en' },
          },
          {
            id: 'STPINT020011',
            stepOrder: 1,
            payload: { reference_text: 'First step', language: 'en' },
          },
        ],
      });
      await seedTaskWithSteps(ctx.db, {
        id: 'TSKINT020012',
        taskGroupId: group.id,
        steps: [
          {
            id: 'STPINT020013',
            stepOrder: 1,
            payload: { reference_text: 'Other task step', language: 'en' },
          },
        ],
      });

      const steps = await taskStepMapper.listByTaskIds(['TSKINT020012', 'TSKINT020011']);
      expect(steps.map((row) => row.id)).toEqual([
        'STPINT020011',
        'STPINT020012',
        'STPINT020013',
      ]);
      expect(steps[0]?.payload).toEqual({
        reference_text: 'First step',
        language: 'en',
      });
      expect(typeof steps[0]?.step_order).toBe('number');
      expect(await taskStepMapper.listByTaskIds([])).toEqual([]);
    });

    it('completeTtsIfHashMatches only updates on matching hash and resets retry state', async () => {
      const group = await seedTaskGroup(ctx.db, {
        id: 'GRPINT020004',
        creatorAccountId: base.creator.account_id,
        title: 'TTS Group',
        status: 'DRAFT',
      });
      await seedTaskWithSteps(ctx.db, {
        id: 'TSKINT020013',
        taskGroupId: group.id,
        steps: [
          {
            id: 'STPINT020014',
            stepOrder: 1,
            ttsTextHash: '0123456789abcdef',
            ttsStatus: 'PENDING',
            ttsRetryHour: '2026-12-20T08',
            ttsRetryCount: 2,
          },
        ],
      });

      const mismatch = await taskStepMapper.completeTtsIfHashMatches(
        'STPINT020014',
        'ffffffffffffffff',
        'tts/wrong.mp3',
      );
      expect(mismatch).toBeNull();
      const unchanged = await taskStepMapper.findById('STPINT020014');
      expect(unchanged?.tts_status).toBe('PENDING');
      expect(unchanged?.tts_audio_key).toBeNull();
      expect(unchanged?.tts_retry_count).toBe(2);
      expect(unchanged?.tts_retry_hour).toBe('2026-12-20T08');

      const matched = await taskStepMapper.completeTtsIfHashMatches(
        'STPINT020014',
        '0123456789abcdef',
        'tts/right.mp3',
      );
      expect(matched?.tts_status).toBe('READY');
      expect(matched?.tts_audio_key).toBe('tts/right.mp3');
      expect(matched?.tts_retry_hour).toBeNull();
      expect(matched?.tts_retry_count).toBe(0);
      expect(
        await taskStepMapper.completeTtsIfHashMatches(
          'STPINTMISSING',
          '0123456789abcdef',
          'tts/none.mp3',
        ),
      ).toBeNull();
    });

    it('claimDeferredTtsSteps claims oldest deferred rows and skips non-deferred rows', async () => {
      const group = await seedTaskGroup(ctx.db, {
        id: 'GRPINT020005',
        creatorAccountId: base.creator.account_id,
        title: 'Deferred TTS Group',
        status: 'DRAFT',
      });
      await seedTaskWithSteps(ctx.db, {
        id: 'TSKINT020014',
        taskGroupId: group.id,
        steps: [
          {
            id: 'STPINT020015',
            stepOrder: 1,
            ttsStatus: 'DEFERRED_TOMORROW',
            ttsRetryCount: 1,
            now: new Date('2026-12-20T01:00:00.000Z'),
          },
          {
            id: 'STPINT020016',
            stepOrder: 2,
            ttsStatus: 'DEFERRED_TOMORROW',
            ttsRetryCount: 3,
            now: new Date('2026-12-20T02:00:00.000Z'),
          },
          {
            id: 'STPINT020017',
            stepOrder: 3,
            ttsStatus: 'PENDING',
            now: new Date('2026-12-20T00:30:00.000Z'),
          },
        ],
      });

      const firstBatch = await taskStepMapper.claimDeferredTtsSteps(1);
      expect(firstBatch.map((row) => row.id)).toEqual(['STPINT020015']);
      expect(firstBatch[0]?.tts_status).toBe('PENDING');
      expect(firstBatch[0]?.tts_retry_count).toBe(1);

      const secondBatch = await taskStepMapper.claimDeferredTtsSteps(10);
      expect(secondBatch.map((row) => row.id)).toEqual(['STPINT020016']);
      expect(secondBatch[0]?.tts_retry_count).toBe(3);

      expect(await taskStepMapper.claimDeferredTtsSteps(10)).toEqual([]);
      expect((await taskStepMapper.findById('STPINT020017'))?.tts_status).toBe('PENDING');
    });
  });

  describe('AttemptRecordMapper', () => {
    it('listByAccountKeyset paginates without duplicates or gaps and isolates accounts', async () => {
      await seedUserProfile(ctx.db, { accountId: 'ACCINT020001', nickname: 'Keyset A' });
      await seedUserProfile(ctx.db, { accountId: 'ACCINT020002', nickname: 'Keyset B' });

      for (let index = 0; index < 5; index += 1) {
        const suffix = String(index + 1).padStart(3, '0');
        await seedAttemptRecord(ctx.db, {
          id: `ATTINT020${suffix}`,
          accountId: 'ACCINT020001',
          taskGroupId: base.publicGroup.id,
          taskId: base.task.id,
          stepId: base.step.id,
          createdAt: new Date(`2026-12-20T10:0${index}:00.000Z`),
          aiScore: 70 + index,
        });
      }
      await seedAttemptRecord(ctx.db, {
        id: 'ATTINT020099',
        accountId: 'ACCINT020002',
        taskGroupId: base.publicGroup.id,
        taskId: base.task.id,
        stepId: base.step.id,
        createdAt: new Date('2026-12-20T10:05:00.000Z'),
      });

      const page1 = await attemptRecordMapper.listByAccountKeyset('ACCINT020001', null, 2);
      expect(page1.map((row) => row.id)).toEqual(['ATTINT020005', 'ATTINT020004']);
      expect(page1[0]?.created_at).toBeInstanceOf(Date);
      expect(typeof page1[0]?.ai_score).toBe('number');

      const cursor1 = page1[1];
      if (!cursor1) {
        throw new Error('Missing cursor row');
      }
      const page2 = await attemptRecordMapper.listByAccountKeyset(
        'ACCINT020001',
        { createdAt: cursor1.created_at, id: cursor1.id },
        2,
      );
      expect(page2.map((row) => row.id)).toEqual(['ATTINT020003', 'ATTINT020002']);

      const cursor2 = page2[1];
      if (!cursor2) {
        throw new Error('Missing cursor row');
      }
      const page3 = await attemptRecordMapper.listByAccountKeyset(
        'ACCINT020001',
        { createdAt: cursor2.created_at, id: cursor2.id },
        2,
      );
      expect(page3.map((row) => row.id)).toEqual(['ATTINT020001']);

      const last = page3[0];
      if (!last) {
        throw new Error('Missing last row');
      }
      const page4 = await attemptRecordMapper.listByAccountKeyset(
        'ACCINT020001',
        { createdAt: last.created_at, id: last.id },
        2,
      );
      expect(page4).toEqual([]);

      const clampedLow = await attemptRecordMapper.listByAccountKeyset('ACCINT020001', null, 0);
      expect(clampedLow).toHaveLength(1);
      const clampedHigh = await attemptRecordMapper.listByAccountKeyset(
        'ACCINT020001',
        null,
        100,
      );
      expect(clampedHigh).toHaveLength(5);
    });

    it('listFilteredKeyset combines filters, UTC bounds, and cursor tie-break ordering', async () => {
      await seedUserProfile(ctx.db, { accountId: 'ACCINT020003', nickname: 'Filtered User' });
      const common = {
        accountId: 'ACCINT020003',
        taskGroupId: base.publicGroup.id,
        taskId: base.task.id,
        stepId: base.step.id,
      };
      await seedAttemptRecord(ctx.db, {
        ...common,
        id: 'ATTINT020101',
        createdAt: new Date('2026-12-20T01:00:00.000Z'),
        status: 'FAILED',
        aiScore: 50,
        aiPassed: false,
      });
      await seedAttemptRecord(ctx.db, {
        ...common,
        id: 'ATTINT020102',
        createdAt: new Date('2026-12-20T02:00:00.000Z'),
        status: 'FAILED',
        hasMistakes: true,
        aiScore: 60,
        aiPassed: false,
      });
      await seedAttemptRecord(ctx.db, {
        ...common,
        id: 'ATTINT020103',
        createdAt: new Date('2026-12-20T02:00:00.000Z'),
        status: 'FAILED',
        aiScore: 70,
        aiPassed: false,
      });
      await seedAttemptRecord(ctx.db, {
        ...common,
        id: 'ATTINT020104',
        createdAt: new Date('2026-12-20T03:00:00.000Z'),
        status: 'PASSED',
        hasMistakes: true,
        aiScore: 80,
      });
      await seedAttemptRecord(ctx.db, {
        ...common,
        id: 'ATTINT020105',
        createdAt: new Date('2026-12-20T04:00:00.000Z'),
        status: 'PASSED',
        aiScore: 90,
      });
      await seedAttemptRecord(ctx.db, {
        ...common,
        id: 'ATTINT020106',
        createdAt: new Date('2026-12-20T05:00:00.000Z'),
        status: 'MANUAL_PASSED',
        aiScore: 75,
        manualOverride: true,
        manualOverrideReason: 'AI_MISJUDGMENT',
        manualOverrideAt: new Date('2026-12-20T06:00:00.000Z'),
      });
      await seedAttemptRecord(ctx.db, {
        ...common,
        id: 'ATTINT020107',
        createdAt: new Date('2026-12-21T00:00:00.000Z'),
        status: 'SELF_CHECKED',
        aiScore: null,
        aiPassed: null,
      });

      const dayStart = '2026-12-20T00:00:00.000Z';
      const dayEnd = '2026-12-21T00:00:00.000Z';

      const page1 = await attemptRecordMapper.listFilteredKeyset({
        accountId: 'ACCINT020003',
        filter: 'FAILED_OR_MISTAKES',
        startUtc: dayStart,
        endUtc: dayEnd,
        limit: 2,
      });
      expect(page1.map((row) => row.id)).toEqual(['ATTINT020104', 'ATTINT020103']);
      const cursor = page1[1];
      if (!cursor) {
        throw new Error('Missing cursor row');
      }
      const page2 = await attemptRecordMapper.listFilteredKeyset({
        accountId: 'ACCINT020003',
        filter: 'FAILED_OR_MISTAKES',
        startUtc: dayStart,
        endUtc: dayEnd,
        cursor: { createdAt: cursor.created_at, id: cursor.id },
        limit: 2,
      });
      expect(page2.map((row) => row.id)).toEqual(['ATTINT020102', 'ATTINT020101']);
      const collected = [...page1, ...page2].map((row) => row.id);
      expect(new Set(collected).size).toBe(collected.length);
      expect(collected.sort()).toEqual([
        'ATTINT020101',
        'ATTINT020102',
        'ATTINT020103',
        'ATTINT020104',
      ]);

      const manualPassed = await attemptRecordMapper.listFilteredKeyset({
        accountId: 'ACCINT020003',
        filter: 'MANUAL_PASSED',
      });
      expect(manualPassed.map((row) => row.id)).toEqual(['ATTINT020106']);

      const selfChecked = await attemptRecordMapper.listFilteredKeyset({
        accountId: 'ACCINT020003',
        filter: 'SELF_CHECKED',
      });
      expect(selfChecked.map((row) => row.id)).toEqual(['ATTINT020107']);

      const bounded = await attemptRecordMapper.listFilteredKeyset({
        accountId: 'ACCINT020003',
        filter: 'ALL',
        startUtc: '2026-12-20T02:00:00.000Z',
        endUtc: '2026-12-20T04:00:00.000Z',
      });
      expect(bounded.map((row) => row.id)).toEqual([
        'ATTINT020104',
        'ATTINT020103',
        'ATTINT020102',
      ]);

      const allPage1 = await attemptRecordMapper.listFilteredKeyset({
        accountId: 'ACCINT020003',
        filter: 'ALL',
        limit: 3,
      });
      expect(allPage1.map((row) => row.id)).toEqual([
        'ATTINT020107',
        'ATTINT020106',
        'ATTINT020105',
      ]);
      const allCursor = allPage1[2];
      if (!allCursor) {
        throw new Error('Missing cursor row');
      }
      const allPage2 = await attemptRecordMapper.listFilteredKeyset({
        accountId: 'ACCINT020003',
        filter: 'ALL',
        cursor: { createdAt: allCursor.created_at, id: allCursor.id },
        limit: 3,
      });
      expect(allPage2.map((row) => row.id)).toEqual([
        'ATTINT020104',
        'ATTINT020103',
        'ATTINT020102',
      ]);
      const allCursor2 = allPage2[2];
      if (!allCursor2) {
        throw new Error('Missing cursor row');
      }
      const allPage3 = await attemptRecordMapper.listFilteredKeyset({
        accountId: 'ACCINT020003',
        filter: 'ALL',
        cursor: { createdAt: allCursor2.created_at, id: allCursor2.id },
        limit: 3,
      });
      expect(allPage3.map((row) => row.id)).toEqual(['ATTINT020101']);

      const empty = await attemptRecordMapper.listFilteredKeyset({
        accountId: 'ACCINT020003',
        filter: 'FAILED_OR_MISTAKES',
        startUtc: '2026-12-19T00:00:00.000Z',
        endUtc: '2026-12-20T00:00:00.000Z',
      });
      expect(empty).toEqual([]);
    });

    it('applyManualOverride is conditional, account scoped, and preserves AI score', async () => {
      await seedUserProfile(ctx.db, { accountId: 'ACCINT020004', nickname: 'Override User' });
      await seedAttemptRecord(ctx.db, {
        id: 'ATTINT020201',
        accountId: 'ACCINT020004',
        taskGroupId: base.publicGroup.id,
        taskId: base.task.id,
        stepId: base.step.id,
        status: 'FAILED',
        aiScore: 55,
        aiPassed: false,
        hasMistakes: true,
        aiRawResult: { score: 55, diff: [] },
        idempotencyKey: 'key_override_1',
      });

      const overrideAt = new Date('2026-12-20T12:00:00.000Z');
      expect(
        await attemptRecordMapper.applyManualOverride(
          'ATTINT020201',
          'ACCINT020002',
          'IDOR',
          overrideAt,
        ),
      ).toBeNull();
      const before = await attemptRecordMapper.findByIdAndAccount(
        'ATTINT020201',
        'ACCINT020004',
      );
      expect(before?.status).toBe('FAILED');
      expect(before?.manual_override).toBe(false);

      const updated = await attemptRecordMapper.applyManualOverride(
        'ATTINT020201',
        'ACCINT020004',
        'AI_MISJUDGMENT',
        overrideAt,
      );
      expect(updated?.status).toBe('MANUAL_PASSED');
      expect(updated?.manual_override).toBe(true);
      expect(updated?.manual_override_reason).toBe('AI_MISJUDGMENT');
      expect(updated?.ai_score).toBe(55);
      expect(updated?.ai_raw_result).toEqual({ score: 55, diff: [] });
      if (!(updated?.manual_override_at instanceof Date)) {
        throw new Error('manual_override_at should be a Date');
      }
      expect(updated.manual_override_at.getTime()).toBe(overrideAt.getTime());

      expect(
        await attemptRecordMapper.applyManualOverride(
          'ATTINT020201',
          'ACCINT020004',
          'SECOND_OVERRIDE',
          overrideAt,
        ),
      ).toBeNull();
      const afterSecond = await attemptRecordMapper.findByIdAndAccount(
        'ATTINT020201',
        'ACCINT020004',
      );
      expect(afterSecond?.manual_override_reason).toBe('AI_MISJUDGMENT');
    });

    it('hasEarlierUnoverriddenFailureToday respects range, status, and override flags', async () => {
      await seedUserProfile(ctx.db, { accountId: 'ACCINT020005', nickname: 'Failure User' });
      const start = '2026-12-20T00:00:00.000Z';
      const end = '2026-12-21T00:00:00.000Z';

      expect(
        await attemptRecordMapper.hasEarlierUnoverriddenFailureToday(
          'ACCINT020005',
          base.task.id,
          start,
          end,
        ),
      ).toBe(false);

      await seedAttemptRecord(ctx.db, {
        id: 'ATTINT020301',
        accountId: 'ACCINT020005',
        taskGroupId: base.publicGroup.id,
        taskId: base.task.id,
        stepId: base.step.id,
        status: 'FAILED',
        aiScore: 40,
        aiPassed: false,
        createdAt: new Date('2026-12-20T05:00:00.000Z'),
      });

      expect(
        await attemptRecordMapper.hasEarlierUnoverriddenFailureToday(
          'ACCINT020005',
          base.task.id,
          start,
          end,
        ),
      ).toBe(true);
      expect(
        await attemptRecordMapper.hasEarlierUnoverriddenFailureToday(
          'ACCINT020005',
          base.task.id,
          '2026-12-20T06:00:00.000Z',
          '2026-12-20T07:00:00.000Z',
        ),
      ).toBe(false);

      await attemptRecordMapper.applyManualOverride(
        'ATTINT020301',
        'ACCINT020005',
        'AI_MISJUDGMENT',
        new Date('2026-12-20T06:00:00.000Z'),
      );
      expect(
        await attemptRecordMapper.hasEarlierUnoverriddenFailureToday(
          'ACCINT020005',
          base.task.id,
          start,
          end,
        ),
      ).toBe(false);

      await seedAttemptRecord(ctx.db, {
        id: 'ATTINT020302',
        accountId: 'ACCINT020005',
        taskGroupId: base.publicGroup.id,
        taskId: base.task.id,
        stepId: base.step.id,
        status: 'FAILED',
        aiScore: 45,
        aiPassed: false,
        createdAt: new Date('2026-12-20T08:00:00.000Z'),
      });
      expect(
        await attemptRecordMapper.hasEarlierUnoverriddenFailureToday(
          'ACCINT020005',
          base.task.id,
          start,
          end,
        ),
      ).toBe(true);
      expect(
        await attemptRecordMapper.hasEarlierUnoverriddenFailureToday(
          'ACCINT020002',
          base.task.id,
          start,
          end,
        ),
      ).toBe(false);
    });

    it('getAvgAccuracyInUtcRange averages eligible scores and returns null when empty', async () => {
      await seedUserProfile(ctx.db, { accountId: 'ACCINT020006', nickname: 'Avg User' });
      const start = '2026-12-20T00:00:00.000Z';
      const end = '2026-12-21T00:00:00.000Z';

      expect(
        await attemptRecordMapper.getAvgAccuracyInUtcRange('ACCINT020006', start, end),
      ).toBeNull();

      const common = {
        accountId: 'ACCINT020006',
        taskGroupId: base.publicGroup.id,
        taskId: base.task.id,
        stepId: base.step.id,
      };
      await seedAttemptRecord(ctx.db, {
        ...common,
        id: 'ATTINT020401',
        status: 'PASSED',
        aiScore: 80,
        createdAt: new Date('2026-12-20T01:00:00.000Z'),
      });
      await seedAttemptRecord(ctx.db, {
        ...common,
        id: 'ATTINT020402',
        status: 'FAILED',
        aiScore: 60,
        aiPassed: false,
        createdAt: new Date('2026-12-20T02:00:00.000Z'),
      });
      await seedAttemptRecord(ctx.db, {
        ...common,
        id: 'ATTINT020403',
        status: 'SELF_CHECKED',
        aiScore: 100,
        createdAt: new Date('2026-12-20T03:00:00.000Z'),
      });
      await seedAttemptRecord(ctx.db, {
        ...common,
        id: 'ATTINT020404',
        status: 'PASSED',
        aiScore: null,
        aiPassed: null,
        createdAt: new Date('2026-12-20T04:00:00.000Z'),
      });
      await seedAttemptRecord(ctx.db, {
        ...common,
        id: 'ATTINT020405',
        status: 'PASSED',
        aiScore: 10,
        createdAt: new Date('2026-12-21T01:00:00.000Z'),
      });

      const avg = await attemptRecordMapper.getAvgAccuracyInUtcRange(
        'ACCINT020006',
        start,
        end,
      );
      expect(typeof avg).toBe('number');
      expect(avg).toBeCloseTo(70, 5);

      expect(
        await attemptRecordMapper.getAvgAccuracyInUtcRange(
          'ACCINT020006',
          '2026-12-20T03:00:00.000Z',
          '2026-12-20T05:00:00.000Z',
        ),
      ).toBeNull();
      expect(
        await attemptRecordMapper.getAvgAccuracyInUtcRange('ACCINT020048', start, end),
      ).toBeNull();
    });
  });

  describe('DailyStudyStatMapper', () => {
    it('upsertHeartbeat deduplicates batches, accumulates seconds, and caps history at 20', async () => {
      await seedUserProfile(ctx.db, { accountId: 'ACCINT020007', nickname: 'Heartbeat User' });
      const first = await dailyStudyStatMapper.upsertHeartbeat({
        id: 'DSTINT020001',
        accountId: 'ACCINT020007',
        studyDate: '2026-12-20',
        deltaSec: 30,
        batchId: 'batch-1',
      });
      expect(first?.effective_study_sec).toBe(30);
      expect(first?.recent_heartbeat_batches).toEqual(['batch-1']);
      expect(toDateKey(first?.study_date ?? null)).toBe('2026-12-20');

      const duplicate = await dailyStudyStatMapper.upsertHeartbeat({
        id: 'DSTINT020099',
        accountId: 'ACCINT020007',
        studyDate: '2026-12-20',
        deltaSec: 30,
        batchId: 'batch-1',
      });
      expect(duplicate).toBeNull();
      const afterDuplicate = await dailyStudyStatMapper.findByAccountAndDate(
        'ACCINT020007',
        '2026-12-20',
      );
      expect(afterDuplicate?.effective_study_sec).toBe(30);
      expect(afterDuplicate?.recent_heartbeat_batches).toEqual(['batch-1']);

      const second = await dailyStudyStatMapper.upsertHeartbeat({
        id: 'DSTINT020002',
        accountId: 'ACCINT020007',
        studyDate: '2026-12-20',
        deltaSec: 45,
        batchId: 'batch-2',
      });
      expect(second?.id).toBe('DSTINT020001');
      expect(second?.effective_study_sec).toBe(75);
      expect(second?.recent_heartbeat_batches).toEqual(['batch-1', 'batch-2']);

      for (let index = 3; index <= 22; index += 1) {
        await dailyStudyStatMapper.upsertHeartbeat({
          id: 'DSTINT020099',
          accountId: 'ACCINT020007',
          studyDate: '2026-12-20',
          deltaSec: 1,
          batchId: `batch-${index}`,
        });
      }
      const capped = await dailyStudyStatMapper.findByAccountAndDate(
        'ACCINT020007',
        '2026-12-20',
      );
      expect(capped?.effective_study_sec).toBe(95);
      expect(capped?.recent_heartbeat_batches).toHaveLength(20);
      expect(capped?.recent_heartbeat_batches[0]).toBe('batch-3');
      expect(capped?.recent_heartbeat_batches[19]).toBe('batch-22');
    });

    it('recordAttemptCompletion accumulates counters and uses OR / GREATEST semantics', async () => {
      await seedUserProfile(ctx.db, { accountId: 'ACCINT020008', nickname: 'Completion User' });
      const first = await dailyStudyStatMapper.recordAttemptCompletion({
        id: 'DSTINT020003',
        accountId: 'ACCINT020008',
        studyDate: '2026-12-21',
        attemptDelta: 1,
        plannedCompletedDelta: 1,
        plannedReviewCompletedDelta: 1,
        plannedNewCompletedDelta: 0,
        allPlannedCleared: false,
        heatmapLevel: 1,
      });
      expect(first.id).toBe('DSTINT020003');
      expect(first.attempt_count).toBe(1);
      expect(first.planned_completed_count).toBe(1);
      expect(first.planned_review_completed_count).toBe(1);
      expect(first.planned_new_completed_count).toBe(0);
      expect(first.all_planned_cleared).toBe(false);
      expect(first.heatmap_level).toBe(1);

      const second = await dailyStudyStatMapper.recordAttemptCompletion({
        id: 'DSTINT020004',
        accountId: 'ACCINT020008',
        studyDate: '2026-12-21',
        attemptDelta: 1,
        plannedCompletedDelta: 2,
        plannedReviewCompletedDelta: 1,
        plannedNewCompletedDelta: 1,
        allPlannedCleared: true,
        heatmapLevel: 3,
      });
      expect(second.id).toBe('DSTINT020003');
      expect(second.attempt_count).toBe(2);
      expect(second.planned_completed_count).toBe(3);
      expect(second.planned_review_completed_count).toBe(2);
      expect(second.planned_new_completed_count).toBe(1);
      expect(second.all_planned_cleared).toBe(true);
      expect(second.heatmap_level).toBe(3);

      const third = await dailyStudyStatMapper.recordAttemptCompletion({
        id: 'DSTINT020005',
        accountId: 'ACCINT020008',
        studyDate: '2026-12-21',
        attemptDelta: 0,
        plannedCompletedDelta: 0,
        plannedReviewCompletedDelta: 0,
        plannedNewCompletedDelta: 0,
        allPlannedCleared: false,
        heatmapLevel: 0,
      });
      expect(third.all_planned_cleared).toBe(true);
      expect(third.heatmap_level).toBe(3);
    });

    it('addExtraSlots accumulates both slot counters on conflict', async () => {
      await seedUserProfile(ctx.db, { accountId: 'ACCINT020009', nickname: 'Extra Slot User' });
      const first = await dailyStudyStatMapper.addExtraSlots(
        'DSTINT020006',
        'ACCINT020009',
        '2026-12-21',
        2,
        1,
      );
      expect(first.id).toBe('DSTINT020006');
      expect(first.extra_review_slots).toBe(2);
      expect(first.extra_new_slots).toBe(1);
      expect(first.attempt_count).toBe(0);

      const second = await dailyStudyStatMapper.addExtraSlots(
        'DSTINT020007',
        'ACCINT020009',
        '2026-12-21',
        1,
        4,
      );
      expect(second.id).toBe('DSTINT020006');
      expect(second.extra_review_slots).toBe(3);
      expect(second.extra_new_slots).toBe(5);
    });

    it('listByAccountAndDateRange, listStreakRowsDesc, and getTotalsByAccount filter by account and date', async () => {
      await seedUserProfile(ctx.db, { accountId: 'ACCINT020010', nickname: 'Range User' });
      await seedUserProfile(ctx.db, { accountId: 'ACCINT020011', nickname: 'Range Other' });
      await seedDailyStudyStat(ctx.db, {
        id: 'DSTINT020011',
        accountId: 'ACCINT020010',
        studyDate: '2026-12-01',
        effectiveStudySec: 100,
        attemptCount: 2,
        plannedCompletedCount: 1,
      });
      await seedDailyStudyStat(ctx.db, {
        id: 'DSTINT020012',
        accountId: 'ACCINT020010',
        studyDate: '2026-12-03',
        effectiveStudySec: 200,
        attemptCount: 4,
        plannedCompletedCount: 3,
      });
      await seedDailyStudyStat(ctx.db, {
        id: 'DSTINT020013',
        accountId: 'ACCINT020010',
        studyDate: '2026-12-05',
        effectiveStudySec: 300,
      });
      await seedDailyStudyStat(ctx.db, {
        id: 'DSTINT020014',
        accountId: 'ACCINT020011',
        studyDate: '2026-12-03',
        effectiveStudySec: 999,
        attemptCount: 99,
        plannedCompletedCount: 99,
      });

      const range = await dailyStudyStatMapper.listByAccountAndDateRange(
        'ACCINT020010',
        '2026-12-01',
        '2026-12-04',
      );
      expect(range.map((row) => toDateKey(row.study_date))).toEqual([
        '2026-12-01',
        '2026-12-03',
      ]);
      expect(
        await dailyStudyStatMapper.listByAccountAndDateRange(
          'ACCINT020010',
          '2027-01-01',
          '2027-01-02',
        ),
      ).toEqual([]);

      const streak = await dailyStudyStatMapper.listStreakRowsDesc('ACCINT020010', 2);
      expect(streak.map((row) => toDateKey(row.study_date))).toEqual([
        '2026-12-05',
        '2026-12-03',
      ]);
      const allRows = await dailyStudyStatMapper.listStreakRowsDesc('ACCINT020010', 10);
      expect(allRows).toHaveLength(3);
      expect(await dailyStudyStatMapper.listStreakRowsDesc('ACCINT020002', 5)).toEqual([]);

      const totals = await dailyStudyStatMapper.getTotalsByAccount('ACCINT020010');
      expect(totals).toEqual({
        totalEffectiveStudySec: 600,
        totalAttemptCount: 6,
        totalPlannedCompletedCount: 4,
      });
      expect(typeof totals.totalEffectiveStudySec).toBe('number');
      expect(typeof totals.totalAttemptCount).toBe('number');
      expect(typeof totals.totalPlannedCompletedCount).toBe('number');

      expect(await dailyStudyStatMapper.getTotalsByAccount('ACCINT020002')).toEqual({
        totalEffectiveStudySec: 0,
        totalAttemptCount: 0,
        totalPlannedCompletedCount: 0,
      });
    });
  });

  describe('SubscriptionMapper', () => {
    it('upsertSubscribe uses ON CONFLICT semantics and COALESCE for source_code_id', async () => {
      await seedUserProfile(ctx.db, { accountId: 'ACCINT020013', nickname: 'Subscribe User' });
      const group = await seedTaskGroup(ctx.db, {
        id: 'GRPINT020006',
        creatorAccountId: base.creator.account_id,
        title: 'Subscribe Group',
        visibility: 'PUBLIC',
        status: 'PUBLISHED',
      });
      const code = await seedSubscriptionCode(ctx.db, {
        id: 'CODINT020001',
        taskGroupId: group.id,
        creatorAccountId: base.creator.account_id,
      });

      const first = await subscriptionMapper.upsertSubscribe({
        id: 'SUBINT020001',
        accountId: 'ACCINT020013',
        taskGroupId: group.id,
      });
      expect(first.id).toBe('SUBINT020001');
      expect(first.is_new_insert).toBe(true);
      expect(first.status).toBe('SUBSCRIBED');
      expect(first.source_code_id).toBeNull();

      const second = await subscriptionMapper.upsertSubscribe({
        id: 'SUBINT020002',
        accountId: 'ACCINT020013',
        taskGroupId: group.id,
        sourceCodeId: code.id,
      });
      expect(second.id).toBe('SUBINT020001');
      expect(second.is_new_insert).toBe(false);
      expect(second.status).toBe('SUBSCRIBED');
      expect(second.source_code_id).toBe('CODINT020001');

      const third = await subscriptionMapper.upsertSubscribe({
        id: 'SUBINT020003',
        accountId: 'ACCINT020013',
        taskGroupId: group.id,
      });
      expect(third.id).toBe('SUBINT020001');
      expect(third.is_new_insert).toBe(false);
      expect(third.source_code_id).toBe('CODINT020001');

      const unsubscribed = await subscriptionMapper.unsubscribe('ACCINT020013', group.id);
      expect(unsubscribed?.status).toBe('UNSUBSCRIBED');
      const restored = await subscriptionMapper.upsertSubscribe({
        id: 'SUBINT020004',
        accountId: 'ACCINT020013',
        taskGroupId: group.id,
      });
      expect(restored.id).toBe('SUBINT020001');
      expect(restored.status).toBe('SUBSCRIBED');
      expect(restored.is_new_insert).toBe(false);
      expect(restored.source_code_id).toBe('CODINT020001');
    });

    it('listByAccount sorts pinned first and filters by status', async () => {
      await seedUserProfile(ctx.db, { accountId: 'ACCINT020014', nickname: 'Shelf User' });
      const groupIds = [
        'GRPINT020011',
        'GRPINT020012',
        'GRPINT020013',
        'GRPINT020014',
        'GRPINT020015',
      ];
      for (const groupId of groupIds) {
        await seedTaskGroup(ctx.db, {
          id: groupId,
          creatorAccountId: base.creator.account_id,
          title: `Shelf Group ${groupId.slice(-2)}`,
          status: 'PUBLISHED',
          visibility: 'PUBLIC',
        });
      }
      await seedSubscription(ctx.db, {
        id: 'SUBINT020011',
        accountId: 'ACCINT020014',
        taskGroupId: 'GRPINT020011',
        isPinned: true,
        pinnedAt: new Date('2026-12-10T00:00:00.000Z'),
        now: new Date('2026-12-01T00:00:00.000Z'),
        updatedAt: new Date('2026-12-01T00:00:00.000Z'),
      });
      await seedSubscription(ctx.db, {
        id: 'SUBINT020012',
        accountId: 'ACCINT020014',
        taskGroupId: 'GRPINT020012',
        isPinned: true,
        pinnedAt: new Date('2026-12-15T00:00:00.000Z'),
        now: new Date('2026-12-02T00:00:00.000Z'),
        updatedAt: new Date('2026-12-02T00:00:00.000Z'),
      });
      await seedSubscription(ctx.db, {
        id: 'SUBINT020013',
        accountId: 'ACCINT020014',
        taskGroupId: 'GRPINT020013',
        isPinned: false,
        now: new Date('2026-12-20T00:00:00.000Z'),
        updatedAt: new Date('2026-12-20T00:00:00.000Z'),
      });
      await seedSubscription(ctx.db, {
        id: 'SUBINT020014',
        accountId: 'ACCINT020014',
        taskGroupId: 'GRPINT020014',
        isPinned: false,
        now: new Date('2026-12-20T00:00:00.000Z'),
        updatedAt: new Date('2026-12-20T00:00:00.000Z'),
      });
      await seedSubscription(ctx.db, {
        id: 'SUBINT020015',
        accountId: 'ACCINT020014',
        taskGroupId: 'GRPINT020015',
        status: 'UNSUBSCRIBED',
        now: new Date('2026-12-25T00:00:00.000Z'),
        updatedAt: new Date('2026-12-25T00:00:00.000Z'),
      });

      const all = await subscriptionMapper.listByAccount('ACCINT020014');
      expect(all.map((row) => row.id)).toEqual([
        'SUBINT020012',
        'SUBINT020011',
        'SUBINT020015',
        'SUBINT020014',
        'SUBINT020013',
      ]);
      expect(all[0]?.is_pinned).toBe(true);
      expect(all[0]?.pinned_at).toBeInstanceOf(Date);
      expect(all[2]?.pinned_at).toBeNull();

      const subscribed = await subscriptionMapper.listByAccount(
        'ACCINT020014',
        'SUBSCRIBED',
      );
      expect(subscribed.map((row) => row.id)).toEqual([
        'SUBINT020012',
        'SUBINT020011',
        'SUBINT020014',
        'SUBINT020013',
      ]);
      expect(await subscriptionMapper.countPinnedByAccount('ACCINT020014')).toBe(2);
      expect(await subscriptionMapper.listByAccount('ACCINT020002')).toEqual([]);
    });
  });

  describe('DailyAiQuotaMapper', () => {
    it('increments each counter via upsert and preserves the original row id', async () => {
      await seedUserProfile(ctx.db, { accountId: 'ACCINT020015', nickname: 'Quota User' });
      expect(
        await dailyAiQuotaMapper.findByAccountAndDate('ACCINT020015', '2026-12-20'),
      ).toBeNull();

      const first = await dailyAiQuotaMapper.incrementVoiceSec(
        'QUOINT020001',
        'ACCINT020015',
        '2026-12-20',
        60,
      );
      expect(first.id).toBe('QUOINT020001');
      expect(first.voice_used_sec).toBe(60);
      expect(first.photo_used_count).toBe(0);
      expect(first.blurry_free_retry_count).toBe(0);
      expect(first.tts_generated_count).toBe(0);
      expect(toDateKey(first.quota_date)).toBe('2026-12-20');

      const second = await dailyAiQuotaMapper.incrementVoiceSec(
        'QUOINT020002',
        'ACCINT020015',
        '2026-12-20',
        40,
      );
      expect(second.id).toBe('QUOINT020001');
      expect(second.voice_used_sec).toBe(100);

      const photo1 = await dailyAiQuotaMapper.incrementPhotoCount(
        'QUOINT020003',
        'ACCINT020015',
        '2026-12-20',
        2,
      );
      expect(photo1.photo_used_count).toBe(2);
      expect(photo1.voice_used_sec).toBe(100);
      const photo2 = await dailyAiQuotaMapper.incrementPhotoCount(
        'QUOINT020004',
        'ACCINT020015',
        '2026-12-20',
        3,
      );
      expect(photo2.photo_used_count).toBe(5);

      const blurry1 = await dailyAiQuotaMapper.incrementBlurryFreeRetryCount(
        'QUOINT020005',
        'ACCINT020015',
        '2026-12-20',
        1,
      );
      const blurry2 = await dailyAiQuotaMapper.incrementBlurryFreeRetryCount(
        'QUOINT020006',
        'ACCINT020015',
        '2026-12-20',
        2,
      );
      expect(blurry1.blurry_free_retry_count).toBe(1);
      expect(blurry2.blurry_free_retry_count).toBe(3);

      const tts1 = await dailyAiQuotaMapper.incrementTtsGeneratedCount(
        'QUOINT020007',
        'ACCINT020015',
        '2026-12-20',
        4,
      );
      const tts2 = await dailyAiQuotaMapper.incrementTtsGeneratedCount(
        'QUOINT020008',
        'ACCINT020015',
        '2026-12-20',
        6,
      );
      expect(tts1.tts_generated_count).toBe(4);
      expect(tts2.tts_generated_count).toBe(10);

      const fetched = await dailyAiQuotaMapper.findByAccountAndDate(
        'ACCINT020015',
        '2026-12-20',
      );
      expect(fetched?.id).toBe('QUOINT020001');
      expect(fetched?.voice_used_sec).toBe(100);
      expect(fetched?.photo_used_count).toBe(5);
      expect(fetched?.blurry_free_retry_count).toBe(3);
      expect(fetched?.tts_generated_count).toBe(10);

      const otherDate = await dailyAiQuotaMapper.incrementVoiceSec(
        'QUOINT020009',
        'ACCINT020015',
        '2026-12-21',
        15,
      );
      expect(otherDate.id).toBe('QUOINT020009');
      expect(otherDate.voice_used_sec).toBe(15);
      expect(
        await dailyAiQuotaMapper.findByAccountAndDate('ACCINT020002', '2026-12-20'),
      ).toBeNull();
    });
  });

  describe('DailyGlobalAiCostMapper', () => {
    it('increments daily cost counters and applies conditional warning/trip updates', async () => {
      expect(await dailyGlobalAiCostMapper.findByDate('2026-12-20')).toBeNull();

      const first = await dailyGlobalAiCostMapper.incrementCost({
        costDate: '2026-12-20',
        asrUsedSecDelta: 10,
        vlmUsedImagesDelta: 2,
        ttsUsedCharsDelta: 100,
        estimatedCostFenDelta: 50,
      });
      expect(first.asr_used_sec).toBe(10);
      expect(first.vlm_used_images).toBe(2);
      expect(first.tts_used_chars).toBe(100);
      expect(first.estimated_cost_fen).toBe(50);
      expect(first.warning_sent_at).toBeNull();
      expect(first.auto_tripped_at).toBeNull();
      expect(toDateKey(first.cost_date)).toBe('2026-12-20');

      const second = await dailyGlobalAiCostMapper.incrementCost({
        costDate: '2026-12-20',
        asrUsedSecDelta: 5,
        vlmUsedImagesDelta: 1,
        ttsUsedCharsDelta: 20,
        estimatedCostFenDelta: 7,
      });
      expect(second.asr_used_sec).toBe(15);
      expect(second.vlm_used_images).toBe(3);
      expect(second.tts_used_chars).toBe(120);
      expect(second.estimated_cost_fen).toBe(57);

      const third = await dailyGlobalAiCostMapper.incrementCost({
        costDate: '2026-12-20',
        estimatedCostFenDelta: 3,
      });
      expect(third.asr_used_sec).toBe(15);
      expect(third.estimated_cost_fen).toBe(60);

      const sentAt = new Date('2026-12-20T10:00:00.000Z');
      const warning = await dailyGlobalAiCostMapper.markWarningSent('2026-12-20', sentAt);
      if (!(warning?.warning_sent_at instanceof Date)) {
        throw new Error('warning_sent_at should be a Date');
      }
      expect(warning.warning_sent_at.getTime()).toBe(sentAt.getTime());
      expect(
        await dailyGlobalAiCostMapper.markWarningSent(
          '2026-12-20',
          new Date('2026-12-20T11:00:00.000Z'),
        ),
      ).toBeNull();
      expect(await dailyGlobalAiCostMapper.markWarningSent('2026-12-21')).toBeNull();

      const trippedAt = new Date('2026-12-20T12:00:00.000Z');
      const tripped = await dailyGlobalAiCostMapper.markAutoTripped('2026-12-20', trippedAt);
      if (!(tripped?.auto_tripped_at instanceof Date)) {
        throw new Error('auto_tripped_at should be a Date');
      }
      expect(tripped.auto_tripped_at.getTime()).toBe(trippedAt.getTime());
      expect(
        await dailyGlobalAiCostMapper.markAutoTripped(
          '2026-12-20',
          new Date('2026-12-20T13:00:00.000Z'),
        ),
      ).toBeNull();
      expect(await dailyGlobalAiCostMapper.markAutoTripped('2026-12-21')).toBeNull();
    });
  });

  describe('GradingIdempotencyRecordMapper', () => {
    it('handles IN_FLIGHT acquisition, state transitions, and retry re-acquisition', async () => {
      const accountId = 'ACCINT020041';
      await seedUserProfile(ctx.db, { accountId, nickname: 'Idem User' });
      const future1 = new Date(Date.now() + 60 * 60 * 1000).toISOString();
      const future2 = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
      const future3 = new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString();

      const acquired = await gradingIdempotencyMapper.acquireInFlightLock({
        id: 'GIDINT020001',
        accountId,
        idempotencyKey: 'key-flow-1',
        lockExpiresAt: future1,
        expiresAt: future2,
      });
      expect(acquired?.id).toBe('GIDINT020001');
      expect(acquired?.state).toBe('IN_FLIGHT');
      expect(acquired?.http_status).toBeNull();
      expect(acquired?.response_snapshot).toBeNull();

      expect(
        await gradingIdempotencyMapper.acquireInFlightLock({
          id: 'GIDINT020010',
          accountId,
          idempotencyKey: 'key-flow-2',
          lockExpiresAt: future1,
          expiresAt: future2,
        }),
      ).toBeNull();
      expect(
        await gradingIdempotencyMapper.findByAccountAndKey(accountId, 'key-flow-2'),
      ).toBeNull();

      expect(
        await gradingIdempotencyMapper.acquireInFlightLock({
          id: 'GIDINT020011',
          accountId,
          idempotencyKey: 'key-flow-1',
          lockExpiresAt: future1,
          expiresAt: future2,
        }),
      ).toBeNull();

      const succeeded = await gradingIdempotencyMapper.markSucceeded(
        accountId,
        'key-flow-1',
        { result: 'ok' },
      );
      expect(succeeded?.state).toBe('SUCCEEDED');
      expect(succeeded?.http_status).toBe(200);
      expect(succeeded?.response_snapshot).toEqual({ result: 'ok' });

      const secondAcquire = await gradingIdempotencyMapper.acquireInFlightLock({
        id: 'GIDINT020002',
        accountId,
        idempotencyKey: 'key-flow-2',
        lockExpiresAt: future1,
        expiresAt: future2,
      });
      expect(secondAcquire?.id).toBe('GIDINT020002');
      expect(secondAcquire?.state).toBe('IN_FLIGHT');

      const blurry = await gradingIdempotencyMapper.markRejectedBlurry(
        accountId,
        'key-flow-2',
        { reason: 'blurry' },
      );
      expect(blurry?.state).toBe('REJECTED_BLURRY');
      expect(blurry?.http_status).toBe(422);
      expect(blurry?.response_snapshot).toEqual({ reason: 'blurry' });

      const thirdAcquire = await gradingIdempotencyMapper.acquireInFlightLock({
        id: 'GIDINT020003',
        accountId,
        idempotencyKey: 'key-flow-3',
        lockExpiresAt: future1,
        expiresAt: future2,
      });
      expect(thirdAcquire?.state).toBe('IN_FLIGHT');

      const failed = await gradingIdempotencyMapper.markFailedRetryable(
        accountId,
        'key-flow-3',
        503,
        { error: 'upstream' },
      );
      expect(failed?.state).toBe('FAILED_RETRYABLE');
      expect(failed?.http_status).toBe(503);
      expect(failed?.response_snapshot).toEqual({ error: 'upstream' });

      const reacquired = await gradingIdempotencyMapper.acquireInFlightLock({
        id: 'GIDINT020012',
        accountId,
        idempotencyKey: 'key-flow-3',
        lockExpiresAt: future2,
        expiresAt: future3,
      });
      expect(reacquired?.id).toBe('GIDINT020003');
      expect(reacquired?.state).toBe('IN_FLIGHT');
      expect(reacquired?.http_status).toBeNull();
      expect(reacquired?.response_snapshot).toBeNull();

      expect(
        await gradingIdempotencyMapper.markSucceeded(accountId, 'missing-key', { ok: true }),
      ).toBeNull();
      expect(
        await gradingIdempotencyMapper.markRejectedBlurry(accountId, 'missing-key', {}),
      ).toBeNull();
      expect(
        await gradingIdempotencyMapper.markFailedRetryable(accountId, 'missing-key'),
      ).toBeNull();
    });

    it('releaseExpiredInFlightLocks is scoped to account when provided', async () => {
      const past = new Date(Date.now() - 60 * 60 * 1000).toISOString();
      const future = new Date(Date.now() + 60 * 60 * 1000).toISOString();
      const futureExpiry = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();

      for (const [accountId, id, key] of [
        ['ACCINT020042', 'GIDINT020021', 'key-expired-b'],
        ['ACCINT020043', 'GIDINT020022', 'key-expired-c'],
        ['ACCINT020044', 'GIDINT020023', 'key-expired-d'],
      ] as const) {
        await seedUserProfile(ctx.db, { accountId, nickname: `Expired ${key}` });
        await gradingIdempotencyMapper.acquireInFlightLock({
          id,
          accountId,
          idempotencyKey: key,
          lockExpiresAt: past,
          expiresAt: futureExpiry,
        });
      }
      await seedUserProfile(ctx.db, { accountId: 'ACCINT020045', nickname: 'Active Lock' });
      await gradingIdempotencyMapper.acquireInFlightLock({
        id: 'GIDINT020024',
        accountId: 'ACCINT020045',
        idempotencyKey: 'key-active-e',
        lockExpiresAt: future,
        expiresAt: futureExpiry,
      });

      expect(
        await gradingIdempotencyMapper.releaseExpiredInFlightLocks('ACCINT020042'),
      ).toBe(1);
      const releasedB = await gradingIdempotencyMapper.findByAccountAndKey(
        'ACCINT020042',
        'key-expired-b',
      );
      expect(releasedB?.state).toBe('FAILED_RETRYABLE');
      const stillInFlightC = await gradingIdempotencyMapper.findByAccountAndKey(
        'ACCINT020043',
        'key-expired-c',
      );
      expect(stillInFlightC?.state).toBe('IN_FLIGHT');

      const globalReleased = await gradingIdempotencyMapper.releaseExpiredInFlightLocks();
      expect(globalReleased).toBe(2);
      expect(
        (await gradingIdempotencyMapper.findByAccountAndKey('ACCINT020043', 'key-expired-c'))
          ?.state,
      ).toBe('FAILED_RETRYABLE');
      expect(
        (await gradingIdempotencyMapper.findByAccountAndKey('ACCINT020044', 'key-expired-d'))
          ?.state,
      ).toBe('FAILED_RETRYABLE');
      expect(
        (await gradingIdempotencyMapper.findByAccountAndKey('ACCINT020045', 'key-active-e'))
          ?.state,
      ).toBe('IN_FLIGHT');
    });

    it('deleteExpired removes only expired records up to the limit', async () => {
      const past = new Date(Date.now() - 60 * 60 * 1000).toISOString();
      const futureLock = new Date(Date.now() + 60 * 60 * 1000).toISOString();
      const futureExpiry = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();

      await seedUserProfile(ctx.db, { accountId: 'ACCINT020046', nickname: 'Delete Expired' });
      await gradingIdempotencyMapper.acquireInFlightLock({
        id: 'GIDINT020031',
        accountId: 'ACCINT020046',
        idempotencyKey: 'key-delete-expired',
        lockExpiresAt: futureLock,
        expiresAt: past,
      });
      await seedUserProfile(ctx.db, { accountId: 'ACCINT020047', nickname: 'Delete Active' });
      await gradingIdempotencyMapper.acquireInFlightLock({
        id: 'GIDINT020032',
        accountId: 'ACCINT020047',
        idempotencyKey: 'key-delete-active',
        lockExpiresAt: futureLock,
        expiresAt: futureExpiry,
      });

      const deleted = await gradingIdempotencyMapper.deleteExpired(100);
      expect(deleted).toBe(1);
      expect(
        await gradingIdempotencyMapper.findByAccountAndKey(
          'ACCINT020046',
          'key-delete-expired',
        ),
      ).toBeNull();
      expect(
        await gradingIdempotencyMapper.findByAccountAndKey(
          'ACCINT020047',
          'key-delete-active',
        ),
      ).not.toBeNull();

      expect(await gradingIdempotencyMapper.deleteExpired(100)).toBe(0);
    });
  });

  describe('TaskGroupMapper', () => {
    it('listByCreator, countNonDeletedByCreator, and findByIdAndCreator enforce ownership', async () => {
      await seedUserProfile(ctx.db, { accountId: 'ACCINT020031', nickname: 'Creator One' });
      await seedUserProfile(ctx.db, { accountId: 'ACCINT020032', nickname: 'Creator Two' });

      await seedTaskGroup(ctx.db, {
        id: 'GRPINT020031',
        creatorAccountId: 'ACCINT020031',
        title: 'Own Draft One',
        status: 'DRAFT',
        now: new Date('2026-12-10T00:00:00.000Z'),
      });
      await seedTaskGroup(ctx.db, {
        id: 'GRPINT020032',
        creatorAccountId: 'ACCINT020031',
        title: 'Own Published',
        status: 'PUBLISHED',
        now: new Date('2026-12-12T00:00:00.000Z'),
      });
      await seedTaskGroup(ctx.db, {
        id: 'GRPINT020033',
        creatorAccountId: 'ACCINT020031',
        title: 'Own Draft Two',
        status: 'DRAFT',
        now: new Date('2026-12-12T00:00:00.000Z'),
      });
      await seedTaskGroup(ctx.db, {
        id: 'GRPINT020034',
        creatorAccountId: 'ACCINT020032',
        title: 'Other Published',
        status: 'PUBLISHED',
        now: new Date('2026-12-15T00:00:00.000Z'),
      });

      const all = await taskGroupMapper.listByCreator('ACCINT020031');
      expect(all.map((row) => row.id)).toEqual([
        'GRPINT020033',
        'GRPINT020032',
        'GRPINT020031',
      ]);
      const drafts = await taskGroupMapper.listByCreator('ACCINT020031', 'DRAFT');
      expect(drafts.map((row) => row.id)).toEqual(['GRPINT020033', 'GRPINT020031']);
      const published = await taskGroupMapper.listByCreator('ACCINT020031', 'PUBLISHED');
      expect(published.map((row) => row.id)).toEqual(['GRPINT020032']);
      expect(await taskGroupMapper.listByCreator('ACCINT020002')).toEqual([]);

      expect(await taskGroupMapper.countNonDeletedByCreator('ACCINT020031')).toBe(3);
      expect(await taskGroupMapper.countNonDeletedByCreator('ACCINT020032')).toBe(1);
      expect(await taskGroupMapper.countNonDeletedByCreator('ACCINT020002')).toBe(0);

      expect(
        (await taskGroupMapper.findByIdAndCreator('GRPINT020031', 'ACCINT020031'))?.title,
      ).toBe('Own Draft One');
      expect(
        await taskGroupMapper.findByIdAndCreator('GRPINT020031', 'ACCINT020032'),
      ).toBeNull();
      expect(
        await taskGroupMapper.findByIdAndCreator('GRPMISSING02', 'ACCINT020031'),
      ).toBeNull();

      const official = await taskGroupMapper.listOfficialStarterGroups();
      expect(official).toHaveLength(2);
      expect(official.every((row) => row.is_official_starter && row.status === 'PUBLISHED')).toBe(
        true,
      );
    });
  });

  describe('TaskProgressMapper JOIN query', () => {
    it('listDueReviews joins tasks and active subscriptions with date cast', async () => {
      await seedUserProfile(ctx.db, { accountId: 'ACCINT020021', nickname: 'Due User' });
      const group = await seedTaskGroup(ctx.db, {
        id: 'GRPINT020021',
        creatorAccountId: base.creator.account_id,
        title: 'Due Group',
        status: 'PUBLISHED',
        visibility: 'PUBLIC',
      });
      const activeTask = await seedTaskWithSteps(ctx.db, {
        id: 'TSKINT020021',
        taskGroupId: group.id,
        title: 'Active Due Task',
      });
      const removedTask = await seedTaskWithSteps(ctx.db, {
        id: 'TSKINT020022',
        taskGroupId: group.id,
        title: 'Removed Due Task',
        status: 'REMOVED',
      });
      const futureTask = await seedTaskWithSteps(ctx.db, {
        id: 'TSKINT020023',
        taskGroupId: group.id,
        title: 'Future Task',
      });

      await seedSubscription(ctx.db, {
        id: 'SUBINT020021',
        accountId: 'ACCINT020021',
        taskGroupId: group.id,
      });
      await seedTaskProgress(ctx.db, {
        id: 'TPRINT020021',
        accountId: 'ACCINT020021',
        taskGroupId: group.id,
        taskId: activeTask.task.id,
        status: 'LEARNING',
        completedReviewRounds: 1,
        nextDueDate: '2026-12-19',
      });
      await seedTaskProgress(ctx.db, {
        id: 'TPRINT020022',
        accountId: 'ACCINT020021',
        taskGroupId: group.id,
        taskId: removedTask.task.id,
        status: 'LEARNING',
        completedReviewRounds: 1,
        nextDueDate: '2026-12-19',
      });
      await seedTaskProgress(ctx.db, {
        id: 'TPRINT020023',
        accountId: 'ACCINT020021',
        taskGroupId: group.id,
        taskId: futureTask.task.id,
        status: 'LEARNING',
        completedReviewRounds: 1,
        nextDueDate: '2026-12-25',
      });

      const due: TaskProgressRow[] = await taskProgressMapper.listDueReviews(
        'ACCINT020021',
        '2026-12-20',
        10,
      );
      expect(due.map((row) => row.id)).toEqual(['TPRINT020021']);

      await ctx.query(
        `UPDATE vipaa.subscriptions
         SET status = 'UNSUBSCRIBED'
         WHERE id = $1`,
        ['SUBINT020021'],
      );
      expect(await taskProgressMapper.listDueReviews('ACCINT020021', '2026-12-20', 10)).toEqual(
        [],
      );
    });
  });
});
