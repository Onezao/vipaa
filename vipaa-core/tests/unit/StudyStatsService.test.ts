/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { describe, expect, it, jest } from '@jest/globals';
import type { AttemptRecordMapper } from '../../src/db/AttemptRecordMapper.js';
import type { DailyStudyStatMapper } from '../../src/db/DailyStudyStatMapper.js';
import { addDaysToDateKey } from '../../src/modules/shared/date.utils.js';
import { StudyStatsService } from '../../src/modules/stats/StudyStatsService.js';
import type { DailyStudyStatRow, HeatmapLevel } from '../../src/types/index.js';

function makeStatRow(
  studyDate: string,
  heatmapLevel: HeatmapLevel,
  overrides: Partial<DailyStudyStatRow> = {},
): DailyStudyStatRow {
  return {
    id: `dss_${studyDate.replace(/-/g, '').slice(0, 8)}`,
    account_id: 'acc_001',
    study_date: studyDate,
    effective_study_sec: heatmapLevel >= 1 ? 300 : 0,
    recent_heartbeat_batches: [],
    attempt_count: heatmapLevel >= 1 ? 2 : 0,
    planned_completed_count: 0,
    planned_review_completed_count: 0,
    planned_new_completed_count: 0,
    extra_review_slots: 0,
    extra_new_slots: 0,
    all_planned_cleared: false,
    heatmap_level: heatmapLevel,
    updated_at: new Date('2026-12-27T08:00:00.000Z'),
    ...overrides,
  };
}

describe('StudyStatsService', () => {
  const createStatsMocks = () => {
    const dailyStudyStatMapper = {
      listByAccountAndDateRange: jest.fn<DailyStudyStatMapper['listByAccountAndDateRange']>(),
      listStreakRowsDesc: jest.fn<DailyStudyStatMapper['listStreakRowsDesc']>(),
      getTotalsByAccount: jest.fn<DailyStudyStatMapper['getTotalsByAccount']>(),
    };
    const attemptRecordMapper = {
      getAvgAccuracyInUtcRange: jest.fn<AttemptRecordMapper['getAvgAccuracyInUtcRange']>(),
    };

    const service = new StudyStatsService({
      dailyStudyStatMapper: dailyStudyStatMapper as unknown as DailyStudyStatMapper,
      attemptRecordMapper: attemptRecordMapper as unknown as AttemptRecordMapper,
    });

    return { service, dailyStudyStatMapper, attemptRecordMapper };
  };

  it('counts streak including today when today is lit', async () => {
    const { service, dailyStudyStatMapper, attemptRecordMapper } = createStatsMocks();
    const now = new Date('2026-12-27T04:00:00.000Z'); // Beijing 2026-12-27 12:00
    const streakRows = [
      makeStatRow('2026-12-27', 2, { effective_study_sec: 420 }),
      makeStatRow('2026-12-26', 1),
      makeStatRow('2026-12-25', 3),
      makeStatRow('2026-12-23', 1),
    ];
    dailyStudyStatMapper.listByAccountAndDateRange.mockResolvedValue(streakRows);
    dailyStudyStatMapper.listStreakRowsDesc.mockResolvedValue(streakRows);
    dailyStudyStatMapper.getTotalsByAccount.mockResolvedValue({
      totalEffectiveStudySec: 1200,
      totalAttemptCount: 10,
      totalPlannedCompletedCount: 4,
    });
    attemptRecordMapper.getAvgAccuracyInUtcRange.mockResolvedValue(87.6);

    const result = await service.getOverview({ accountId: 'acc_001', days: 100, now });

    expect(result.today).toBe('2026-12-27');
    expect(result.days).toBe(100);
    expect(result.heatmap).toHaveLength(100);
    expect(result.current_streak_days).toBe(3);
    expect(result.today_effective_study_sec).toBe(420);
    expect(result.today_remaining_sec_to_light).toBe(0);
    expect(result.total_effective_study_sec).toBe(1200);
    expect(result.total_attempt_count).toBe(10);
    expect(result.avg_accuracy_30d).toBe(88);
    expect(dailyStudyStatMapper.getTotalsByAccount).toHaveBeenCalledTimes(1);
    expect(attemptRecordMapper.getAvgAccuracyInUtcRange).toHaveBeenCalledWith(
      'acc_001',
      '2026-11-27T16:00:00.000Z', // 2026-11-28 00:00+08:00
      '2026-12-27T16:00:00.000Z', // 2026-12-28 00:00+08:00
      undefined,
    );
  });

  it('keeps yesterday streak when today is unlit and computes remaining seconds to light', async () => {
    const { service, dailyStudyStatMapper } = createStatsMocks();
    const now = new Date('2026-12-27T01:00:00.000Z'); // Beijing 2026-12-27 09:00
    const rows = [
      makeStatRow('2026-12-27', 0, { effective_study_sec: 70 }),
      makeStatRow('2026-12-26', 1),
      makeStatRow('2026-12-25', 2),
    ];
    dailyStudyStatMapper.listByAccountAndDateRange.mockResolvedValue(rows);
    dailyStudyStatMapper.listStreakRowsDesc.mockResolvedValue(rows);

    const result = await service.getOverview({ accountId: 'acc_001', days: 14, now });

    expect(result.current_streak_days).toBe(2);
    expect(result.today_effective_study_sec).toBe(70);
    expect(result.today_remaining_sec_to_light).toBe(110);
  });

  it('returns 0 streak when both today and yesterday are unlit', async () => {
    const { service, dailyStudyStatMapper } = createStatsMocks();
    const now = new Date('2026-12-27T01:00:00.000Z');
    const rows = [makeStatRow('2026-12-25', 2)];
    dailyStudyStatMapper.listByAccountAndDateRange.mockResolvedValue(rows);
    dailyStudyStatMapper.listStreakRowsDesc.mockResolvedValue(rows);

    const result = await service.getOverview({ accountId: 'acc_001', days: 14, now });

    expect(result.current_streak_days).toBe(0);
    expect(result.today_remaining_sec_to_light).toBe(180);
  });

  it('does not truncate streaks longer than 100 days', async () => {
    const { service, dailyStudyStatMapper, attemptRecordMapper } = createStatsMocks();
    const now = new Date('2026-12-27T04:00:00.000Z');
    const today = '2026-12-27';
    const streakRows: DailyStudyStatRow[] = [];
    for (let i = 0; i < 120; i += 1) {
      streakRows.push(makeStatRow(addDaysToDateKey(today, -i), 1));
    }
    dailyStudyStatMapper.listByAccountAndDateRange.mockResolvedValue(
      streakRows.slice(0, 100),
    );
    dailyStudyStatMapper.listStreakRowsDesc.mockResolvedValue(streakRows);
    dailyStudyStatMapper.getTotalsByAccount.mockResolvedValue({
      totalEffectiveStudySec: 36000,
      totalAttemptCount: 240,
      totalPlannedCompletedCount: 120,
    });
    attemptRecordMapper.getAvgAccuracyInUtcRange.mockResolvedValue(null);

    const result = await service.getOverview({ accountId: 'acc_001', days: 100, now });

    expect(result.heatmap).toHaveLength(100);
    expect(result.current_streak_days).toBe(120);
    expect(result.avg_accuracy_30d).toBeNull();
  });

  it('handles leap year and year boundary dates continuously', async () => {
    const { service, dailyStudyStatMapper } = createStatsMocks();
    const yearNow = new Date('2027-01-02T04:00:00.000Z');
    const yearRows = [
      makeStatRow('2027-01-02', 1),
      makeStatRow('2027-01-01', 1),
      makeStatRow('2026-12-31', 1),
      makeStatRow('2026-12-30', 1),
    ];
    dailyStudyStatMapper.listByAccountAndDateRange.mockResolvedValue(yearRows);
    dailyStudyStatMapper.listStreakRowsDesc.mockResolvedValue(yearRows);

    const yearResult = await service.getOverview({
      accountId: 'acc_001',
      days: 14,
      now: yearNow,
    });
    expect(yearResult.current_streak_days).toBe(4);

    const leapNow = new Date('2024-03-01T04:00:00.000Z');
    const leapRows = [
      makeStatRow('2024-03-01', 1),
      makeStatRow('2024-02-29', 1),
      makeStatRow('2024-02-28', 1),
    ];
    dailyStudyStatMapper.listByAccountAndDateRange.mockResolvedValue(leapRows);
    dailyStudyStatMapper.listStreakRowsDesc.mockResolvedValue(leapRows);

    const leapResult = await service.getOverview({
      accountId: 'acc_001',
      days: 14,
      now: leapNow,
    });
    expect(leapResult.current_streak_days).toBe(3);
  });

  it('skips full-history SUM and 30d AVG when days=14', async () => {
    const { service, dailyStudyStatMapper, attemptRecordMapper } = createStatsMocks();
    const now = new Date('2026-12-27T04:00:00.000Z');
    dailyStudyStatMapper.listByAccountAndDateRange.mockResolvedValue([]);
    dailyStudyStatMapper.listStreakRowsDesc.mockResolvedValue([]);

    const result = await service.getOverview({ accountId: 'acc_001', days: 14, now });

    expect(result.heatmap).toHaveLength(14);
    expect(result.total_effective_study_sec).toBeUndefined();
    expect(result.total_attempt_count).toBeUndefined();
    expect(result.avg_accuracy_30d).toBeUndefined();
    expect(dailyStudyStatMapper.getTotalsByAccount).not.toHaveBeenCalled();
    expect(attemptRecordMapper.getAvgAccuracyInUtcRange).not.toHaveBeenCalled();
  });
});
