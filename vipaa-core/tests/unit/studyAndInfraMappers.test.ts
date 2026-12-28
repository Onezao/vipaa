/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { DatabaseService } from '@topeetop/shared-core';
import type { DbClient } from '../../src/db/BaseMapper.js';
import { TaskProgressMapper } from '../../src/db/TaskProgressMapper.js';
import { AttemptRecordMapper } from '../../src/db/AttemptRecordMapper.js';
import { AttemptMediaMapper } from '../../src/db/AttemptMediaMapper.js';
import { DailyAiQuotaMapper } from '../../src/db/DailyAiQuotaMapper.js';
import { DailyStudyStatMapper } from '../../src/db/DailyStudyStatMapper.js';
import { SystemConfigMapper } from '../../src/db/SystemConfigMapper.js';
import { DailyGlobalAiCostMapper } from '../../src/db/DailyGlobalAiCostMapper.js';
import { GradingIdempotencyRecordMapper } from '../../src/db/GradingIdempotencyRecordMapper.js';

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

    it('covers findByAccountAndTask, listByAccount, deferredToTail, upsert error, and count fallback', async () => {
      const { db, executeQuery } = createMockDb([{ id: 'tp1' }]);
      const mapper = new TaskProgressMapper(db);

      expect(await mapper.findByAccountAndTask('acc1', 't1')).toEqual({ id: 'tp1' });
      expect((executeQuery.mock.calls[0] as [string])[0]).toContain('FROM vipaa.task_progress');
      expect((executeQuery.mock.calls[0] as [string, unknown[]])[1]).toEqual(['acc1', 't1']);

      expect(await mapper.listByAccount('acc1')).toHaveLength(1);
      expect((executeQuery.mock.calls[1] as [string, unknown[]])[1]).toEqual(['acc1']);

      await mapper.setDeferredToTail('acc1', 't1', '2026-12-27', '2026-12-27T08:00:00.000Z');
      expect((executeQuery.mock.calls[2] as [string])[0]).toContain('deferred_to_tail_date = $3::date');
      expect((executeQuery.mock.calls[2] as [string, unknown[]])[1]).toEqual([
        'acc1',
        't1',
        '2026-12-27',
        '2026-12-27T08:00:00.000Z',
      ]);

      await mapper.clearDeferredToTail('acc1', 't1');
      expect((executeQuery.mock.calls[3] as [string])[0]).toContain('deferred_to_tail_date = NULL');
      expect((executeQuery.mock.calls[3] as [string, unknown[]])[1]).toEqual(['acc1', 't1']);

      const { db: emptyDb } = createMockDb([]);
      const emptyMapper = new TaskProgressMapper(emptyDb);
      expect(await emptyMapper.countMasteredActiveByGroup('acc1', 'grp1')).toBe(0);
      await expect(
        emptyMapper.upsertProgress({
          id: 'tp1',
          accountId: 'acc1',
          taskGroupId: 'grp1',
          taskId: 't1',
          currentStepOrder: 1,
          status: 'LEARNING',
          completedReviewRounds: 0,
          nextDueDate: null,
          firstFailedDate: null,
        }),
      ).rejects.toThrow('TASK_PROGRESS_UPSERT_FAILED');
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

    it('covers find methods, insert, listByAccountKeyset without cursor, listFilteredKeyset, and null avg', async () => {
      const { db, executeQuery } = createMockDb([{ id: 'att1' }]);
      const mapper = new AttemptRecordMapper(db);

      expect(await mapper.findByIdAndAccount('att1', 'acc1')).toEqual({ id: 'att1' });
      expect((executeQuery.mock.calls[0] as [string, unknown[]])[1]).toEqual(['att1', 'acc1']);

      expect(await mapper.findByAccountAndIdempotencyKey('acc1', 'idem1')).toEqual({ id: 'att1' });
      expect((executeQuery.mock.calls[1] as [string, unknown[]])[1]).toEqual(['acc1', 'idem1']);

      expect(await mapper.findLatestByAccountAndTask('acc1', 't1')).toEqual({ id: 'att1' });
      expect((executeQuery.mock.calls[2] as [string])[0]).toContain('ORDER BY created_at DESC, id DESC');
      expect((executeQuery.mock.calls[2] as [string, unknown[]])[1]).toEqual(['acc1', 't1']);

      await mapper.insert({
        id: 'att1',
        accountId: 'acc1',
        taskGroupId: 'grp1',
        taskId: 't1',
        stepId: 'stp1',
        capabilityKey: 'TEXT_RECITE',
        practiceMode: 'PLANNED',
        status: 'PASSED',
        aiScore: 95,
        aiPassed: true,
        hasMistakes: false,
        aiRawResult: null,
        taskContentSnapshot: { title: 'Poem' },
        audioDurationSec: 12,
        photoCount: null,
        quotaSource: 'DAILY_FREE',
        idempotencyKey: 'idem1',
      });
      expect((executeQuery.mock.calls[3] as [string])[0]).toContain('INSERT INTO vipaa.attempt_records');
      expect((executeQuery.mock.calls[3] as [string, unknown[]])[1]?.[11]).toBeNull();

      await mapper.insert({
        id: 'att2',
        accountId: 'acc1',
        taskGroupId: 'grp1',
        taskId: 't1',
        stepId: 'stp1',
        capabilityKey: 'TEXT_RECITE',
        practiceMode: 'FREE',
        status: 'FAILED',
        aiScore: 55,
        aiPassed: false,
        hasMistakes: true,
        aiRawResult: { transcript: 'abc' },
        taskContentSnapshot: { title: 'Poem' },
        audioDurationSec: 15,
        photoCount: 1,
        quotaSource: 'DAILY_FREE',
        idempotencyKey: 'idem2',
      });
      expect((executeQuery.mock.calls[4] as [string, unknown[]])[1]?.[11]).toBe(
        JSON.stringify({ transcript: 'abc' }),
      );

      await mapper.listByAccountKeyset('acc1');
      expect((executeQuery.mock.calls[5] as [string])[0]).not.toContain('(created_at, id) <');
      expect((executeQuery.mock.calls[5] as [string, unknown[]])[1]).toEqual(['acc1', 20]);

      await mapper.listFilteredKeyset({
        accountId: 'acc1',
        filter: 'FAILED_OR_MISTAKES',
        startUtc: '2026-12-01T00:00:00.000Z',
        endUtc: '2026-12-31T00:00:00.000Z',
        cursor: { createdAt: '2026-12-27T08:00:00.000Z', id: 'att9' },
        limit: 100,
      });
      const [filtSql, filtParams] = executeQuery.mock.calls[6] as [string, unknown[]];
      expect(filtSql).toContain("(status = 'FAILED' OR has_mistakes = TRUE)");
      expect(filtSql).toContain('created_at >= $2::timestamptz');
      expect(filtSql).toContain('created_at < $3::timestamptz');
      expect(filtSql).toContain('(created_at, id) < ($4::timestamptz, $5)');
      expect(filtParams).toEqual([
        'acc1',
        '2026-12-01T00:00:00.000Z',
        '2026-12-31T00:00:00.000Z',
        '2026-12-27T08:00:00.000Z',
        'att9',
        20,
      ]);

      await mapper.listFilteredKeyset({ accountId: 'acc1', filter: 'MANUAL_PASSED' });
      expect((executeQuery.mock.calls[7] as [string])[0]).toContain("status = 'MANUAL_PASSED'");

      await mapper.listFilteredKeyset({ accountId: 'acc1', filter: 'SELF_CHECKED' });
      expect((executeQuery.mock.calls[8] as [string])[0]).toContain("status = 'SELF_CHECKED'");

      await mapper.listFilteredKeyset({ accountId: 'acc1', filter: 'ALL' });
      expect((executeQuery.mock.calls[9] as [string, unknown[]])[1]).toEqual(['acc1', 20]);

      const { db: emptyDb } = createMockDb([]);
      const emptyMapper = new AttemptRecordMapper(emptyDb);
      expect(
        await emptyMapper.getAvgAccuracyInUtcRange(
          'acc1',
          '2026-12-26T16:00:00.000Z',
          '2026-12-27T16:00:00.000Z',
        ),
      ).toBeNull();
      await expect(
        emptyMapper.insert({
          id: 'att3',
          accountId: 'acc1',
          taskGroupId: 'grp1',
          taskId: 't1',
          stepId: 'stp1',
          capabilityKey: 'TEXT_RECITE',
          practiceMode: 'PLANNED',
          status: 'PASSED',
          aiScore: 90,
          aiPassed: true,
          hasMistakes: false,
          aiRawResult: null,
          taskContentSnapshot: {},
          audioDurationSec: null,
          photoCount: null,
          quotaSource: 'DAILY_FREE',
          idempotencyKey: 'idem3',
        }),
      ).rejects.toThrow('ATTEMPT_RECORD_INSERT_FAILED');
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

    it('handles empty-array early returns, listBoundByAttemptAndAccount, markCleaned, and create error', async () => {
      const { db, executeQuery } = createMockDb([{ id: 'm1' }]);
      const mapper = new AttemptMediaMapper(db);

      expect(await mapper.findPendingByAccountAndKeys('acc1', [])).toEqual([]);
      expect(await mapper.bindToAttempt('acc1', [], 'att1', '2027-01-01T00:00:00.000Z')).toEqual([]);
      expect(await mapper.markCleaned([])).toBe(0);
      expect(executeQuery).not.toHaveBeenCalled();

      await mapper.findPendingByAccountAndKeys('acc1', ['k1', 'k2']);
      expect((executeQuery.mock.calls[0] as [string])[0]).toContain("binding_status = 'PENDING'");
      expect((executeQuery.mock.calls[0] as [string, unknown[]])[1]).toEqual(['acc1', ['k1', 'k2']]);

      await mapper.listBoundByAttemptAndAccount('att1', 'acc1');
      expect((executeQuery.mock.calls[1] as [string])[0]).toContain("binding_status = 'BOUND'");
      expect((executeQuery.mock.calls[1] as [string, unknown[]])[1]).toEqual(['att1', 'acc1']);

      expect(await mapper.markCleaned(['m1'], '2026-12-27T12:00:00.000Z')).toBe(1);
      expect((executeQuery.mock.calls[2] as [string, unknown[]])[1]).toEqual([
        ['m1'],
        '2026-12-27T12:00:00.000Z',
      ]);

      await mapper.markCleaned(['m2']);
      expect((executeQuery.mock.calls[3] as [string, unknown[]])[1]).toEqual([['m2'], null]);

      const { db: emptyDb } = createMockDb([]);
      const emptyMapper = new AttemptMediaMapper(emptyDb);
      await expect(
        emptyMapper.createPendingPlaceholder({
          id: 'm1',
          accountId: 'acc1',
          mediaType: 'AUDIO',
          mediaKey: 'k1',
          sortOrder: 0,
          expiresAt: '2026-12-28T00:00:00.000Z',
        }),
      ).rejects.toThrow('ATTEMPT_MEDIA_CREATE_FAILED');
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

    it('covers find, list, totals, addExtraSlots, and insert-null errors', async () => {
      const { db, executeQuery } = createMockDb([
        {
          id: 's1',
          total_effective_study_sec: '360',
          total_attempt_count: '12',
          total_planned_completed_count: '8',
        },
      ]);
      const mapper = new DailyStudyStatMapper(db);

      expect((await mapper.findByAccountAndDate('acc1', '2026-12-27'))?.id).toBe('s1');
      expect((executeQuery.mock.calls[0] as [string])[0]).toContain('FROM vipaa.daily_study_stats');
      expect((executeQuery.mock.calls[0] as [string, unknown[]])[1]).toEqual(['acc1', '2026-12-27']);

      expect((await mapper.findByAccountAndDateForUpdate('acc1', '2026-12-27'))?.id).toBe('s1');
      expect((executeQuery.mock.calls[1] as [string])[0]).toContain('FOR UPDATE');

      await mapper.listByAccountAndDateRange('acc1', '2026-12-01', '2026-12-31');
      expect((executeQuery.mock.calls[2] as [string, unknown[]])[1]).toEqual([
        'acc1',
        '2026-12-01',
        '2026-12-31',
      ]);

      await mapper.listStreakRowsDesc('acc1', 30);
      expect((executeQuery.mock.calls[3] as [string])[0]).toContain('ORDER BY study_date DESC');
      expect((executeQuery.mock.calls[3] as [string, unknown[]])[1]).toEqual(['acc1', 30]);

      const totals = await mapper.getTotalsByAccount('acc1');
      expect(totals).toEqual({
        totalEffectiveStudySec: 360,
        totalAttemptCount: 12,
        totalPlannedCompletedCount: 8,
      });

      await mapper.addExtraSlots('s1', 'acc1', '2026-12-27', 2, 1);
      expect((executeQuery.mock.calls[5] as [string])[0]).toContain('extra_review_slots =');
      expect((executeQuery.mock.calls[5] as [string, unknown[]])[1]).toEqual([
        's1',
        'acc1',
        '2026-12-27',
        2,
        1,
      ]);

      const { db: emptyDb } = createMockDb([]);
      const emptyMapper = new DailyStudyStatMapper(emptyDb);
      expect(await emptyMapper.getTotalsByAccount('acc1')).toEqual({
        totalEffectiveStudySec: 0,
        totalAttemptCount: 0,
        totalPlannedCompletedCount: 0,
      });
      await expect(
        emptyMapper.recordAttemptCompletion({
          id: 's1',
          accountId: 'acc1',
          studyDate: '2026-12-27',
          attemptDelta: 1,
          plannedCompletedDelta: 1,
          plannedReviewCompletedDelta: 0,
          plannedNewCompletedDelta: 1,
          allPlannedCleared: false,
          heatmapLevel: 1,
        }),
      ).rejects.toThrow('DAILY_STUDY_STAT_RECORD_FAILED');
      await expect(
        emptyMapper.addExtraSlots('s1', 'acc1', '2026-12-27', 1, 0),
      ).rejects.toThrow('DAILY_STUDY_STAT_EXTRA_SLOTS_FAILED');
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

    it('covers findByKey, listAll, and upsertConfig null error', async () => {
      const { db, executeQuery } = createMockDb([{ config_key: 'k1', config_value: true }]);
      const mapper = new SystemConfigMapper(db);

      expect((await mapper.findByKey('k1'))?.config_key).toBe('k1');
      expect((executeQuery.mock.calls[0] as [string])[0]).toContain('FROM vipaa.system_configs');
      expect((executeQuery.mock.calls[0] as [string, unknown[]])[1]).toEqual(['k1']);

      expect(await mapper.listAll()).toHaveLength(1);
      expect((executeQuery.mock.calls[1] as [string])[0]).toContain('ORDER BY config_key ASC');

      const { db: emptyDb } = createMockDb([]);
      const emptyMapper = new SystemConfigMapper(emptyDb);
      await expect(emptyMapper.upsertConfig('k1', true, null)).rejects.toThrow(
        'SYSTEM_CONFIG_UPSERT_FAILED',
      );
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
