/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { DailyGlobalAiCostRow } from '../types/schema.js';
import { BaseMapper, type DbClient } from './BaseMapper.js';

export interface IncrementGlobalAiCostInput {
  costDate: string;
  asrUsedSecDelta?: number;
  vlmUsedImagesDelta?: number;
  ttsUsedCharsDelta?: number;
  estimatedCostFenDelta?: number;
}

const DAILY_GLOBAL_AI_COST_COLUMNS = `
  cost_date, asr_used_sec, vlm_used_images, tts_used_chars,
  estimated_cost_fen, warning_sent_at, auto_tripped_at, updated_at
`;

export class DailyGlobalAiCostMapper extends BaseMapper {
  async findByDate(
    costDate: string,
    client?: DbClient,
  ): Promise<DailyGlobalAiCostRow | null> {
    return this.queryOne<DailyGlobalAiCostRow>(
      `SELECT ${DAILY_GLOBAL_AI_COST_COLUMNS}
       FROM vipaa.daily_global_ai_costs
       WHERE cost_date = $1::date`,
      [costDate],
      client,
    );
  }

  async incrementCost(
    input: IncrementGlobalAiCostInput,
    client?: DbClient,
  ): Promise<DailyGlobalAiCostRow> {
    const row = await this.queryOne<DailyGlobalAiCostRow>(
      `INSERT INTO vipaa.daily_global_ai_costs (
         cost_date, asr_used_sec, vlm_used_images, tts_used_chars,
         estimated_cost_fen, updated_at
       )
       VALUES ($1::date, $2, $3, $4, $5, NOW())
       ON CONFLICT (cost_date) DO UPDATE SET
         asr_used_sec = vipaa.daily_global_ai_costs.asr_used_sec + EXCLUDED.asr_used_sec,
         vlm_used_images = vipaa.daily_global_ai_costs.vlm_used_images + EXCLUDED.vlm_used_images,
         tts_used_chars = vipaa.daily_global_ai_costs.tts_used_chars + EXCLUDED.tts_used_chars,
         estimated_cost_fen = vipaa.daily_global_ai_costs.estimated_cost_fen + EXCLUDED.estimated_cost_fen,
         updated_at = NOW()
       RETURNING ${DAILY_GLOBAL_AI_COST_COLUMNS}`,
      [
        input.costDate,
        input.asrUsedSecDelta ?? 0,
        input.vlmUsedImagesDelta ?? 0,
        input.ttsUsedCharsDelta ?? 0,
        input.estimatedCostFenDelta ?? 0,
      ],
      client,
    );
    if (!row) {
      throw new Error('DAILY_GLOBAL_AI_COST_INCREMENT_FAILED');
    }
    return row;
  }

  async markWarningSent(
    costDate: string,
    sentAt?: string | Date,
    client?: DbClient,
  ): Promise<DailyGlobalAiCostRow | null> {
    return this.queryOne<DailyGlobalAiCostRow>(
      `UPDATE vipaa.daily_global_ai_costs
       SET warning_sent_at = COALESCE($2::timestamptz, NOW()),
           updated_at = NOW()
       WHERE cost_date = $1::date
         AND warning_sent_at IS NULL
       RETURNING ${DAILY_GLOBAL_AI_COST_COLUMNS}`,
      [costDate, sentAt ?? null],
      client,
    );
  }

  async markAutoTripped(
    costDate: string,
    trippedAt?: string | Date,
    client?: DbClient,
  ): Promise<DailyGlobalAiCostRow | null> {
    return this.queryOne<DailyGlobalAiCostRow>(
      `UPDATE vipaa.daily_global_ai_costs
       SET auto_tripped_at = COALESCE($2::timestamptz, NOW()),
           updated_at = NOW()
       WHERE cost_date = $1::date
         AND auto_tripped_at IS NULL
       RETURNING ${DAILY_GLOBAL_AI_COST_COLUMNS}`,
      [costDate, trippedAt ?? null],
      client,
    );
  }
}
