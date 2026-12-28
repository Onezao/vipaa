/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { describe, expect, it, jest } from '@jest/globals';
import type {
  DailyStudyStatMapper,
  RecordAttemptCompletionInput,
  UpsertHeartbeatInput,
} from '../../src/db/DailyStudyStatMapper.js';
import {
  StudyHeartbeatService,
  MAX_DAILY_EFFECTIVE_STUDY_SEC,
} from '../../src/modules/study/StudyHeartbeatService.js';
import type { DailyStudyStatRow } from '../../src/types/index.js';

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
        },
      ),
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
