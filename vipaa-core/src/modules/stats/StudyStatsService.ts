/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError } from '@topeetop/shared-core';
import type { AttemptRecordMapper } from '../../db/AttemptRecordMapper.js';
import type { DbClient } from '../../db/BaseMapper.js';
import type { DailyStudyStatMapper } from '../../db/DailyStudyStatMapper.js';
import type { HeatmapLevel } from '../../types/index.js';
import {
  addDaysToDateKey,
  getBeijingDate,
  getBeijingDateUtcRange,
} from '../shared/date.utils.js';

export type HeatmapWindowDays = 14 | 100;

export interface StudyStatsServiceDeps {
  dailyStudyStatMapper: DailyStudyStatMapper;
  attemptRecordMapper: AttemptRecordMapper;
}

export interface StudyStatsOverviewInput {
  accountId: string;
  days?: HeatmapWindowDays;
  now?: Date;
}

export interface HeatmapDayItem {
  date: string;
  effective_study_sec: number;
  attempt_count: number;
  all_planned_cleared: boolean;
  heatmap_level: HeatmapLevel;
}

export interface StudyStatsOverviewResult {
  today: string;
  days: HeatmapWindowDays;
  current_streak_days: number;
  today_effective_study_sec: number;
  today_remaining_sec_to_light: number;
  heatmap: HeatmapDayItem[];
  total_effective_study_sec?: number;
  total_attempt_count?: number;
  avg_accuracy_30d?: number | null;
}

const HEATMAP_LIGHT_THRESHOLD_SEC = 180;
const STREAK_FETCH_LIMIT = 400;
const ACCURACY_WINDOW_DAYS = 30;

function normalizeDateKey(value: string | Date): string {
  if (typeof value === 'string') {
    return value.slice(0, 10);
  }
  return value.toISOString().slice(0, 10);
}

function computeStreakDays(
  today: string,
  levelByDate: ReadonlyMap<string, HeatmapLevel>,
): number {
  const todayLevel = levelByDate.get(today) ?? 0;
  const yesterday = addDaysToDateKey(today, -1);
  const yesterdayLevel = levelByDate.get(yesterday) ?? 0;

  let anchor: string | null = null;
  if (todayLevel >= 1) {
    anchor = today;
  } else if (yesterdayLevel >= 1) {
    anchor = yesterday;
  }

  if (anchor === null) {
    return 0;
  }

  let streak = 0;
  let cursor = anchor;
  while ((levelByDate.get(cursor) ?? 0) >= 1) {
    streak += 1;
    cursor = addDaysToDateKey(cursor, -1);
  }
  return streak;
}

export class StudyStatsService {
  private readonly dailyStudyStatMapper: DailyStudyStatMapper;
  private readonly attemptRecordMapper: AttemptRecordMapper;

  constructor(deps: StudyStatsServiceDeps) {
    this.dailyStudyStatMapper = deps.dailyStudyStatMapper;
    this.attemptRecordMapper = deps.attemptRecordMapper;
  }

  async getOverview(
    input: StudyStatsOverviewInput,
    client?: DbClient,
  ): Promise<StudyStatsOverviewResult> {
    if (!input.accountId || input.accountId.trim().length === 0) {
      throw new ApiError('Account ID is required', 400, 'INVALID_ACCOUNT_ID');
    }

    const days: HeatmapWindowDays = input.days ?? 100;
    if (days !== 14 && days !== 100) {
      throw new ApiError('Days window must be 14 or 100', 400, 'INVALID_DAYS');
    }

    const now = input.now ?? new Date();
    const today = getBeijingDate(now);
    const startDate = addDaysToDateKey(today, -(days - 1));

    const [rangeRows, streakRows] = await Promise.all([
      this.dailyStudyStatMapper.listByAccountAndDateRange(
        input.accountId,
        startDate,
        today,
        client,
      ),
      this.dailyStudyStatMapper.listStreakRowsDesc(
        input.accountId,
        STREAK_FETCH_LIMIT,
        client,
      ),
    ]);

    const rowByDate = new Map(
      rangeRows.map((row) => [normalizeDateKey(row.study_date), row]),
    );

    const heatmap: HeatmapDayItem[] = [];
    for (let index = 0; index < days; index += 1) {
      const date = addDaysToDateKey(startDate, index);
      const row = rowByDate.get(date);
      heatmap.push({
        date,
        effective_study_sec: row ? Number(row.effective_study_sec) : 0,
        attempt_count: row ? Number(row.attempt_count) : 0,
        all_planned_cleared: row ? Boolean(row.all_planned_cleared) : false,
        heatmap_level: row ? row.heatmap_level : 0,
      });
    }

    const streakLevelByDate = new Map<string, HeatmapLevel>(
      streakRows.map((row) => [
        normalizeDateKey(row.study_date),
        row.heatmap_level,
      ]),
    );
    const currentStreakDays = computeStreakDays(today, streakLevelByDate);

    const todayItem = heatmap[heatmap.length - 1];
    const todayEffectiveStudySec = todayItem?.effective_study_sec ?? 0;
    const todayLevel = todayItem?.heatmap_level ?? 0;
    const todayRemainingSecToLight =
      todayLevel >= 1
        ? 0
        : Math.max(0, HEATMAP_LIGHT_THRESHOLD_SEC - todayEffectiveStudySec);

    if (days === 14) {
      return {
        today,
        days,
        current_streak_days: currentStreakDays,
        today_effective_study_sec: todayEffectiveStudySec,
        today_remaining_sec_to_light: todayRemainingSecToLight,
        heatmap,
      };
    }

    const accuracyStartDate = addDaysToDateKey(today, -(ACCURACY_WINDOW_DAYS - 1));
    const { startUtc } = getBeijingDateUtcRange(accuracyStartDate);
    const { endUtc } = getBeijingDateUtcRange(today);

    const [totals, avgAccuracyRaw] = await Promise.all([
      this.dailyStudyStatMapper.getTotalsByAccount(input.accountId, client),
      this.attemptRecordMapper.getAvgAccuracyInUtcRange(
        input.accountId,
        startUtc,
        endUtc,
        client,
      ),
    ]);

    return {
      today,
      days,
      current_streak_days: currentStreakDays,
      today_effective_study_sec: todayEffectiveStudySec,
      today_remaining_sec_to_light: todayRemainingSecToLight,
      heatmap,
      total_effective_study_sec: totals.totalEffectiveStudySec,
      total_attempt_count: totals.totalAttemptCount,
      avg_accuracy_30d:
        avgAccuracyRaw === null ? null : Math.round(avgAccuracyRaw),
    };
  }
}
