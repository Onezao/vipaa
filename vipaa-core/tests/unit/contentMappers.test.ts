/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { DatabaseService } from '@topeetop/shared-core';
import type { DbClient } from '../../src/db/BaseMapper.js';
import { ComplianceAuditLogMapper } from '../../src/db/ComplianceAuditLogMapper.js';
import { SubscriptionCodeMapper } from '../../src/db/SubscriptionCodeMapper.js';
import { SubscriptionMapper } from '../../src/db/SubscriptionMapper.js';
import { TaskGroupMapper } from '../../src/db/TaskGroupMapper.js';
import { TaskMapper } from '../../src/db/TaskMapper.js';
import { TaskStepMapper } from '../../src/db/TaskStepMapper.js';
import { UserProfileMapper } from '../../src/db/UserProfileMapper.js';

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

      await mapper.listByAccountStatus('ACTIVE');
      expect(executeQuery.mock.calls[1][1]).toEqual(['ACTIVE', 100]);
    });

    it('finds profile by account id and returns null when missing', async () => {
      const { db, executeQuery } = createMockDb([{ account_id: 'acc000000001' }]);
      const mapper = new UserProfileMapper(db);

      const found = await mapper.findByAccountId('acc000000001');
      expect(found?.account_id).toBe('acc000000001');
      expect(executeQuery.mock.calls[0][0]).toContain('FROM vipaa.user_profiles');
      expect(executeQuery.mock.calls[0][1]).toEqual(['acc000000001']);

      const emptyDb = createMockDb([]);
      const emptyMapper = new UserProfileMapper(emptyDb.db);
      expect(await emptyMapper.findByAccountId('missing')).toBeNull();
    });

    it('creates profile with defaults, explicit values, and throws when returning null', async () => {
      const { db, executeQuery } = createMockDb([{ account_id: 'acc000000001' }]);
      const mapper = new UserProfileMapper(db);

      const created = await mapper.create({ accountId: 'acc000000001' });
      expect(created.account_id).toBe('acc000000001');
      expect(executeQuery.mock.calls[0][0]).toContain('INSERT INTO vipaa.user_profiles');
      expect(executeQuery.mock.calls[0][1]).toEqual([
        'acc000000001',
        'ACTIVE',
        null,
        null,
        null,
        null,
        'zh-CN',
        2,
        5,
        false,
        false,
        false,
      ]);

      await mapper.create({
        accountId: 'acc000000002',
        accountStatus: 'DELETING',
        nickname: 'Alice',
        avatarKey: 'avatars/a.png',
        bio: 'Hi',
        gender: 'F',
        locale: 'en-US',
        dailyNewLimit: 5,
        dailyReviewLimit: 10,
        fuzzyPinyinEnabled: true,
        isCreatorWhitelisted: true,
        isPermanentRootAdmin: true,
      });
      expect(executeQuery.mock.calls[1][1]).toEqual([
        'acc000000002',
        'DELETING',
        'Alice',
        'avatars/a.png',
        'Hi',
        'F',
        'en-US',
        5,
        10,
        true,
        true,
        true,
      ]);

      const nullDb = createMockDb([]);
      const nullMapper = new UserProfileMapper(nullDb.db);
      await expect(nullMapper.create({ accountId: 'acc000000003' })).rejects.toThrow(
        'USER_PROFILE_CREATE_FAILED',
      );
    });

    it('updates profile fields selectively and falls back to findByAccountId when empty', async () => {
      const { db, executeQuery } = createMockDb([{ account_id: 'acc000000001' }]);
      const mapper = new UserProfileMapper(db);

      await mapper.updateProfile('acc000000001', {});
      expect(executeQuery.mock.calls[0][0]).toContain('SELECT *');
      expect(executeQuery.mock.calls[0][1]).toEqual(['acc000000001']);

      await mapper.updateProfile('acc000000001', {
        nickname: 'Bob',
        avatarKey: 'avatars/b.png',
        bio: 'Bio',
        gender: 'M',
        locale: 'en-US',
      });
      const [sql, params] = executeQuery.mock.calls[1];
      expect(sql).toContain('UPDATE vipaa.user_profiles');
      expect(sql).toContain('nickname = $2');
      expect(sql).toContain('avatar_key = $3');
      expect(sql).toContain('bio = $4');
      expect(sql).toContain('gender = $5');
      expect(sql).toContain('locale = $6');
      expect(params).toEqual(['acc000000001', 'Bob', 'avatars/b.png', 'Bio', 'M', 'en-US']);
    });

    it('updates study settings selectively and falls back to findByAccountId when empty', async () => {
      const { db, executeQuery } = createMockDb([{ account_id: 'acc000000001' }]);
      const mapper = new UserProfileMapper(db);

      await mapper.updateStudySettings('acc000000001', {});
      expect(executeQuery.mock.calls[0][0]).toContain('SELECT *');
      expect(executeQuery.mock.calls[0][1]).toEqual(['acc000000001']);

      await mapper.updateStudySettings('acc000000001', {
        dailyNewLimit: 4,
        dailyReviewLimit: 12,
        fuzzyPinyinEnabled: true,
      });
      const [sql, params] = executeQuery.mock.calls[1];
      expect(sql).toContain('UPDATE vipaa.user_profiles');
      expect(sql).toContain('daily_new_limit = $2');
      expect(sql).toContain('daily_review_limit = $3');
      expect(sql).toContain('fuzzy_pinyin_enabled = $4');
      expect(params).toEqual(['acc000000001', 4, 12, true]);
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

    it('updates title/subject/min_review_rounds selectively via updateMeta', async () => {
      const { db, executeQuery } = createMockDb([{ id: 'grp000000001', subject: 'MATH' }]);
      const { client, query } = createMockClient([{ id: 'grp000000001', subject: 'MATH' }]);
      const mapper = new TaskGroupMapper(db);

      await mapper.updateMeta('grp000000001', { subject: 'MATH' }, client);
      expect(executeQuery).not.toHaveBeenCalled();
      const [sql, params] = query.mock.calls[0];
      expect(sql).toContain('UPDATE vipaa.task_groups');
      expect(sql).toContain('subject = COALESCE($3, subject)');
      expect(params).toEqual(['grp000000001', null, 'MATH', null]);

      await mapper.updateMeta('grp000000001', { title: 'Renamed', minReviewRounds: 3 });
      expect(executeQuery.mock.calls[0][1]).toEqual(['grp000000001', 'Renamed', null, 3]);
    });

    it('lists all official starter groups regardless of status for management', async () => {
      const { db, executeQuery } = createMockDb([
        { id: 'grp000000001', is_official_starter: true, status: 'DRAFT' },
      ]);
      const { client, query } = createMockClient([
        { id: 'grp000000001', is_official_starter: true, status: 'DRAFT' },
      ]);
      const mapper = new TaskGroupMapper(db);

      const rows = await mapper.listOfficialStarterGroupsForManagement(client);

      expect(rows).toHaveLength(1);
      expect(executeQuery).not.toHaveBeenCalled();
      const [sql, params] = query.mock.calls[0];
      expect(sql).toContain('FROM vipaa.task_groups');
      expect(sql).toContain('WHERE is_official_starter = TRUE');
      expect(sql).not.toContain('status =');
      expect(sql).toContain('ORDER BY created_at ASC, id ASC');
      expect(params).toEqual([]);
    });

    it('covers find, list, count, create, updateStatus, incrementSubscriberCount, and delete=false', async () => {
      const { db, executeQuery } = createMockDb([{ id: 'grp000000001', total: 3 }]);
      const mapper = new TaskGroupMapper(db);

      expect((await mapper.findById('grp000000001'))?.id).toBe('grp000000001');
      expect(executeQuery.mock.calls[0][0]).toContain('FROM vipaa.task_groups');

      expect((await mapper.findByIdAndCreator('grp000000001', 'crt1'))?.id).toBe('grp000000001');
      expect(executeQuery.mock.calls[1][1]).toEqual(['grp000000001', 'crt1']);

      await mapper.listByCreator('crt1', 'PUBLISHED');
      expect(executeQuery.mock.calls[2][0]).toContain('AND status = $2');
      expect(executeQuery.mock.calls[2][1]).toEqual(['crt1', 'PUBLISHED']);

      await mapper.listByCreator('crt1');
      expect(executeQuery.mock.calls[3][0]).not.toContain('AND status = $2');
      expect(executeQuery.mock.calls[3][1]).toEqual(['crt1']);

      expect(await mapper.countNonDeletedByCreator('crt1')).toBe(3);
      expect(executeQuery.mock.calls[4][0]).toContain('FROM vipaa.task_groups');

      await mapper.listOfficialStarterGroups();
      expect(executeQuery.mock.calls[5][0]).toContain('is_official_starter = TRUE');

      await mapper.create({
        creatorAccountId: 'crt1',
        title: 'Starter',
        category: 'SPACED_REPETITION',
      });
      const createParams = executeQuery.mock.calls[6][1] as unknown[];
      expect(executeQuery.mock.calls[6][0]).toContain('INSERT INTO vipaa.task_groups');
      expect((createParams[0] as string).length).toBe(12);
      expect(createParams.slice(1)).toEqual([
        'crt1',
        'Starter',
        'SPACED_REPETITION',
        null,
        'OTHER',
        null,
        'PRIVATE',
        5,
        'SINGLE_STEP',
        'DRAFT',
        null,
        false,
      ]);

      await mapper.create({
        id: 'grp000000002',
        creatorAccountId: 'crt1',
        title: 'Custom',
        category: 'ONE_TIME',
        subCategory: 'Music',
        subject: 'MATH',
        groupType: 'PRACTICE',
        visibility: 'PUBLIC',
        minReviewRounds: 3,
        stepTemplateKey: 'READ_RECITE',
        status: 'PUBLISHED',
        takedownReason: 'ADMIN_VIOLATION',
        isOfficialStarter: true,
      });
      expect(executeQuery.mock.calls[7][1]).toEqual([
        'grp000000002',
        'crt1',
        'Custom',
        'ONE_TIME',
        'Music',
        'MATH',
        'PRACTICE',
        'PUBLIC',
        3,
        'READ_RECITE',
        'PUBLISHED',
        'ADMIN_VIOLATION',
        true,
      ]);

      await mapper.updateStatus('grp000000001', 'TAKEDOWN', 'CREATOR');
      expect(executeQuery.mock.calls[8][0]).toContain('UPDATE vipaa.task_groups');
      expect(executeQuery.mock.calls[8][1]).toEqual(['grp000000001', 'TAKEDOWN', 'CREATOR']);

      await mapper.updateStatus('grp000000001', 'PUBLISHED');
      expect(executeQuery.mock.calls[9][1]).toEqual(['grp000000001', 'PUBLISHED', null]);

      await mapper.incrementSubscriberCount('grp000000001');
      expect(executeQuery.mock.calls[10][0]).toContain('subscriber_count = GREATEST(0, subscriber_count + $2)');
      expect(executeQuery.mock.calls[10][1]).toEqual(['grp000000001', 1]);

      const { db: emptyDb } = createMockDb([]);
      const emptyMapper = new TaskGroupMapper(emptyDb);
      expect(await emptyMapper.countNonDeletedByCreator('crt1')).toBe(0);
      await expect(
        emptyMapper.create({ creatorAccountId: 'crt1', title: 'X', category: 'SPACED_REPETITION' }),
      ).rejects.toThrow('TASK_GROUP_CREATE_FAILED');
      const { client: zeroClient } = createMockClient([], 0);
      expect(await emptyMapper.deleteByIdAndCreator('grp1', 'crt1', zeroClient)).toBe(false);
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

    it('covers find, list, dedupe hashes, create, update, reorder empty, softRemove, and deleteById', async () => {
      const { db, executeQuery } = createMockDb([
        { id: 'tsk000000001', content_dedupe_hash: 'hash-1' },
      ]);
      const mapper = new TaskMapper(db);

      expect((await mapper.findById('tsk000000001'))?.id).toBe('tsk000000001');
      expect(executeQuery.mock.calls[0][0]).toContain('FROM vipaa.tasks');

      expect((await mapper.findByIdAndGroup('tsk000000001', 'grp1'))?.id).toBe('tsk000000001');
      expect(executeQuery.mock.calls[1][1]).toEqual(['tsk000000001', 'grp1']);

      await mapper.listActiveByGroup('grp1');
      expect(executeQuery.mock.calls[2][0]).toContain("status = 'ACTIVE'");

      const hashes = await mapper.findActiveDedupeHashesByGroup('grp1');
      expect(hashes).toEqual(['hash-1']);
      expect(executeQuery.mock.calls[3][0]).toContain('content_dedupe_hash IS NOT NULL');

      await mapper.create({ taskGroupId: 'grp1', title: 'Single' });
      const createParams = executeQuery.mock.calls[4][1] as unknown[];
      expect(executeQuery.mock.calls[4][0]).toContain('INSERT INTO vipaa.tasks');
      expect((createParams[0] as string).length).toBe(12);
      expect(createParams.slice(1)).toEqual(['grp1', 0, 'Single', null, 'ACTIVE', null]);

      await mapper.updateContentAndHash('tsk1', 'grp1', {
        title: 'Updated',
        estimatedDurationSec: 90,
        contentDedupeHash: 'hash-2',
      });
      expect(executeQuery.mock.calls[5][0]).toContain('UPDATE vipaa.tasks');
      expect(executeQuery.mock.calls[5][1]).toEqual(['tsk1', 'grp1', 'Updated', 90, 'hash-2']);

      expect(await mapper.reorderBatch('grp1', [])).toBe(0);

      await mapper.softRemove('tsk1', 'grp1');
      expect(executeQuery.mock.calls[6][0]).toContain("SET status = 'REMOVED'");
      expect(executeQuery.mock.calls[6][1]).toEqual(['tsk1', 'grp1']);

      const { client: c1, query: q1 } = createMockClient([], 1);
      expect(await mapper.deleteById('tsk1', 'grp1', c1)).toBe(true);
      expect(q1.mock.calls[0][0]).toContain('WHERE id = $1 AND task_group_id = $2');
      expect(q1.mock.calls[0][1]).toEqual(['tsk1', 'grp1']);

      const { client: c2, query: q2 } = createMockClient([], 0);
      expect(await mapper.deleteById('tsk1', undefined, c2)).toBe(false);
      expect(q2.mock.calls[0][0]).toContain('DELETE FROM vipaa.tasks');
      expect(q2.mock.calls[0][1]).toEqual(['tsk1']);

      const { db: emptyDb } = createMockDb([]);
      const emptyMapper = new TaskMapper(emptyDb);
      await expect(emptyMapper.create({ taskGroupId: 'grp1', title: 'X' })).rejects.toThrow(
        'TASK_CREATE_FAILED',
      );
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

    it('covers findById, listByTaskIds, create, createBatch, updatePayloadAndTtsHash, and updateTtsStatus', async () => {
      const { db, executeQuery } = createMockDb([{ id: 'stp000000001' }]);
      const mapper = new TaskStepMapper(db);

      expect((await mapper.findById('stp000000001'))?.id).toBe('stp000000001');
      expect(executeQuery.mock.calls[0][0]).toContain('FROM vipaa.task_steps');

      expect(await mapper.listByTaskIds([])).toEqual([]);
      expect(executeQuery).toHaveBeenCalledTimes(1);

      await mapper.listByTaskIds(['tsk1', 'tsk2']);
      expect(executeQuery.mock.calls[1][0]).toContain('task_id = ANY($1::varchar[])');
      expect(executeQuery.mock.calls[1][1]).toEqual([['tsk1', 'tsk2']]);

      await mapper.create({
        taskId: 'tsk1',
        capabilityKey: 'voice_recite',
        payload: { text: 'hello' },
      });
      const createParams = executeQuery.mock.calls[2][1] as unknown[];
      expect(executeQuery.mock.calls[2][0]).toContain('INSERT INTO vipaa.task_steps');
      expect((createParams[0] as string).length).toBe(12);
      expect(createParams.slice(1)).toEqual([
        'tsk1',
        1,
        'LEARN',
        'voice_recite',
        JSON.stringify({ text: 'hello' }),
        null,
        null,
        null,
        null,
        false,
        'NONE',
        null,
        0,
      ]);

      expect(await mapper.createBatch([])).toEqual([]);

      await mapper.createBatch([
        {
          id: 'stp1',
          taskId: 'tsk1',
          stepOrder: 1,
          stepRole: 'LEARN',
          capabilityKey: 'voice_recite',
          payload: { a: 1 },
        },
        {
          id: 'stp2',
          taskId: 'tsk1',
          stepOrder: 2,
          stepRole: 'EXAM',
          capabilityKey: 'vision_dictation',
          payload: { b: 2 },
          ttsAudioKey: 'tts/2.mp3',
          ttsTextHash: 'hash2',
          ttsStatus: 'READY',
          ttsRetryHour: '10',
          ttsRetryCount: 1,
        },
      ]);
      expect(executeQuery.mock.calls[3][0]).toContain('INSERT INTO vipaa.task_steps');
      expect((executeQuery.mock.calls[3][1] as unknown[])).toHaveLength(28);

      await mapper.updatePayloadAndTtsHash('stp1', {
        payload: { text: 'updated' },
        ttsTextHash: 'newhash',
        ttsStatus: 'PENDING',
        ttsAudioKey: null,
        ttsRetryHour: '12',
        ttsRetryCount: 2,
      });
      expect(executeQuery.mock.calls[4][0]).toContain('UPDATE vipaa.task_steps');
      expect(executeQuery.mock.calls[4][1]).toEqual([
        'stp1',
        JSON.stringify({ text: 'updated' }),
        'newhash',
        'PENDING',
        null,
        '12',
        2,
      ]);

      await mapper.updateTtsStatus('stp1', { ttsStatus: 'FAILED' });
      expect(executeQuery.mock.calls[5][0]).toContain('tts_status = $2');
      expect(executeQuery.mock.calls[5][1]).toEqual(['stp1', 'FAILED']);

      await mapper.updateTtsStatus('stp1', {
        ttsStatus: 'PENDING',
        ttsAudioKey: 'tts/1.mp3',
        ttsRetryHour: '14',
        ttsRetryCount: 3,
      });
      expect(executeQuery.mock.calls[6][0]).toContain('tts_audio_key = $3');
      expect(executeQuery.mock.calls[6][0]).toContain('tts_retry_hour = $4');
      expect(executeQuery.mock.calls[6][0]).toContain('tts_retry_count = $5');
      expect(executeQuery.mock.calls[6][1]).toEqual(['stp1', 'PENDING', 'tts/1.mp3', '14', 3]);

      await mapper.claimDeferredTtsSteps();
      expect(executeQuery.mock.calls[7][1]).toEqual([50]);

      const { db: emptyDb } = createMockDb([]);
      const emptyMapper = new TaskStepMapper(emptyDb);
      await expect(
        emptyMapper.create({ taskId: 'tsk1', capabilityKey: 'voice_recite', payload: {} }),
      ).rejects.toThrow('TASK_STEP_CREATE_FAILED');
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

    it('lists all codes for a group regardless of creator for admin management', async () => {
      const { db, executeQuery } = createMockDb();
      const { client, query } = createMockClient([
        { id: 'cod000000001', task_group_id: 'grp1', creator_account_id: 'SYSSTARTER01' },
      ]);
      const mapper = new SubscriptionCodeMapper(db);

      const rows = await mapper.listByGroup('grp1', client);

      expect(rows).toHaveLength(1);
      expect(executeQuery).not.toHaveBeenCalled();
      const [sql, params] = query.mock.calls[0];
      expect(sql).toContain('FROM vipaa.subscription_codes');
      expect(sql).toContain('WHERE task_group_id = $1');
      expect(sql).not.toContain('creator_account_id');
      expect(sql).toContain('ORDER BY created_at DESC, id DESC');
      expect(params).toEqual(['grp1']);
    });

    it('covers find, list, expire, count, create, and revoke methods', async () => {
      const { db, executeQuery } = createMockDb([{ id: 'cod000000001', total: 4 }]);
      const mapper = new SubscriptionCodeMapper(db);

      expect((await mapper.findByCode('ABC123'))?.id).toBe('cod000000001');
      expect(executeQuery.mock.calls[0][0]).toContain('FROM vipaa.subscription_codes');
      expect(executeQuery.mock.calls[0][1]).toEqual(['ABC123']);

      expect((await mapper.findByIdAndCreator('cod1', 'crt1'))?.id).toBe('cod000000001');
      expect(executeQuery.mock.calls[1][1]).toEqual(['cod1', 'crt1']);

      await mapper.listByGroupAndCreator('grp1', 'crt1');
      expect(executeQuery.mock.calls[2][1]).toEqual(['grp1', 'crt1']);

      await mapper.expireOverdueByGroup('grp1');
      expect(executeQuery.mock.calls[3][0]).toContain("SET status = 'EXPIRED'");
      expect(executeQuery.mock.calls[3][1]).toEqual(['grp1']);

      expect(await mapper.countActiveByGroup('grp1')).toBe(4);
      expect(executeQuery.mock.calls[4][0]).toContain("AND status = 'ACTIVE'");

      const expiresAt = new Date('2027-01-01T00:00:00.000Z');
      await mapper.create({
        taskGroupId: 'grp1',
        creatorAccountId: 'crt1',
        code: 'XYZ999',
        codeType: 'LIMITED_SHARED',
        maxUses: 10,
        expiresAt,
      });
      const createParams = executeQuery.mock.calls[5][1] as unknown[];
      expect(executeQuery.mock.calls[5][0]).toContain('INSERT INTO vipaa.subscription_codes');
      expect((createParams[0] as string).length).toBe(12);
      expect(createParams.slice(1)).toEqual([
        'grp1',
        'crt1',
        'XYZ999',
        'LIMITED_SHARED',
        10,
        0,
        'ACTIVE',
        expiresAt,
      ]);

      await mapper.revokeByGroupAndId('grp1', 'cod1');
      expect(executeQuery.mock.calls[6][0]).toContain("SET status = 'REVOKED'");
      expect(executeQuery.mock.calls[6][1]).toEqual(['grp1', 'cod1']);

      await mapper.revokeAllActiveByGroup('grp1');
      expect(executeQuery.mock.calls[7][0]).toContain("WHERE task_group_id = $1 AND status = 'ACTIVE'");
      expect(executeQuery.mock.calls[7][1]).toEqual(['grp1']);

      const { db: emptyDb } = createMockDb([]);
      const emptyMapper = new SubscriptionCodeMapper(emptyDb);
      expect(await emptyMapper.countActiveByGroup('grp1')).toBe(0);
      await expect(
        emptyMapper.create({
          taskGroupId: 'grp1',
          creatorAccountId: 'crt1',
          code: 'ERR',
          codeType: 'SINGLE_USE',
          maxUses: 1,
        }),
      ).rejects.toThrow('SUBSCRIPTION_CODE_CREATE_FAILED');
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

    it('covers find, exists, list, count, upsert defaults/error, pin, viewed, and unsubscribe', async () => {
      const { db, executeQuery } = createMockDb([
        { id: 'sub1', exists: true, total: 2 },
      ]);
      const mapper = new SubscriptionMapper(db);

      expect((await mapper.findByAccountAndGroup('acc1', 'grp1'))?.id).toBe('sub1');
      expect(executeQuery.mock.calls[0][0]).toContain('FROM vipaa.subscriptions');
      expect(executeQuery.mock.calls[0][1]).toEqual(['acc1', 'grp1']);

      expect(await mapper.existsAnyForGroup('grp1')).toBe(true);
      expect(executeQuery.mock.calls[1][1]).toEqual(['grp1']);

      await mapper.listByAccount('acc1', 'SUBSCRIBED');
      expect(executeQuery.mock.calls[2][0]).toContain('AND status = $2');
      expect(executeQuery.mock.calls[2][1]).toEqual(['acc1', 'SUBSCRIBED']);

      await mapper.listByAccount('acc1');
      expect(executeQuery.mock.calls[3][0]).not.toContain('AND status = $2');
      expect(executeQuery.mock.calls[3][1]).toEqual(['acc1']);

      expect(await mapper.countPinnedByAccount('acc1')).toBe(2);
      expect(executeQuery.mock.calls[4][0]).toContain('is_pinned = TRUE');

      await mapper.upsertSubscribe({ accountId: 'acc1', taskGroupId: 'grp1' });
      const upsertParams = executeQuery.mock.calls[5][1] as unknown[];
      expect((upsertParams[0] as string).length).toBe(12);
      expect(upsertParams.slice(1)).toEqual(['acc1', 'grp1', null]);

      await mapper.updatePinned('acc1', 'grp1', true);
      expect(executeQuery.mock.calls[6][0]).toContain('is_pinned = $3');
      expect(executeQuery.mock.calls[6][1]).toEqual(['acc1', 'grp1', true]);

      const viewedAt = new Date('2026-12-27T10:00:00.000Z');
      await mapper.updateLastViewedNewAt('acc1', 'grp1', viewedAt);
      expect(executeQuery.mock.calls[7][0]).toContain('last_viewed_new_at = $3');
      expect(executeQuery.mock.calls[7][1]).toEqual(['acc1', 'grp1', viewedAt]);

      await mapper.updateLastViewedNewAt('acc1', 'grp1');
      expect(executeQuery.mock.calls[8][1]?.[2]).toBeInstanceOf(Date);

      await mapper.unsubscribe('acc1', 'grp1');
      expect(executeQuery.mock.calls[9][0]).toContain("SET status = 'UNSUBSCRIBED'");
      expect(executeQuery.mock.calls[9][1]).toEqual(['acc1', 'grp1']);

      const { db: emptyDb } = createMockDb([]);
      const emptyMapper = new SubscriptionMapper(emptyDb);
      expect(await emptyMapper.existsAnyForGroup('grp1')).toBe(false);
      expect(await emptyMapper.countPinnedByAccount('acc1')).toBe(0);
      await expect(
        emptyMapper.upsertSubscribe({ accountId: 'acc1', taskGroupId: 'grp1' }),
      ).rejects.toThrow('SUBSCRIPTION_UPSERT_FAILED');
    });
  });
});
