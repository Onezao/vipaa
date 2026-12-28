/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError, generateShortUuid } from '@topeetop/shared-core';
import type { DbClient } from '../../db/BaseMapper.js';
import type { DailyStudyStatMapper } from '../../db/DailyStudyStatMapper.js';
import type { HeatmapLevel } from '../../types/index.js';
import {
  addDaysToDateKey,
  getBeijingDate,
  getBeijingDateUtcRange,
} from '../shared/date.utils.js';
import { computeHeatmapLevel } from './TaskProgressService.js';

export const MIN_HEARTBEAT_DELTA_SEC = 1;
export const MAX_HEARTBEAT_DELTA_SEC = 90;
export const MAX_DAILY_EFFECTIVE_STUDY_SEC = 14400;
export const MAX_YESTERDAY_CATCHUP_SEC = 180;

export interface RecordHeartbeatInput {
  accountId: string;
  batchId: string;
  studyDate: string;
  deltaSec: number;
  now?: Date;
}

export interface RecordHeartbeatResult {
  applied: boolean;
  duplicated: boolean;
  studyDate: string;
  effectiveStudySec: number;
  heatmapLevel: HeatmapLevel;
  clampedDeltaSec: number;
}

export interface StudyHeartbeatServiceDeps {
  dailyStudyStatMapper: DailyStudyStatMapper;
}

export class StudyHeartbeatService {
  private readonly dailyStudyStatMapper: DailyStudyStatMapper;
  private readonly yesterdayCatchupUsed = new Map<string, number>();

  constructor(deps: StudyHeartbeatServiceDeps) {
    this.dailyStudyStatMapper = deps.dailyStudyStatMapper;
  }

  async recordHeartbeat(
    input: RecordHeartbeatInput,
    client?: DbClient,
  ): Promise<RecordHeartbeatResult> {
    const batchId = input.batchId.trim();
    if (!batchId) {
      throw new ApiError(
        'Heartbeat batch id is required',
        400,
        'INVALID_HEARTBEAT_BATCH_ID',
      );
    }

    if (
      !Number.isInteger(input.deltaSec) ||
      input.deltaSec < MIN_HEARTBEAT_DELTA_SEC ||
      input.deltaSec > MAX_HEARTBEAT_DELTA_SEC
    ) {
      throw new ApiError(
        'Heartbeat delta seconds must be an integer between 1 and 90',
        400,
        'INVALID_HEARTBEAT_DELTA',
      );
    }

    try {
      getBeijingDateUtcRange(input.studyDate);
    } catch {
      throw new ApiError(
        'Invalid heartbeat study date',
        400,
        'INVALID_HEARTBEAT_DATE',
      );
    }

    const now = input.now ?? new Date();
    const today = getBeijingDate(now);
    const yesterday = addDaysToDateKey(today, -1);

    if (input.studyDate > today) {
      throw new ApiError(
        'Heartbeat study date cannot be in the future',
        400,
        'INVALID_HEARTBEAT_DATE',
      );
    }

    if (input.studyDate < yesterday) {
      throw new ApiError(
        'Heartbeat study date is expired and can no longer be reported',
        422,
        'HEARTBEAT_STUDY_DATE_EXPIRED',
      );
    }

    const existing = await this.dailyStudyStatMapper.findByAccountAndDate(
      input.accountId,
      input.studyDate,
      client,
    );

    if (existing?.recent_heartbeat_batches?.includes(batchId)) {
      return {
        applied: false,
        duplicated: true,
        studyDate: input.studyDate,
        effectiveStudySec: existing.effective_study_sec,
        heatmapLevel: existing.heatmap_level,
        clampedDeltaSec: 0,
      };
    }

    const currentSec = existing?.effective_study_sec ?? 0;
    const remainingDaily = Math.max(
      0,
      MAX_DAILY_EFFECTIVE_STUDY_SEC - currentSec,
    );

    for (const key of this.yesterdayCatchupUsed.keys()) {
      const separatorIdx = key.lastIndexOf(':');
      const keyDate = separatorIdx >= 0 ? key.slice(separatorIdx + 1) : '';
      if (keyDate < yesterday) {
        this.yesterdayCatchupUsed.delete(key);
      }
    }

    const catchupKey = `${input.accountId}:${input.studyDate}`;
    const isYesterday = input.studyDate === yesterday;
    const usedCatchup = isYesterday
      ? (this.yesterdayCatchupUsed.get(catchupKey) ?? 0)
      : 0;
    const remainingCatchup = isYesterday
      ? Math.max(0, MAX_YESTERDAY_CATCHUP_SEC - usedCatchup)
      : Number.MAX_SAFE_INTEGER;

    const clampedDeltaSec = Math.min(
      input.deltaSec,
      remainingDaily,
      remainingCatchup,
    );

    if (clampedDeltaSec <= 0) {
      return {
        applied: false,
        duplicated: false,
        studyDate: input.studyDate,
        effectiveStudySec: currentSec,
        heatmapLevel: existing?.heatmap_level ?? 0,
        clampedDeltaSec: 0,
      };
    }

    const updated = await this.dailyStudyStatMapper.upsertHeartbeat(
      {
        id: generateShortUuid(),
        accountId: input.accountId,
        studyDate: input.studyDate,
        deltaSec: clampedDeltaSec,
        batchId,
      },
      client,
    );

    if (!updated) {
      const latest = await this.dailyStudyStatMapper.findByAccountAndDate(
        input.accountId,
        input.studyDate,
        client,
      );
      return {
        applied: false,
        duplicated: true,
        studyDate: input.studyDate,
        effectiveStudySec: latest?.effective_study_sec ?? currentSec,
        heatmapLevel: latest?.heatmap_level ?? existing?.heatmap_level ?? 0,
        clampedDeltaSec: 0,
      };
    }

    if (isYesterday) {
      this.yesterdayCatchupUsed.set(catchupKey, usedCatchup + clampedDeltaSec);
    }

    const heatmapLevel = computeHeatmapLevel(
      updated.effective_study_sec,
      updated.all_planned_cleared,
    );

    if (heatmapLevel !== updated.heatmap_level) {
      await this.dailyStudyStatMapper.recordAttemptCompletion(
        {
          id: generateShortUuid(),
          accountId: input.accountId,
          studyDate: input.studyDate,
          attemptDelta: 0,
          plannedCompletedDelta: 0,
          plannedReviewCompletedDelta: 0,
          plannedNewCompletedDelta: 0,
          allPlannedCleared: updated.all_planned_cleared,
          heatmapLevel,
        },
        client,
      );
    }

    return {
      applied: true,
      duplicated: false,
      studyDate: input.studyDate,
      effectiveStudySec: updated.effective_study_sec,
      heatmapLevel,
      clampedDeltaSec,
    };
  }
}
