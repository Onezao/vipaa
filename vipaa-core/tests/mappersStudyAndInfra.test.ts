/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { DatabaseService } from '@topeetop/shared-core';
import type { DbClient } from '../src/db/BaseMapper.js';
import { TaskProgressMapper } from '../src/db/TaskProgressMapper.js';
import { AttemptRecordMapper } from '../src/db/AttemptRecordMapper.js';
import { AttemptMediaMapper } from '../src/db/AttemptMediaMapper.js';
import { DailyAiQuotaMapper } from '../src/db/DailyAiQuotaMapper.js';
import { DailyStudyStatMapper } from '../src/db/DailyStudyStatMapper.js';
import { SystemConfigMapper } from '../src/db/SystemConfigMapper.js';
import { DailyGlobalAiCostMapper } from '../src/db/DailyGlobalAiCostMapper.js';
import { GradingIdempotencyRecordMapper } from '../src/db/GradingIdempotencyRecordMapper.js';

function createMockDb(rows: Record<string, unknown>[] = []) {
  const executeQuery = jest.fn().mockResolvedValue(rows);
  return {
    db: { executeQuery } as unknown as DatabaseService,
    executeQuery,
  };
}

function createMockClient(
  rows: Record<string, unknown>[] = [],
  rowCount: number | null = rows.length,
) {
  const query = jest.fn().mockResolvedValue({ rows, rowCount });
  return {
    client: { query } as unknown as DbClient,
    query,
  };
}

describe('Study & Infrastructure Mappers', () => {
  describe('constructor guard', () => {
    const mapperClasses = [
      TaskProgressMapper,
      AttemptRecordMapper,
      AttemptMediaMapper,
      DailyAiQuotaMapper,
      DailyStudyStatMapper,
      SystemConfigMapper,
      DailyGlobalAiCostMapper,
      GradingIdempotencyRecordMapper,
    ];

    it.each(mapperClasses)('%p throws when DatabaseService is missing', (MapperClass) => {
      expect(() => new MapperClass()).toThrow('DATABASE_SERVICE_REQUIRED');
    });
  });

  describe('TaskProgressMapper', () => {
    it('passes optional DbClient through on findByAccountAndTaskForUpdate', async () => {
      const { db, executeQuery } = createMockDb();
      const { client, query } = createMockClient([{ id: 'tp1' }]);
      const mapper = new TaskProgressMapper(db);

      const row = await mapper.findByAccountAndTaskForUpdate('acc1', 'task1', client);
      expect(row).toEqual({ id: 'tp1' });
      expect(executeQuery).not.toHaveBeenCalled();
      expect(query).toHaveBeenCalledTimes(1);
      const [sql, params] = query.mock.calls[0] as [string, unknown[]];
      expect(sql).toContain('FROM vipaa.task_progress');
      expect(sql).toContain('FOR UPDATE');
      expect(params).toEqual(['acc1', 'task1']);
    });

    it('listDueReviews orders by next_due_date DESC and never filters task_groups.status = PUBLISHED', async () => {
      const { db, executeQuery } = createMockDb([{ id: 'tp_due' }]);
      const mapper = new TaskProgressMapper(db);

      const rows = await mapper.listDueReviews('acc1', '2026-12-27', 10);
      expect(rows).toHaveLength(1);
      const [sql, params] = executeQuery.mock.calls[0] as [string, unknown[]];
      expect(sql).toContain('FROM vipaa.task_progress tp');
      expect(sql).toContain('INNER JOIN vipaa.tasks t');
      expect(sql).toContain("t.status = 'ACTIVE'");
      expect(sql).toContain('INNER JOIN vipaa.subscriptions s');
      expect(sql).toContain("s.status = 'SUBSCRIBED'");
      expect(sql).toContain('ORDER BY tp.next_due_date DESC');
      expect(sql).not.toContain('task_groups');
      expect(sql).not.toContain('PUBLISHED');
      expect(params).toEqual(['acc1', '2026-12-27', 10]);
    });

    it('upserts progress and counts mastered active tasks with vipaa. prefix', async () => {
      const { db, executeQuery } = createMockDb([{ id: 'tp1', total: 4 }]);
      const mapper = new TaskProgressMapper(db);

      await mapper.upsertProgress({
        id: 'tp1',
        accountId: 'acc1',
        taskGroupId: 'grp1',
        taskId: 't1',
        currentStepOrder: 2,
        status: 'LEARNING',
        completedReviewRounds: 1,
        nextDueDate: '2026-12-28',
        firstFailedDate: null,
      });
      const [upsertSql] = executeQuery.mock.calls[0] as [string];
      expect(upsertSql).toContain('INSERT INTO vipaa.task_progress');
      expect(upsertSql).toContain('ON CONFLICT (account_id, task_id) DO UPDATE');

      const count = await mapper.countMasteredActiveByGroup('acc1', 'grp1');
      expect(count).toBe(4);
      const [countSql] = executeQuery.mock.calls[1] as [string];
      expect(countSql).toContain("tp.status = 'MASTERED'");
      expect(countSql).toContain("t.status = 'ACTIVE'");
    });
  });

  describe('AttemptRecordMapper', () => {
    it('applyManualOverride NEVER modifies immutable AI columns', async () => {
      const { db, executeQuery } = createMockDb([{ id: 'att1', manual_override: true }]);
      const mapper = new AttemptRecordMapper(db);

      const updated = await mapper.applyManualOverride(
        'att1',
        'acc1',
        'AI_MISJUDGED',
        '2026-12-27T09:00:00.000Z',
      );
      expect(updated).toEqual({ id: 'att1', manual_override: true });

      const [sql, params] = executeQuery.mock.calls[0] as [string, unknown[]];
      expect(sql).toContain('UPDATE vipaa.attempt_records');
      const setClause = sql.split('WHERE')[0] ?? '';
      expect(setClause).toContain("status = 'MANUAL_PASSED'");
      expect(setClause).toContain('manual_override = TRUE');
      expect(setClause).toContain('manual_override_reason = $3');
      expect(setClause).toContain('manual_override_at = $4::timestamptz');
      expect(setClause).not.toContain('ai_score');
      expect(setClause).not.toContain('ai_passed');
      expect(setClause).not.toContain('has_mistakes');
      expect(setClause).not.toContain('ai_raw_result');
      expect(params).toEqual(['att1', 'acc1', 'AI_MISJUDGED', '2026-12-27T09:00:00.000Z']);
    });

    it('listDedupedMistakes90d uses DISTINCT ON (task_id) and exact outer filter', async () => {
      const { db, executeQuery } = createMockDb([]);
      const mapper = new AttemptRecordMapper(db);

      await mapper.listDedupedMistakes90d('acc1', '2026-09-28T00:00:00.000Z', 30);
      const [sql, params] = executeQuery.mock.calls[0] as [string, unknown[]];
      expect(sql).toContain('DISTINCT ON (task_id)');
      expect(sql).toContain('FROM vipaa.attempt_records');
      expect(sql).toMatch(
        /WHERE\s+status\s*=\s*'FAILED'\s+OR\s*\(\s*status\s*=\s*'PASSED'\s+AND\s+has_mistakes\s*=\s*TRUE\s*\)/,
      );
      expect(params).toEqual(['acc1', '2026-09-28T00:00:00.000Z', 30]);
    });

    it('getAvgAccuracyInUtcRange excludes SELF_CHECKED and NULL ai_score', async () => {
      const { db, executeQuery } = createMockDb([{ avg_accuracy: 88.5 }]);
      const mapper = new AttemptRecordMapper(db);

      const avg = await mapper.getAvgAccuracyInUtcRange(
        'acc1',
        '2026-12-26T16:00:00.000Z',
        '2026-12-27T16:00:00.000Z',
      );
      expect(avg).toBe(88.5);
      const [sql] = executeQuery.mock.calls[0] as [string];
      expect(sql).toContain("status <> 'SELF_CHECKED'");
      expect(sql).toContain('ai_score IS NOT NULL');
    });

    it('supports keyset cursor pagination capped at 20 and failure exemption check', async () => {
      const { db, executeQuery } = createMockDb([{ exists: true }]);
      const mapper = new AttemptRecordMapper(db);

      await mapper.listByAccountKeyset(
        'acc1',
        { createdAt: '2026-12-27T08:00:00.000Z', id: 'att9' },
        50,
      );
      const [listSql, listParams] = executeQuery.mock.calls[0] as [string, unknown[]];
      expect(listSql).toContain('(created_at, id) < ($2::timestamptz, $3)');
      expect(listParams).toEqual(['acc1', '2026-12-27T08:00:00.000Z', 'att9', 20]);

      const hasFailure = await mapper.hasEarlierUnoverriddenFailureToday(
        'acc1',
        'task1',
        '2026-12-26T16:00:00.000Z',
        '2026-12-27T16:00:00.000Z',
      );
      expect(hasFailure).toBe(true);
      const [failSql] = executeQuery.mock.calls[1] as [string];
      expect(failSql).toContain("status = 'FAILED'");
      expect(failSql).toContain('manual_override = FALSE');
    });
  });

  describe('AttemptMediaMapper', () => {
    it('creates pending placeholder and binds PENDING -> BOUND with attempt_id and expires_at', async () => {
      const { db } = createMockDb();
      const { client, query } = createMockClient([
        { id: 'm1', binding_status: 'PENDING', attempt_id: null },
      ]);
      const mapper = new AttemptMediaMapper(db);

      await mapper.createPendingPlaceholder(
        {
          id: 'm1',
          accountId: 'acc1',
          mediaType: 'IMAGE',
          mediaKey: 'attempts/acc1/m1.jpg',
          sortOrder: 1,
          sizeBytes: 12345,
          expiresAt: '2026-12-28T00:00:00.000Z',
        },
        client,
      );
      const [createSql] = query.mock.calls[0] as [string];
      expect(createSql).toContain('INSERT INTO vipaa.attempt_media');
      expect(createSql).toContain("'PENDING'");
      expect(createSql).toContain('NULL');

      await mapper.bindToAttempt(
        'acc1',
        ['attempts/acc1/m1.jpg'],
        'att1',
        '2027-03-27T00:00:00.000Z',
        client,
      );
      const [bindSql, bindParams] = query.mock.calls[1] as [string, unknown[]];
      expect(bindSql).toContain('UPDATE vipaa.attempt_media');
      expect(bindSql).toContain("binding_status = 'BOUND'");
      expect(bindSql).toContain("binding_status = 'PENDING'");
      expect(bindSql).toContain('attempt_id IS NULL');
      expect(bindParams).toEqual([
        'acc1',
        ['attempts/acc1/m1.jpg'],
        'att1',
        '2027-03-27T00:00:00.000Z',
      ]);
    });

    it('extends expiry on manual override and lists expired uncleaned media', async () => {
      const { db, executeQuery } = createMockDb([{ id: 'm1' }]);
      const mapper = new AttemptMediaMapper(db);

      const updatedCount = await mapper.extendExpiryByAttemptId(
        'acc1',
        'att1',
        '2027-06-25T00:00:00.000Z',
      );
      expect(updatedCount).toBe(1);
      const [extendSql] = executeQuery.mock.calls[0] as [string];
      expect(extendSql).toContain('GREATEST(expires_at, $3::timestamptz)');

      await mapper.listExpiredUncleaned(100);
      const [expiredSql] = executeQuery.mock.calls[1] as [string];
      expect(expiredSql).toContain('WHERE expires_at < NOW()');
      expect(expiredSql).toContain('cleaned_at IS NULL');
    });
  });

  describe('DailyAiQuotaMapper', () => {
    it('atomically increments quota counters via INSERT ON CONFLICT', async () => {
      const { db, executeQuery } = createMockDb([{ id: 'q1', voice_used_sec: 30 }]);
      const mapper = new DailyAiQuotaMapper(db);

      await mapper.incrementVoiceSec('q1', 'acc1', '2026-12-27', 30);
      await mapper.incrementPhotoCount('q1', 'acc1', '2026-12-27', 2);
      await mapper.incrementBlurryFreeRetryCount('q1', 'acc1', '2026-12-27', 1);
      await mapper.incrementTtsGeneratedCount('q1', 'acc1', '2026-12-27', 3);

      expect(executeQuery).toHaveBeenCalledTimes(4);
      for (const call of executeQuery.mock.calls) {
        const [sql] = call as [string];
        expect(sql).toContain('INSERT INTO vipaa.daily_ai_quotas');
        expect(sql).toContain('ON CONFLICT (account_id, quota_date) DO UPDATE');
      }
    });
  });

  describe('DailyStudyStatMapper', () => {
    it('recordAttemptCompletion uses monotonic all_planned_cleared OR latch', async () => {
      const { db, executeQuery } = createMockDb([
        { id: 's1', all_planned_cleared: true, heatmap_level: 3 },
      ]);
      const mapper = new DailyStudyStatMapper(db);

      await mapper.recordAttemptCompletion({
        id: 's1',
        accountId: 'acc1',
        studyDate: '2026-12-27',
        attemptDelta: 1,
        plannedCompletedDelta: 1,
        plannedReviewCompletedDelta: 1,
        plannedNewCompletedDelta: 0,
        allPlannedCleared: false,
        heatmapLevel: 2,
      });

      const [sql, params] = executeQuery.mock.calls[0] as [string, unknown[]];
      expect(sql).toContain('INSERT INTO vipaa.daily_study_stats');
      expect(sql).toContain(
        'all_planned_cleared = vipaa.daily_study_stats.all_planned_cleared OR $8',
      );
      expect(sql).toContain('heatmap_level = GREATEST(vipaa.daily_study_stats.heatmap_level, $9)');
      expect(params).toEqual(['s1', 'acc1', '2026-12-27', 1, 1, 1, 0, false, 2]);
    });

    it('upsertHeartbeat deduplicates batchId and caps recent_heartbeat_batches at 20', async () => {
      const { db, executeQuery } = createMockDb([{ id: 's1', effective_study_sec: 60 }]);
      const mapper = new DailyStudyStatMapper(db);

      await mapper.upsertHeartbeat({
        id: 's1',
        accountId: 'acc1',
        studyDate: '2026-12-27',
        deltaSec: 60,
        batchId: 'batch-1',
      });

      const [sql] = executeQuery.mock.calls[0] as [string];
      expect(sql).toContain('INSERT INTO vipaa.daily_study_stats');
      expect(sql).toContain('LIMIT 20');
      expect(sql).toContain('NOT (vipaa.daily_study_stats.recent_heartbeat_batches ? $5::text)');
    });
  });

  describe('SystemConfigMapper', () => {
    it('upserts config with vipaa. prefix and JSONB cast', async () => {
      const { db, executeQuery } = createMockDb([
        { config_key: 'registration_enabled', config_value: false },
      ]);
      const mapper = new SystemConfigMapper(db);

      await mapper.upsertConfig('registration_enabled', false, 'admin1');
      const [sql, params] = executeQuery.mock.calls[0] as [string, unknown[]];
      expect(sql).toContain('INSERT INTO vipaa.system_configs');
      expect(sql).toContain('$2::jsonb');
      expect(params).toEqual(['registration_enabled', 'false', 'admin1']);
    });
  });

  describe('DailyGlobalAiCostMapper', () => {
    it('atomically increments integer cost counters and guards warning/trip timestamps', async () => {
      const { db, executeQuery } = createMockDb([{ cost_date: '2026-12-27', estimated_cost_fen: 500 }]);
      const mapper = new DailyGlobalAiCostMapper(db);

      await mapper.incrementCost({
        costDate: '2026-12-27',
        asrUsedSecDelta: 45,
        vlmUsedImagesDelta: 2,
        ttsUsedCharsDelta: 120,
        estimatedCostFenDelta: 50,
      });
      const [incSql, incParams] = executeQuery.mock.calls[0] as [string, unknown[]];
      expect(incSql).toContain('INSERT INTO vipaa.daily_global_ai_costs');
      expect(incSql).toContain('ON CONFLICT (cost_date) DO UPDATE');
      expect(incSql).toContain('estimated_cost_fen = vipaa.daily_global_ai_costs.estimated_cost_fen + EXCLUDED.estimated_cost_fen');
      expect(incParams).toEqual(['2026-12-27', 45, 2, 120, 50]);

      await mapper.markWarningSent('2026-12-27', '2026-12-27T08:00:00.000Z');
      const [warnSql] = executeQuery.mock.calls[1] as [string];
      expect(warnSql).toContain('warning_sent_at IS NULL');

      await mapper.markAutoTripped('2026-12-27', '2026-12-27T09:00:00.000Z');
      const [tripSql] = executeQuery.mock.calls[2] as [string];
      expect(tripSql).toContain('auto_tripped_at IS NULL');
    });
  });

  describe('GradingIdempotencyRecordMapper', () => {
    it('covers full lock lifecycle with vipaa. prefix and client passthrough', async () => {
      const { db, executeQuery } = createMockDb();
      const { client, query } = createMockClient([{ id: 'gid1', state: 'IN_FLIGHT' }], 1);
      const mapper = new GradingIdempotencyRecordMapper(db);

      const released = await mapper.releaseExpiredInFlightLocks('acc1', client);
      expect(released).toBe(1);
      expect((query.mock.calls[0] as [string])[0]).toContain("state = 'FAILED_RETRYABLE'");
      expect((query.mock.calls[0] as [string])[0]).toContain('lock_expires_at < NOW()');

      const locked = await mapper.acquireInFlightLock(
        {
          id: 'gid1',
          accountId: 'acc1',
          idempotencyKey: 'idem-1',
          lockExpiresAt: '2026-12-27T09:05:00.000Z',
          expiresAt: '2026-12-28T09:00:00.000Z',
        },
        client,
      );
      expect(locked).toEqual({ id: 'gid1', state: 'IN_FLIGHT' });
      const [lockSql] = query.mock.calls[1] as [string];
      expect(lockSql).toContain('INSERT INTO vipaa.grading_idempotency_records');
      expect(lockSql).toContain("WHERE vipaa.grading_idempotency_records.state = 'FAILED_RETRYABLE'");

      await mapper.markSucceeded('acc1', 'idem-1', { attemptId: 'att1' }, client);
      expect((query.mock.calls[2] as [string])[0]).toContain("state = 'SUCCEEDED'");
      expect((query.mock.calls[2] as [string])[0]).toContain('http_status = 200');

      await mapper.markRejectedBlurry('acc1', 'idem-2', { reason: 'BLURRY' }, client);
      expect((query.mock.calls[3] as [string])[0]).toContain("state = 'REJECTED_BLURRY'");
      expect((query.mock.calls[3] as [string])[0]).toContain('http_status = 422');

      await mapper.markFailedRetryable('acc1', 'idem-3', 503, { error: 'TIMEOUT' }, client);
      expect((query.mock.calls[4] as [string])[0]).toContain("state = 'FAILED_RETRYABLE'");

      const deleted = await mapper.deleteExpired(100, client);
      expect(deleted).toBe(1);
      expect((query.mock.calls[5] as [string])[0]).toContain('DELETE FROM vipaa.grading_idempotency_records');
      expect((query.mock.calls[5] as [string])[0]).toContain('RETURNING 1');
      expect(executeQuery).not.toHaveBeenCalled();
    });

    it('returns null when partial unique index uq_grading_idempotency_in_flight raises 23505', async () => {
      const executeQuery = jest.fn().mockRejectedValue({
        code: '23505',
        constraint: 'uq_grading_idempotency_in_flight',
      });
      const mapper = new GradingIdempotencyRecordMapper({ executeQuery } as unknown as DatabaseService);

      const locked = await mapper.acquireInFlightLock({
        id: 'gid2',
        accountId: 'acc1',
        idempotencyKey: 'idem-other',
        lockExpiresAt: '2026-12-27T09:05:00.000Z',
        expiresAt: '2026-12-28T09:00:00.000Z',
      });
      expect(locked).toBeNull();
    });

    it('rethrows unrelated database errors from acquireInFlightLock', async () => {
      const dbErr = new Error('CONNECTION_LOST');
      const executeQuery = jest.fn().mockRejectedValue(dbErr);
      const mapper = new GradingIdempotencyRecordMapper({ executeQuery } as unknown as DatabaseService);

      await expect(
        mapper.acquireInFlightLock({
          id: 'gid3',
          accountId: 'acc1',
          idempotencyKey: 'idem-err',
          lockExpiresAt: '2026-12-27T09:05:00.000Z',
          expiresAt: '2026-12-28T09:00:00.000Z',
        }),
      ).rejects.toThrow('CONNECTION_LOST');
    });
  });
});
