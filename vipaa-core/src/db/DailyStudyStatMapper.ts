/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { DailyStudyStatRow, HeatmapLevel } from '../types/schema.js';
import { BaseMapper, type DbClient } from './BaseMapper.js';

export interface UpsertHeartbeatInput {
  id: string;
  accountId: string;
  studyDate: string;
  deltaSec: number;
  batchId: string;
}

export interface RecordAttemptCompletionInput {
  id: string;
  accountId: string;
  studyDate: string;
  attemptDelta: number;
  plannedCompletedDelta: number;
  plannedReviewCompletedDelta: number;
  plannedNewCompletedDelta: number;
  allPlannedCleared: boolean;
  heatmapLevel: HeatmapLevel;
}

export interface StudyStatTotals {
  totalEffectiveStudySec: number;
  totalAttemptCount: number;
  totalPlannedCompletedCount: number;
}

const DAILY_STUDY_STAT_COLUMNS = `
  id, account_id, study_date, effective_study_sec, recent_heartbeat_batches,
  attempt_count, planned_completed_count, planned_review_completed_count,
  planned_new_completed_count, extra_review_slots, extra_new_slots,
  all_planned_cleared, heatmap_level, updated_at
`;

export class DailyStudyStatMapper extends BaseMapper {
  async findByAccountAndDate(
    accountId: string,
    studyDate: string,
    client?: DbClient,
  ): Promise<DailyStudyStatRow | null> {
    return this.queryOne<DailyStudyStatRow>(
      `SELECT ${DAILY_STUDY_STAT_COLUMNS}
       FROM vipaa.daily_study_stats
       WHERE account_id = $1 AND study_date = $2::date`,
      [accountId, studyDate],
      client,
    );
  }

  async findByAccountAndDateForUpdate(
    accountId: string,
    studyDate: string,
    client?: DbClient,
  ): Promise<DailyStudyStatRow | null> {
    return this.queryOne<DailyStudyStatRow>(
      `SELECT ${DAILY_STUDY_STAT_COLUMNS}
       FROM vipaa.daily_study_stats
       WHERE account_id = $1 AND study_date = $2::date
       FOR UPDATE`,
      [accountId, studyDate],
      client,
    );
  }

  async listByAccountAndDateRange(
    accountId: string,
    startDate: string,
    endDate: string,
    client?: DbClient,
  ): Promise<DailyStudyStatRow[]> {
    return this.queryRows<DailyStudyStatRow>(
      `SELECT ${DAILY_STUDY_STAT_COLUMNS}
       FROM vipaa.daily_study_stats
       WHERE account_id = $1
         AND study_date >= $2::date
         AND study_date <= $3::date
       ORDER BY study_date ASC`,
      [accountId, startDate, endDate],
      client,
    );
  }

  async listStreakRowsDesc(
    accountId: string,
    limit: number,
    client?: DbClient,
  ): Promise<DailyStudyStatRow[]> {
    return this.queryRows<DailyStudyStatRow>(
      `SELECT ${DAILY_STUDY_STAT_COLUMNS}
       FROM vipaa.daily_study_stats
       WHERE account_id = $1
       ORDER BY study_date DESC
       LIMIT $2`,
      [accountId, limit],
      client,
    );
  }

  async getTotalsByAccount(
    accountId: string,
    client?: DbClient,
  ): Promise<StudyStatTotals> {
    const row = await this.queryOne<{
      total_effective_study_sec: string | number;
      total_attempt_count: string | number;
      total_planned_completed_count: string | number;
    }>(
      `SELECT
         COALESCE(SUM(effective_study_sec), 0)::bigint AS total_effective_study_sec,
         COALESCE(SUM(attempt_count), 0)::bigint AS total_attempt_count,
         COALESCE(SUM(planned_completed_count), 0)::bigint AS total_planned_completed_count
       FROM vipaa.daily_study_stats
       WHERE account_id = $1`,
      [accountId],
      client,
    );
    return {
      totalEffectiveStudySec: Number(row?.total_effective_study_sec ?? 0),
      totalAttemptCount: Number(row?.total_attempt_count ?? 0),
      totalPlannedCompletedCount: Number(row?.total_planned_completed_count ?? 0),
    };
  }

  async upsertHeartbeat(
    input: UpsertHeartbeatInput,
    client?: DbClient,
  ): Promise<DailyStudyStatRow | null> {
    return this.queryOne<DailyStudyStatRow>(
      `INSERT INTO vipaa.daily_study_stats (
         id, account_id, study_date, effective_study_sec, recent_heartbeat_batches, updated_at
       )
       VALUES ($1, $2, $3::date, $4, jsonb_build_array($5::text), NOW())
       ON CONFLICT (account_id, study_date) DO UPDATE SET
         effective_study_sec = vipaa.daily_study_stats.effective_study_sec + EXCLUDED.effective_study_sec,
         recent_heartbeat_batches = (
           SELECT COALESCE(jsonb_agg(elem ORDER BY ord), '[]'::jsonb)
           FROM (
             SELECT elem, ord
             FROM jsonb_array_elements_text(
               vipaa.daily_study_stats.recent_heartbeat_batches || jsonb_build_array($5::text)
             ) WITH ORDINALITY AS t(elem, ord)
             ORDER BY ord DESC
             LIMIT 20
           ) sub
         ),
         updated_at = NOW()
       WHERE NOT (vipaa.daily_study_stats.recent_heartbeat_batches ? $5::text)
       RETURNING ${DAILY_STUDY_STAT_COLUMNS}`,
      [input.id, input.accountId, input.studyDate, input.deltaSec, input.batchId],
      client,
    );
  }

  async recordAttemptCompletion(
    input: RecordAttemptCompletionInput,
    client?: DbClient,
  ): Promise<DailyStudyStatRow> {
    const row = await this.queryOne<DailyStudyStatRow>(
      `INSERT INTO vipaa.daily_study_stats (
         id, account_id, study_date, attempt_count, planned_completed_count,
         planned_review_completed_count, planned_new_completed_count,
         all_planned_cleared, heatmap_level, updated_at
       )
       VALUES ($1, $2, $3::date, $4, $5, $6, $7, $8, $9, NOW())
       ON CONFLICT (account_id, study_date) DO UPDATE SET
         attempt_count = vipaa.daily_study_stats.attempt_count + EXCLUDED.attempt_count,
         planned_completed_count = vipaa.daily_study_stats.planned_completed_count + EXCLUDED.planned_completed_count,
         planned_review_completed_count = vipaa.daily_study_stats.planned_review_completed_count + EXCLUDED.planned_review_completed_count,
         planned_new_completed_count = vipaa.daily_study_stats.planned_new_completed_count + EXCLUDED.planned_new_completed_count,
         all_planned_cleared = vipaa.daily_study_stats.all_planned_cleared OR $8,
         heatmap_level = GREATEST(vipaa.daily_study_stats.heatmap_level, $9),
         updated_at = NOW()
       RETURNING ${DAILY_STUDY_STAT_COLUMNS}`,
      [
        input.id,
        input.accountId,
        input.studyDate,
        input.attemptDelta,
        input.plannedCompletedDelta,
        input.plannedReviewCompletedDelta,
        input.plannedNewCompletedDelta,
        input.allPlannedCleared,
        input.heatmapLevel,
      ],
      client,
    );
    if (!row) {
      throw new Error('DAILY_STUDY_STAT_RECORD_FAILED');
    }
    return row;
  }

  async addExtraSlots(
    id: string,
    accountId: string,
    studyDate: string,
    deltaReviewSlots: number,
    deltaNewSlots: number,
    client?: DbClient,
  ): Promise<DailyStudyStatRow> {
    const row = await this.queryOne<DailyStudyStatRow>(
      `INSERT INTO vipaa.daily_study_stats (
         id, account_id, study_date, extra_review_slots, extra_new_slots, updated_at
       )
       VALUES ($1, $2, $3::date, $4, $5, NOW())
       ON CONFLICT (account_id, study_date) DO UPDATE SET
         extra_review_slots = vipaa.daily_study_stats.extra_review_slots + EXCLUDED.extra_review_slots,
         extra_new_slots = vipaa.daily_study_stats.extra_new_slots + EXCLUDED.extra_new_slots,
         updated_at = NOW()
       RETURNING ${DAILY_STUDY_STAT_COLUMNS}`,
      [id, accountId, studyDate, deltaReviewSlots, deltaNewSlots],
      client,
    );
    if (!row) {
      throw new Error('DAILY_STUDY_STAT_EXTRA_SLOTS_FAILED');
    }
    return row;
  }
}
