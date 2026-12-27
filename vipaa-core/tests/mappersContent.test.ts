/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { DatabaseService } from '@topeetop/shared-core';
import type { DbClient } from '../src/db/BaseMapper.js';
import { ComplianceAuditLogMapper } from '../src/db/ComplianceAuditLogMapper.js';
import { SubscriptionCodeMapper } from '../src/db/SubscriptionCodeMapper.js';
import { SubscriptionMapper } from '../src/db/SubscriptionMapper.js';
import { TaskGroupMapper } from '../src/db/TaskGroupMapper.js';
import { TaskMapper } from '../src/db/TaskMapper.js';
import { TaskStepMapper } from '../src/db/TaskStepMapper.js';
import { UserProfileMapper } from '../src/db/UserProfileMapper.js';

function createMockDb(rows: Record<string, unknown>[] = []): {
  db: DatabaseService;
  executeQuery: jest.Mock<Promise<Record<string, unknown>[]>, [string, unknown[]?]>;
} {
  const executeQuery = jest.fn<Promise<Record<string, unknown>[]>, [string, unknown[]?]>(
    async () => rows,
  );
  return {
    db: { executeQuery } as unknown as DatabaseService,
    executeQuery,
  };
}

function createMockClient(
  rows: Record<string, unknown>[] = [],
  rowCount?: number,
): {
  client: DbClient;
  query: jest.Mock<
    Promise<{ rows: Record<string, unknown>[]; rowCount?: number | null }>,
    [string, unknown[]?]
  >;
} {
  const query = jest.fn<
    Promise<{ rows: Record<string, unknown>[]; rowCount?: number | null }>,
    [string, unknown[]?]
  >(async () => ({ rows, rowCount: rowCount ?? rows.length }));
  return { client: { query }, query };
}

describe('content mappers (DI mockDb)', () => {
  it('throws DATABASE_SERVICE_REQUIRED when constructed without db', () => {
    expect(() => new UserProfileMapper()).toThrow('DATABASE_SERVICE_REQUIRED');
    expect(() => new ComplianceAuditLogMapper()).toThrow('DATABASE_SERVICE_REQUIRED');
    expect(() => new TaskGroupMapper()).toThrow('DATABASE_SERVICE_REQUIRED');
    expect(() => new TaskMapper()).toThrow('DATABASE_SERVICE_REQUIRED');
    expect(() => new TaskStepMapper()).toThrow('DATABASE_SERVICE_REQUIRED');
    expect(() => new SubscriptionCodeMapper()).toThrow('DATABASE_SERVICE_REQUIRED');
    expect(() => new SubscriptionMapper()).toThrow('DATABASE_SERVICE_REQUIRED');
  });

  describe('UserProfileMapper', () => {
    it('passes optional DbClient through for updateAccountStatus and uses vipaa. prefix', async () => {
      const { db, executeQuery } = createMockDb();
      const { client, query } = createMockClient([
        { account_id: 'acc000000001', account_status: 'DELETING' },
      ]);
      const mapper = new UserProfileMapper(db);

      const updated = await mapper.updateAccountStatus('acc000000001', 'DELETING', client);

      expect(executeQuery).not.toHaveBeenCalled();
      expect(query).toHaveBeenCalledTimes(1);
      const [sql, params] = query.mock.calls[0];
      expect(sql).toContain('UPDATE vipaa.user_profiles');
      expect(sql).toContain('account_status = $2');
      expect(params).toEqual(['acc000000001', 'DELETING']);
      expect(updated?.account_status).toBe('DELETING');
    });

    it('lists profiles by status for worker compensation', async () => {
      const { db, executeQuery } = createMockDb([{ account_id: 'acc000000002' }]);
      const mapper = new UserProfileMapper(db);

      const rows = await mapper.listByAccountStatus('DELETING', 25);

      const [sql, params] = executeQuery.mock.calls[0];
      expect(sql).toContain('FROM vipaa.user_profiles');
      expect(sql).toContain('WHERE account_status = $1');
      expect(params).toEqual(['DELETING', 25]);
      expect(rows).toHaveLength(1);
    });
  });

  describe('ComplianceAuditLogMapper', () => {
    it('generates a 12-char ID on insert and targets vipaa.compliance_audit_logs', async () => {
      const { db, executeQuery } = createMockDb([{ id: 'generated123' }]);
      const mapper = new ComplianceAuditLogMapper(db);

      await mapper.insert({
        accountId: 'acc000000001',
        actorId: 'adm000000001',
        eventType: 'ACCOUNT_DELETION_REQUESTED',
        payload: { reason: 'user_request' },
      });

      expect(executeQuery).toHaveBeenCalledTimes(1);
      const [sql, params] = executeQuery.mock.calls[0];
      expect(sql).toContain('INSERT INTO vipaa.compliance_audit_logs');
      expect(typeof params?.[0]).toBe('string');
      expect((params?.[0] as string).length).toBe(12);
      expect(params?.[1]).toBe('acc000000001');
      expect(params?.[2]).toBe('adm000000001');
      expect(params?.[3]).toBe('ACCOUNT_DELETION_REQUESTED');
      expect(params?.[4]).toBe(JSON.stringify({ reason: 'user_request' }));
    });
  });

  describe('TaskGroupMapper', () => {
    it('guards deleteByIdAndCreator to DRAFT or PUBLISHED with zero subscribers', async () => {
      const { db, executeQuery } = createMockDb();
      const { client, query } = createMockClient([], 1);
      const mapper = new TaskGroupMapper(db);

      const deleted = await mapper.deleteByIdAndCreator('grp000000001', 'crt000000001', client);

      expect(deleted).toBe(true);
      expect(executeQuery).not.toHaveBeenCalled();
      const [sql, params] = query.mock.calls[0];
      expect(sql).toContain('DELETE FROM vipaa.task_groups');
      expect(sql).toContain("status = 'DRAFT'");
      expect(sql).toContain("status = 'PUBLISHED' AND subscriber_count = 0");
      expect(params).toEqual(['grp000000001', 'crt000000001']);
    });

    it('uses FOR UPDATE in findByIdForUpdate and atomic GREATEST in incrementActiveTaskCount', async () => {
      const { db, executeQuery } = createMockDb([{ id: 'grp000000001' }]);
      const mapper = new TaskGroupMapper(db);

      await mapper.findByIdForUpdate('grp000000001');
      await mapper.incrementActiveTaskCount('grp000000001', -1, null);

      expect(executeQuery.mock.calls[0][0]).toContain('FOR UPDATE');
      expect(executeQuery.mock.calls[1][0]).toContain(
        'active_task_count = GREATEST(0, active_task_count + $2)',
      );
      expect(executeQuery.mock.calls[1][1]).toEqual(['grp000000001', -1, null]);
    });
  });

  describe('TaskMapper', () => {
    it('builds a single multi-row INSERT for createBatch', async () => {
      const { db, executeQuery } = createMockDb([
        { id: 'tsk000000001' },
        { id: 'tsk000000002' },
      ]);
      const mapper = new TaskMapper(db);

      const rows = await mapper.createBatch([
        {
          id: 'tsk000000001',
          taskGroupId: 'grp000000001',
          sortOrder: 1,
          title: 'Task One',
        },
        {
          id: 'tsk000000002',
          taskGroupId: 'grp000000001',
          sortOrder: 2,
          title: 'Task Two',
        },
      ]);

      expect(rows).toHaveLength(2);
      expect(executeQuery).toHaveBeenCalledTimes(1);
      const [sql, params] = executeQuery.mock.calls[0];
      expect(sql).toContain('INSERT INTO vipaa.tasks');
      expect(sql).toContain('($1, $2, $3, $4, $5, $6, $7), ($8, $9, $10, $11, $12, $13, $14)');
      expect(params).toHaveLength(14);
    });

    it('returns empty array for empty createBatch and rejects batches over 300', async () => {
      const { db, executeQuery } = createMockDb();
      const mapper = new TaskMapper(db);

      expect(await mapper.createBatch([])).toEqual([]);
      expect(executeQuery).not.toHaveBeenCalled();

      const oversized = Array.from({ length: 301 }, (_, index) => ({
        taskGroupId: 'grp000000001',
        title: `Task ${index}`,
      }));
      await expect(mapper.createBatch(oversized)).rejects.toThrow('TASK_BATCH_LIMIT_EXCEEDED');
    });

    it('uses unnest in reorderBatch inside caller transaction', async () => {
      const { db, executeQuery } = createMockDb();
      const { client, query } = createMockClient([], 2);
      const mapper = new TaskMapper(db);

      const affected = await mapper.reorderBatch(
        'grp000000001',
        [
          { id: 'tsk000000001', sortOrder: 2 },
          { id: 'tsk000000002', sortOrder: 1 },
        ],
        client,
      );

      expect(affected).toBe(2);
      expect(executeQuery).not.toHaveBeenCalled();
      const [sql, params] = query.mock.calls[0];
      expect(sql).toContain('UPDATE vipaa.tasks');
      expect(sql).toContain('unnest($2::varchar[], $3::int[])');
      expect(params).toEqual([
        'grp000000001',
        ['tsk000000001', 'tsk000000002'],
        [2, 1],
      ]);
    });
  });

  describe('TaskStepMapper', () => {
    it('enforces CAS hash match in completeTtsIfHashMatches', async () => {
      const { db, executeQuery } = createMockDb([{ id: 'stp000000001', tts_status: 'READY' }]);
      const mapper = new TaskStepMapper(db);

      const result = await mapper.completeTtsIfHashMatches(
        'stp000000001',
        '0123456789abcdef',
        'tts/stp000000001.mp3',
      );

      expect(result?.tts_status).toBe('READY');
      const [sql, params] = executeQuery.mock.calls[0];
      expect(sql).toContain('UPDATE vipaa.task_steps');
      expect(sql).toContain("tts_status = 'READY'");
      expect(sql).toContain('WHERE id = $1 AND tts_text_hash = $2');
      expect(params).toEqual(['stp000000001', '0123456789abcdef', 'tts/stp000000001.mp3']);
    });

    it('uses FOR UPDATE SKIP LOCKED in claimDeferredTtsSteps', async () => {
      const { db, executeQuery } = createMockDb([{ id: 'stp000000002', tts_status: 'PENDING' }]);
      const { client, query } = createMockClient([{ id: 'stp000000002', tts_status: 'PENDING' }]);
      const mapper = new TaskStepMapper(db);

      const claimed = await mapper.claimDeferredTtsSteps(20, client);

      expect(claimed).toHaveLength(1);
      expect(executeQuery).not.toHaveBeenCalled();
      const [sql, params] = query.mock.calls[0];
      expect(sql).toContain('UPDATE vipaa.task_steps');
      expect(sql).toContain("tts_status = 'DEFERRED_TOMORROW'");
      expect(sql).toContain("SET tts_status = 'PENDING'");
      expect(sql).toContain('FOR UPDATE SKIP LOCKED');
      expect(params).toEqual([20]);
    });
  });

  describe('SubscriptionCodeMapper', () => {
    it('atomically guards redeemAtomically with status, used_count, and expiry checks', async () => {
      const { db, executeQuery } = createMockDb();
      const { client, query } = createMockClient([
        { id: 'cod000000001', used_count: 1, status: 'EXHAUSTED' },
      ]);
      const mapper = new SubscriptionCodeMapper(db);

      const redeemed = await mapper.redeemAtomically('cod000000001', client);

      expect(redeemed?.status).toBe('EXHAUSTED');
      expect(executeQuery).not.toHaveBeenCalled();
      const [sql, params] = query.mock.calls[0];
      expect(sql).toContain('UPDATE vipaa.subscription_codes');
      expect(sql).toContain('used_count = used_count + 1');
      expect(sql).toContain(
        "CASE WHEN used_count + 1 >= max_uses THEN 'EXHAUSTED' ELSE 'ACTIVE' END",
      );
      expect(sql).toContain("status = 'ACTIVE'");
      expect(sql).toContain('used_count < max_uses');
      expect(sql).toContain('(expires_at IS NULL OR expires_at > NOW())');
      expect(params).toEqual(['cod000000001']);
    });
  });

  describe('SubscriptionMapper', () => {
    it('uses ON CONFLICT upsert and returns is_new_insert via xmax = 0', async () => {
      const { db, executeQuery } = createMockDb();
      const { client, query } = createMockClient([
        {
          id: 'sub000000001',
          account_id: 'acc000000001',
          task_group_id: 'grp000000001',
          status: 'SUBSCRIBED',
          is_new_insert: true,
        },
      ]);
      const mapper = new SubscriptionMapper(db);

      const result = await mapper.upsertSubscribe(
        {
          id: 'sub000000001',
          accountId: 'acc000000001',
          taskGroupId: 'grp000000001',
          sourceCodeId: 'cod000000001',
        },
        client,
      );

      expect(result.is_new_insert).toBe(true);
      expect(executeQuery).not.toHaveBeenCalled();
      const [sql, params] = query.mock.calls[0];
      expect(sql).toContain('INSERT INTO vipaa.subscriptions');
      expect(sql).toContain('ON CONFLICT (account_id, task_group_id) DO UPDATE');
      expect(sql).toContain('RETURNING *, (xmax = 0) AS is_new_insert');
      expect(params).toEqual(['sub000000001', 'acc000000001', 'grp000000001', 'cod000000001']);
    });
  });
});
