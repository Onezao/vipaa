/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { ApiError } from '@topeetop/shared-core';
import type { DbClient } from '../../src/db/BaseMapper.js';
import { ComplianceAuditLogMapper } from '../../src/db/ComplianceAuditLogMapper.js';
import { SubscriptionCodeMapper } from '../../src/db/SubscriptionCodeMapper.js';
import { SubscriptionMapper } from '../../src/db/SubscriptionMapper.js';
import { TaskGroupMapper } from '../../src/db/TaskGroupMapper.js';
import { TaskMapper } from '../../src/db/TaskMapper.js';
import { TaskProgressMapper } from '../../src/db/TaskProgressMapper.js';
import { TaskStepMapper } from '../../src/db/TaskStepMapper.js';
import { UserProfileMapper } from '../../src/db/UserProfileMapper.js';
import { SubscriptionCodeService } from '../../src/modules/content/SubscriptionCodeService.js';
import { SubscriptionLibraryService } from '../../src/modules/content/SubscriptionLibraryService.js';
import { TaskGroupService } from '../../src/modules/content/TaskGroupService.js';
import type { TaskGroupRow, TaskStepRow } from '../../src/types/index.js';
import {
  createEphemeralPgContext,
  type PgTestContext,
} from './helpers/pgTestHarness.js';
import {
  seedBaseEntities,
  seedSubscriptionCode,
  seedTaskGroup,
  seedTaskWithSteps,
  seedUserProfile,
  type SeedBaseEntitiesResult,
} from './helpers/seedFactory.js';

interface Gate {
  promise: Promise<void>;
  release: () => void;
}

function createGate(): Gate {
  let releaseFn: () => void = () => undefined;
  const promise = new Promise<void>((resolve) => {
    releaseFn = resolve;
  });
  return { promise, release: () => releaseFn() };
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label}_TIMEOUT_AFTER_${ms}MS`));
    }, ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

describe('L3 transactions and concurrency against real PostgreSQL', () => {
  let ctx: PgTestContext;
  let base: SeedBaseEntitiesResult;

  let taskGroupMapper: TaskGroupMapper;
  let taskMapper: TaskMapper;
  let taskStepMapper: TaskStepMapper;
  let subscriptionMapper: SubscriptionMapper;
  let subscriptionCodeMapper: SubscriptionCodeMapper;
  let complianceAuditLogMapper: ComplianceAuditLogMapper;
  let taskProgressMapper: TaskProgressMapper;
  let userProfileMapper: UserProfileMapper;

  beforeAll(async () => {
    ctx = await createEphemeralPgContext('transactions');
    base = await seedBaseEntities(ctx.db);

    taskGroupMapper = new TaskGroupMapper(ctx.db);
    taskMapper = new TaskMapper(ctx.db);
    taskStepMapper = new TaskStepMapper(ctx.db);
    subscriptionMapper = new SubscriptionMapper(ctx.db);
    subscriptionCodeMapper = new SubscriptionCodeMapper(ctx.db);
    complianceAuditLogMapper = new ComplianceAuditLogMapper(ctx.db);
    taskProgressMapper = new TaskProgressMapper(ctx.db);
    userProfileMapper = new UserProfileMapper(ctx.db);
  });

  afterAll(async () => {
    await ctx.assertInvariantsClean();
    await ctx.dispose();
  });

  it('findByIdForUpdate blocks a second transaction until the first commits and sees committed data', async () => {
    const group = await seedTaskGroup(ctx.db, {
      id: 'GRPINT030001',
      creatorAccountId: base.creator.account_id,
      title: 'Row Lock Group',
      status: 'PUBLISHED',
      visibility: 'PUBLIC',
    });

    const lockAcquired = createGate();
    const releaseFirst = createGate();
    let tx1Promise: Promise<string> | null = null;
    let tx2Promise: Promise<TaskGroupRow | null> | null = null;
    let tx2Started = false;
    let tx2Finished = false;

    try {
      tx1Promise = ctx.db.executeTx(async (client: DbClient) => {
        const locked = await taskGroupMapper.findByIdForUpdate(group.id, client);
        if (!locked) {
          throw new Error('LOCK_ROW_MISSING');
        }
        lockAcquired.release();
        await releaseFirst.promise;
        await taskGroupMapper.updateStatus(group.id, 'TAKEDOWN', 'CREATOR', client);
        return 'tx1-committed';
      });

      await withTimeout(lockAcquired.promise, 3000, 'LOCK_ACQUIRE');

      tx2Promise = ctx.db.executeTx(async (client: DbClient) => {
        tx2Started = true;
        const row = await taskGroupMapper.findByIdForUpdate(group.id, client);
        tx2Finished = true;
        return row;
      });

      await delay(200);
      expect(tx2Started).toBe(true);
      expect(tx2Finished).toBe(false);

      releaseFirst.release();
      const tx1Result = await withTimeout(tx1Promise, 3000, 'TX1_SETTLE');
      const row2 = await withTimeout(tx2Promise, 3000, 'TX2_SETTLE');
      expect(tx1Result).toBe('tx1-committed');
      expect(tx2Finished).toBe(true);
      expect(row2?.status).toBe('TAKEDOWN');
      expect(row2?.takedown_reason).toBe('CREATOR');

      const persisted = await taskGroupMapper.findById(group.id);
      expect(persisted?.status).toBe('TAKEDOWN');
    } finally {
      releaseFirst.release();
      const pending: Array<Promise<unknown>> = [];
      if (tx1Promise) {
        pending.push(tx1Promise);
      }
      if (tx2Promise) {
        pending.push(tx2Promise);
      }
      await Promise.allSettled(pending);
    }
  });

  it('claimDeferredTtsSteps uses FOR UPDATE SKIP LOCKED so concurrent transactions claim disjoint rows', async () => {
    const group = await seedTaskGroup(ctx.db, {
      id: 'GRPINT030002',
      creatorAccountId: base.creator.account_id,
      title: 'Skip Locked Group',
      status: 'DRAFT',
    });
    await seedTaskWithSteps(ctx.db, {
      id: 'TSKINT030001',
      taskGroupId: group.id,
      steps: [
        {
          id: 'STPINT030001',
          stepOrder: 1,
          ttsStatus: 'DEFERRED_TOMORROW',
          now: new Date('2026-12-20T01:00:00.000Z'),
        },
        {
          id: 'STPINT030002',
          stepOrder: 2,
          ttsStatus: 'DEFERRED_TOMORROW',
          now: new Date('2026-12-20T02:00:00.000Z'),
        },
        {
          id: 'STPINT030003',
          stepOrder: 3,
          ttsStatus: 'DRAFT_ON_DEMAND',
          now: new Date('2026-12-20T00:30:00.000Z'),
        },
      ],
    });

    const claimHeld = createGate();
    const releaseFirst = createGate();
    let tx1Promise: Promise<TaskStepRow[]> | null = null;
    let tx2Promise: Promise<TaskStepRow[]> | null = null;

    try {
      tx1Promise = ctx.db.executeTx(async (client: DbClient) => {
        const claimed = await taskStepMapper.claimDeferredTtsSteps(1, client);
        claimHeld.release();
        await releaseFirst.promise;
        return claimed;
      });

      await withTimeout(claimHeld.promise, 3000, 'CLAIM_HELD');

      tx2Promise = ctx.db.executeTx(async (client: DbClient) =>
        taskStepMapper.claimDeferredTtsSteps(1, client),
      );
      const tx2Claimed = await withTimeout(tx2Promise, 2000, 'TX2_SKIP_LOCKED_CLAIM');
      expect(tx2Claimed.map((row) => row.id)).toEqual(['STPINT030002']);

      releaseFirst.release();
      const tx1Claimed = await withTimeout(tx1Promise, 3000, 'TX1_SETTLE');
      expect(tx1Claimed.map((row) => row.id)).toEqual(['STPINT030001']);

      const combined = [...tx1Claimed, ...tx2Claimed].map((row) => row.id);
      expect(new Set(combined).size).toBe(2);

      const persisted = await taskStepMapper.listByTaskIds(['TSKINT030001']);
      const statusById = new Map(persisted.map((row) => [row.id, row.tts_status]));
      expect(statusById.get('STPINT030001')).toBe('PENDING');
      expect(statusById.get('STPINT030002')).toBe('PENDING');
      expect(statusById.get('STPINT030003')).toBe('DRAFT_ON_DEMAND');
      expect(await taskStepMapper.claimDeferredTtsSteps(10)).toEqual([]);
    } finally {
      releaseFirst.release();
      const pending: Array<Promise<unknown>> = [];
      if (tx1Promise) {
        pending.push(tx1Promise);
      }
      if (tx2Promise) {
        pending.push(tx2Promise);
      }
      await Promise.allSettled(pending);
    }
  });

  it('db.executeTx rolls back all table writes when the callback throws', async () => {
    let caught: unknown = null;
    try {
      await ctx.db.executeTx(async (client: DbClient) => {
        await taskGroupMapper.create(
          {
            id: 'GRPINT030011',
            creatorAccountId: base.creator.account_id,
            title: 'Rollback Group',
            category: 'SPACED_REPETITION',
            subject: 'CHINESE',
          },
          client,
        );
        await taskMapper.create(
          {
            id: 'TSKINT030011',
            taskGroupId: 'GRPINT030011',
            title: 'Rollback Task',
          },
          client,
        );
        await taskStepMapper.create(
          {
            id: 'STPINT030011',
            taskId: 'TSKINT030011',
            capabilityKey: 'voice_recite',
            payload: { reference_text: 'rollback text' },
          },
          client,
        );
        await complianceAuditLogMapper.insert(
          {
            id: 'AUDINT030011',
            accountId: base.creator.account_id,
            actorId: base.creator.account_id,
            eventType: 'ROLLBACK_TEST',
            payload: { ok: true },
          },
          client,
        );
        throw new Error('ROLLBACK_SENTINEL');
      });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(Error);
    expect((caught as Error).message).toBe('ROLLBACK_SENTINEL');

    const groupCount = await ctx.query<{ total: number }>(
      `SELECT COUNT(*)::int AS total FROM vipaa.task_groups WHERE id = $1`,
      ['GRPINT030011'],
    );
    const taskCount = await ctx.query<{ total: number }>(
      `SELECT COUNT(*)::int AS total FROM vipaa.tasks WHERE id = $1`,
      ['TSKINT030011'],
    );
    const stepCount = await ctx.query<{ total: number }>(
      `SELECT COUNT(*)::int AS total FROM vipaa.task_steps WHERE id = $1`,
      ['STPINT030011'],
    );
    const auditCount = await ctx.query<{ total: number }>(
      `SELECT COUNT(*)::int AS total FROM vipaa.compliance_audit_logs WHERE id = $1`,
      ['AUDINT030011'],
    );
    expect(Number(groupCount[0]?.total ?? -1)).toBe(0);
    expect(Number(taskCount[0]?.total ?? -1)).toBe(0);
    expect(Number(stepCount[0]?.total ?? -1)).toBe(0);
    expect(Number(auditCount[0]?.total ?? -1)).toBe(0);

    expect((await taskGroupMapper.findById(base.publicGroup.id))?.id).toBe(
      base.publicGroup.id,
    );
  });

  it('TaskGroupService.createTaskGroup rolls back group row when a child task insert fails', async () => {
    await seedUserProfile(ctx.db, { accountId: 'ACCINT030001', nickname: 'Atomic Creator' });
    const service = new TaskGroupService({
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

    let caught: unknown = null;
    try {
      await service.createTaskGroup({
        creatorAccountId: 'ACCINT030001',
        title: 'Atomic Failure Group',
        category: 'SPACED_REPETITION',
        subject: 'CHINESE',
        tasks: [
          {
            title: 'X'.repeat(130),
            payload: { reference_text: 'Atomic failure payload' },
          },
        ],
      });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(Error);
    expect((caught as { code?: string }).code).toBe('22001');

    expect(await taskGroupMapper.countNonDeletedByCreator('ACCINT030001')).toBe(0);
    const lingeringTasks = await ctx.query<{ total: number }>(
      `SELECT COUNT(*)::int AS total
       FROM vipaa.tasks
       WHERE title = $1`,
      ['X'.repeat(130)],
    );
    expect(Number(lingeringTasks[0]?.total ?? -1)).toBe(0);
    const lingeringLogs = await ctx.query<{ total: number }>(
      `SELECT COUNT(*)::int AS total
       FROM vipaa.compliance_audit_logs
       WHERE account_id = $1`,
      ['ACCINT030001'],
    );
    expect(Number(lingeringLogs[0]?.total ?? -1)).toBe(0);
  });

  it('concurrent subscription code redemption allows exactly one winner and no dirty rows', async () => {
    await seedUserProfile(ctx.db, { accountId: 'ACCINT030002', nickname: 'Redeem User A' });
    await seedUserProfile(ctx.db, { accountId: 'ACCINT030003', nickname: 'Redeem User B' });
    const group = await seedTaskGroup(ctx.db, {
      id: 'GRPINT030004',
      creatorAccountId: base.creator.account_id,
      title: 'Redeem Race Group',
      status: 'PUBLISHED',
      visibility: 'PUBLIC',
    });
    await seedSubscriptionCode(ctx.db, {
      id: 'CODINT030001',
      taskGroupId: group.id,
      creatorAccountId: base.creator.account_id,
      code: 'ABCD2345',
      codeType: 'SINGLE_USE',
      maxUses: 1,
    });

    const service = new SubscriptionCodeService({
      db: ctx.db,
      taskGroupMapper,
      subscriptionCodeMapper,
      subscriptionMapper,
      complianceAuditLogMapper,
    });

    const results = await Promise.allSettled([
      service.redeemCode({ accountId: 'ACCINT030002', rawCode: 'ABCD2345' }),
      service.redeemCode({ accountId: 'ACCINT030003', rawCode: 'ABCD2345' }),
    ]);

    const fulfilled = results.filter(
      (result): result is PromiseFulfilledResult<Awaited<ReturnType<typeof service.redeemCode>>> =>
        result.status === 'fulfilled',
    );
    const rejected = results.filter(
      (result): result is PromiseRejectedResult => result.status === 'rejected',
    );
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);

    const rejection = rejected[0]?.reason;
    expect(rejection).toBeInstanceOf(ApiError);
    const apiError = rejection as ApiError;
    expect(apiError.statusCode).toBe(409);
    expect(apiError.errorCode).toBe('SUBSCRIPTION_CODE_EXHAUSTED');
    expect(fulfilled[0]?.value.taskGroupId).toBe(group.id);

    const winnerIndex = results.findIndex((result) => result.status === 'fulfilled');
    const winnerAccountId = winnerIndex === 0 ? 'ACCINT030002' : 'ACCINT030003';
    const loserAccountId = winnerIndex === 0 ? 'ACCINT030003' : 'ACCINT030002';

    const codeRow = await subscriptionCodeMapper.findByCode('ABCD2345');
    expect(codeRow?.status).toBe('EXHAUSTED');
    expect(codeRow?.used_count).toBe(1);

    const subscriptionRows = await ctx.query<{ account_id: string; source_code_id: string | null }>(
      `SELECT account_id, source_code_id
       FROM vipaa.subscriptions
       WHERE task_group_id = $1
       ORDER BY account_id ASC`,
      [group.id],
    );
    expect(subscriptionRows).toHaveLength(1);
    expect(subscriptionRows[0]?.account_id).toBe(winnerAccountId);
    expect(subscriptionRows[0]?.source_code_id).toBe('CODINT030001');
    expect(await subscriptionMapper.findByAccountAndGroup(loserAccountId, group.id)).toBeNull();

    const updatedGroup = await taskGroupMapper.findById(group.id);
    expect(updatedGroup?.subscriber_count).toBe(1);
  });

  it('concurrent joinStarterGroup calls for the same account create one subscription and increment count once', async () => {
    await seedUserProfile(ctx.db, { accountId: 'ACCINT030004', nickname: 'Starter Joiner' });
    const service = new SubscriptionLibraryService({
      db: ctx.db,
      taskGroupMapper,
      taskMapper,
      subscriptionMapper,
      taskProgressMapper,
    });

    const starterGroupId = 'GRPSTARTCN01';
    const results = await Promise.allSettled([
      service.joinStarterGroup({ accountId: 'ACCINT030004', taskGroupId: starterGroupId }),
      service.joinStarterGroup({ accountId: 'ACCINT030004', taskGroupId: starterGroupId }),
    ]);

    expect(results.every((result) => result.status === 'fulfilled')).toBe(true);
    const values = results
      .filter(
        (result): result is PromiseFulfilledResult<Awaited<ReturnType<typeof service.joinStarterGroup>>> =>
          result.status === 'fulfilled',
      )
      .map((result) => result.value);
    expect(values).toHaveLength(2);
    expect(values.filter((value) => value.isNewSubscription)).toHaveLength(1);
    expect(values.filter((value) => !value.isNewSubscription)).toHaveLength(1);
    expect(values[0]?.firstTaskId).toBe('TSKSTRTCN001');
    expect(values[1]?.firstTaskId).toBe('TSKSTRTCN001');

    const subscriptionCount = await ctx.query<{ total: number }>(
      `SELECT COUNT(*)::int AS total
       FROM vipaa.subscriptions
       WHERE account_id = $1 AND task_group_id = $2`,
      ['ACCINT030004', starterGroupId],
    );
    expect(Number(subscriptionCount[0]?.total ?? -1)).toBe(1);

    const starterGroup = await taskGroupMapper.findById(starterGroupId);
    expect(starterGroup?.subscriber_count).toBe(1);
  });
});
