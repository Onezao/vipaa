/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError, type DatabaseService } from '@topeetop/shared-core';
import type { CostProviderCode, DailyProviderCostRow, TtsProviderCode } from '../types/index.js';
import { BaseMapper, type DbClient } from './BaseMapper.js';

export interface ReserveBudgetInput {
  costDate: string;
  scopeKey: string;
  provider: TtsProviderCode;
  reservedCostFen: number;
  dailyBudgetFen: number;
}

export interface AdjustAfterSettlementInput {
  costDate: string;
  scopeKey: string;
  provider: TtsProviderCode;
  costDeltaFen: number;
  inputCharCountDelta: number;
  inputTokensDelta?: number;
  outputTokensDelta?: number;
}

export interface RefundReservedCostInput {
  costDate: string;
  scopeKey: string;
  provider: TtsProviderCode;
  reservedCostFen: number;
}

export interface RecordCacheHitInput {
  costDate: string;
  scopeKey: string;
  provider?: CostProviderCode;
  inputCharCountDelta?: number;
}

const DAILY_PROVIDER_COST_COLUMNS = `
  cost_date, scope_key, provider, request_count, cache_hit_count,
  input_char_count, input_tokens, output_tokens, estimated_cost_fen,
  auto_tripped_at, updated_at
`;

export class DailyProviderCostMapper extends BaseMapper {
  constructor(db?: DatabaseService) {
    super(db);
  }

  /**
   * Reserves budget across ALL providers under the same (cost_date, scope_key) inside a transaction.
   * Acquires a transaction-scoped advisory lock and FOR UPDATE row locks on all provider rows for
   * (cost_date, scope_key), sums their estimated_cost_fen, verifies scopeTotal + reserved <= dailyBudgetFen,
   * and only then upserts the target (cost_date, scope_key, provider) row.
   * Prevents combined DASHSCOPE + GOOGLE spend from exceeding dailyBudgetFen.
   */
  async reserveScopeBudgetIfWithinLimit(
    input: ReserveBudgetInput,
    client?: DbClient,
  ): Promise<DailyProviderCostRow | null> {
    if (!Number.isInteger(input.reservedCostFen) || input.reservedCostFen < 0) {
      throw new ApiError(
        'Reserved cost must be a non-negative integer in fen',
        400,
        'INVALID_RESERVED_COST',
      );
    }
    if (!Number.isInteger(input.dailyBudgetFen) || input.dailyBudgetFen < 0) {
      throw new ApiError(
        'Daily budget must be a non-negative integer in fen',
        400,
        'INVALID_DAILY_BUDGET',
      );
    }

    const executeReservation = async (txClient: DbClient): Promise<DailyProviderCostRow | null> => {
      await this.queryRows<Record<string, unknown>>(
        `SELECT pg_advisory_xact_lock(hashtext($1))`,
        [`audio_budget:${input.costDate}:${input.scopeKey}`],
        txClient,
      );

      const lockedRows = await this.queryRows<{ estimated_cost_fen: number | string }>(
        `SELECT estimated_cost_fen
         FROM audio.daily_provider_costs
         WHERE cost_date = $1::date
           AND scope_key = $2
         FOR UPDATE`,
        [input.costDate, input.scopeKey],
        txClient,
      );

      const currentScopeTotalFen = lockedRows.reduce(
        (sum, row) => sum + Number(row.estimated_cost_fen ?? 0),
        0,
      );

      if (currentScopeTotalFen + input.reservedCostFen > input.dailyBudgetFen) {
        return null;
      }

      return this.queryOne<DailyProviderCostRow>(
        `INSERT INTO audio.daily_provider_costs (
           cost_date, scope_key, provider, request_count, cache_hit_count,
           input_char_count, input_tokens, output_tokens, estimated_cost_fen, updated_at
         )
         VALUES ($1::date, $2, $3, 1, 0, 0, 0, 0, $4::int, NOW())
         ON CONFLICT (cost_date, scope_key, provider) DO UPDATE SET
           request_count = audio.daily_provider_costs.request_count + 1,
           estimated_cost_fen = audio.daily_provider_costs.estimated_cost_fen + $4::int,
           updated_at = NOW()
         RETURNING ${DAILY_PROVIDER_COST_COLUMNS}`,
        [
          input.costDate,
          input.scopeKey,
          input.provider,
          input.reservedCostFen,
        ],
        txClient,
      );
    };

    if (client) {
      return executeReservation(client);
    }

    return this.db.executeTx((txClient: DbClient) => executeReservation(txClient));
  }

  /**
   * Atomically reserves estimated cost before enqueuing an async synthesis job.
   * Returns null when adding reservedCostFen would exceed dailyBudgetFen.
   */
  async reserveBudgetIfWithinLimit(
    input: ReserveBudgetInput,
    client?: DbClient,
  ): Promise<DailyProviderCostRow | null> {
    if (!Number.isInteger(input.reservedCostFen) || input.reservedCostFen < 0) {
      throw new ApiError(
        'Reserved cost must be a non-negative integer in fen',
        400,
        'INVALID_RESERVED_COST',
      );
    }
    if (!Number.isInteger(input.dailyBudgetFen) || input.dailyBudgetFen < 0) {
      throw new ApiError(
        'Daily budget must be a non-negative integer in fen',
        400,
        'INVALID_DAILY_BUDGET',
      );
    }

    return this.queryOne<DailyProviderCostRow>(
      `INSERT INTO audio.daily_provider_costs (
         cost_date, scope_key, provider, request_count, cache_hit_count,
         input_char_count, input_tokens, output_tokens, estimated_cost_fen, updated_at
       )
       SELECT $1::date, $2, $3, 1, 0, 0, 0, 0, $4::int, NOW()
       WHERE $4::int <= $5::int
       ON CONFLICT (cost_date, scope_key, provider) DO UPDATE SET
         request_count = audio.daily_provider_costs.request_count + 1,
         estimated_cost_fen = audio.daily_provider_costs.estimated_cost_fen + $4::int,
         updated_at = NOW()
       WHERE audio.daily_provider_costs.estimated_cost_fen + $4::int <= $5::int
       RETURNING ${DAILY_PROVIDER_COST_COLUMNS}`,
      [
        input.costDate,
        input.scopeKey,
        input.provider,
        input.reservedCostFen,
        input.dailyBudgetFen,
      ],
      client,
    );
  }

  /**
   * Reconciles actual synthesis cost against pre-reserved cost (delta = actual - reserved)
   * and accumulates character/token consumption after worker settlement.
   */
  async adjustAfterSettlement(
    input: AdjustAfterSettlementInput,
    client?: DbClient,
  ): Promise<DailyProviderCostRow | null> {
    return this.queryOne<DailyProviderCostRow>(
      `UPDATE audio.daily_provider_costs
       SET input_char_count = input_char_count + $4,
           input_tokens = input_tokens + $5,
           output_tokens = output_tokens + $6,
           estimated_cost_fen = GREATEST(0, estimated_cost_fen + $7),
           updated_at = NOW()
       WHERE cost_date = $1::date
         AND scope_key = $2
         AND provider = $3
       RETURNING ${DAILY_PROVIDER_COST_COLUMNS}`,
      [
        input.costDate,
        input.scopeKey,
        input.provider,
        input.inputCharCountDelta,
        input.inputTokensDelta ?? 0,
        input.outputTokensDelta ?? 0,
        input.costDeltaFen,
      ],
      client,
    );
  }

  /**
   * Refunds previously reserved cost when enqueueing fails, synthesis fails,
   * timeout triggers, or a secondary cache hit occurs inside the worker.
   */
  async refundReservedCost(
    input: RefundReservedCostInput,
    client?: DbClient,
  ): Promise<DailyProviderCostRow | null> {
    if (!Number.isInteger(input.reservedCostFen) || input.reservedCostFen < 0) {
      throw new ApiError(
        'Refund cost must be a non-negative integer in fen',
        400,
        'INVALID_REFUND_COST',
      );
    }

    return this.queryOne<DailyProviderCostRow>(
      `UPDATE audio.daily_provider_costs
       SET estimated_cost_fen = GREATEST(0, estimated_cost_fen - $4),
           updated_at = NOW()
       WHERE cost_date = $1::date
         AND scope_key = $2
         AND provider = $3
       RETURNING ${DAILY_PROVIDER_COST_COLUMNS}`,
      [input.costDate, input.scopeKey, input.provider, input.reservedCostFen],
      client,
    );
  }

  /**
   * Records a zero-cost cache hit under the given scope and date.
   */
  async recordCacheHit(
    input: RecordCacheHitInput,
    client?: DbClient,
  ): Promise<DailyProviderCostRow> {
    const provider: CostProviderCode = input.provider ?? 'CACHE';
    const row = await this.queryOne<DailyProviderCostRow>(
      `INSERT INTO audio.daily_provider_costs (
         cost_date, scope_key, provider, request_count, cache_hit_count,
         input_char_count, input_tokens, output_tokens, estimated_cost_fen, updated_at
       )
       VALUES ($1::date, $2, $3, 1, 1, $4, 0, 0, 0, NOW())
       ON CONFLICT (cost_date, scope_key, provider) DO UPDATE SET
         request_count = audio.daily_provider_costs.request_count + 1,
         cache_hit_count = audio.daily_provider_costs.cache_hit_count + 1,
         input_char_count = audio.daily_provider_costs.input_char_count + EXCLUDED.input_char_count,
         updated_at = NOW()
       RETURNING ${DAILY_PROVIDER_COST_COLUMNS}`,
      [input.costDate, input.scopeKey, provider, input.inputCharCountDelta ?? 0],
      client,
    );

    if (!row) {
      throw new ApiError(
        'Failed to record cache hit in daily provider costs',
        500,
        'DAILY_PROVIDER_COST_RECORD_FAILED',
      );
    }
    return row;
  }
}
