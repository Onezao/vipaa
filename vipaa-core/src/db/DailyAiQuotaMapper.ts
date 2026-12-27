/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { DailyAiQuotaRow } from '../types/schema.js';
import { BaseMapper, type DbClient } from './BaseMapper.js';

const DAILY_AI_QUOTA_COLUMNS = `
  id, account_id, quota_date, voice_used_sec, photo_used_count,
  blurry_free_retry_count, tts_generated_count, updated_at
`;

export class DailyAiQuotaMapper extends BaseMapper {
  async findByAccountAndDate(
    accountId: string,
    quotaDate: string,
    client?: DbClient,
  ): Promise<DailyAiQuotaRow | null> {
    return this.queryOne<DailyAiQuotaRow>(
      `SELECT ${DAILY_AI_QUOTA_COLUMNS}
       FROM vipaa.daily_ai_quotas
       WHERE account_id = $1 AND quota_date = $2::date`,
      [accountId, quotaDate],
      client,
    );
  }

  async incrementVoiceSec(
    id: string,
    accountId: string,
    quotaDate: string,
    deltaSec: number,
    client?: DbClient,
  ): Promise<DailyAiQuotaRow> {
    const row = await this.queryOne<DailyAiQuotaRow>(
      `INSERT INTO vipaa.daily_ai_quotas (
         id, account_id, quota_date, voice_used_sec, updated_at
       )
       VALUES ($1, $2, $3::date, $4, NOW())
       ON CONFLICT (account_id, quota_date) DO UPDATE SET
         voice_used_sec = vipaa.daily_ai_quotas.voice_used_sec + EXCLUDED.voice_used_sec,
         updated_at = NOW()
       RETURNING ${DAILY_AI_QUOTA_COLUMNS}`,
      [id, accountId, quotaDate, deltaSec],
      client,
    );
    if (!row) {
      throw new Error('DAILY_AI_QUOTA_INCREMENT_FAILED');
    }
    return row;
  }

  async incrementPhotoCount(
    id: string,
    accountId: string,
    quotaDate: string,
    deltaCount: number,
    client?: DbClient,
  ): Promise<DailyAiQuotaRow> {
    const row = await this.queryOne<DailyAiQuotaRow>(
      `INSERT INTO vipaa.daily_ai_quotas (
         id, account_id, quota_date, photo_used_count, updated_at
       )
       VALUES ($1, $2, $3::date, $4, NOW())
       ON CONFLICT (account_id, quota_date) DO UPDATE SET
         photo_used_count = vipaa.daily_ai_quotas.photo_used_count + EXCLUDED.photo_used_count,
         updated_at = NOW()
       RETURNING ${DAILY_AI_QUOTA_COLUMNS}`,
      [id, accountId, quotaDate, deltaCount],
      client,
    );
    if (!row) {
      throw new Error('DAILY_AI_QUOTA_INCREMENT_FAILED');
    }
    return row;
  }

  async incrementBlurryFreeRetryCount(
    id: string,
    accountId: string,
    quotaDate: string,
    deltaCount: number,
    client?: DbClient,
  ): Promise<DailyAiQuotaRow> {
    const row = await this.queryOne<DailyAiQuotaRow>(
      `INSERT INTO vipaa.daily_ai_quotas (
         id, account_id, quota_date, blurry_free_retry_count, updated_at
       )
       VALUES ($1, $2, $3::date, $4, NOW())
       ON CONFLICT (account_id, quota_date) DO UPDATE SET
         blurry_free_retry_count = vipaa.daily_ai_quotas.blurry_free_retry_count + EXCLUDED.blurry_free_retry_count,
         updated_at = NOW()
       RETURNING ${DAILY_AI_QUOTA_COLUMNS}`,
      [id, accountId, quotaDate, deltaCount],
      client,
    );
    if (!row) {
      throw new Error('DAILY_AI_QUOTA_INCREMENT_FAILED');
    }
    return row;
  }

  async incrementTtsGeneratedCount(
    id: string,
    accountId: string,
    quotaDate: string,
    deltaCount: number,
    client?: DbClient,
  ): Promise<DailyAiQuotaRow> {
    const row = await this.queryOne<DailyAiQuotaRow>(
      `INSERT INTO vipaa.daily_ai_quotas (
         id, account_id, quota_date, tts_generated_count, updated_at
       )
       VALUES ($1, $2, $3::date, $4, NOW())
       ON CONFLICT (account_id, quota_date) DO UPDATE SET
         tts_generated_count = vipaa.daily_ai_quotas.tts_generated_count + EXCLUDED.tts_generated_count,
         updated_at = NOW()
       RETURNING ${DAILY_AI_QUOTA_COLUMNS}`,
      [id, accountId, quotaDate, deltaCount],
      client,
    );
    if (!row) {
      throw new Error('DAILY_AI_QUOTA_INCREMENT_FAILED');
    }
    return row;
  }
}
