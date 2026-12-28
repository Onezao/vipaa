/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyReply, FastifyRequest } from 'fastify';
import { ApiError } from '@topeetop/shared-core';
import type { BackendDeps } from '../composition/backend.composition.js';
import { requireAccountId } from '../middlewares/auth.middleware.js';

export interface StatsOverviewQueryInput {
  days?: '14' | '100';
}

export type RecordFilter =
  | 'ALL'
  | 'MISTAKES_DEDUPED'
  | 'FAILED_OR_MISTAKES'
  | 'MANUAL_PASSED'
  | 'SELF_CHECKED';

export interface ListRecordsQueryInput {
  filter?: RecordFilter;
  date?: string;
  cursor?: string;
  limit?: number;
}

export interface RecordDetailParamsInput {
  attemptId: string;
}

export class StatsController {
  constructor(private readonly deps: BackendDeps) {}

  async getOverview(
    request: FastifyRequest,
    reply: FastifyReply,
    query: StatsOverviewQueryInput,
  ): Promise<FastifyReply> {
    const accountId = requireAccountId(request.authAccountId);
    const days = Number(query.days ?? '100') as 14 | 100;

    if (!this.deps.studyStatsService) {
      throw new ApiError(
        'Stats service unavailable',
        503,
        'SERVICE_UNAVAILABLE',
      );
    }

    const result = await this.deps.studyStatsService.getOverview({
      accountId,
      days,
    });

    return reply.status(200).send(result);
  }

  async listRecords(
    request: FastifyRequest,
    reply: FastifyReply,
    query: ListRecordsQueryInput,
  ): Promise<FastifyReply> {
    const accountId = requireAccountId(request.authAccountId);

    if (!this.deps.studyRecordQueryService) {
      throw new ApiError(
        'Record query service unavailable',
        503,
        'SERVICE_UNAVAILABLE',
      );
    }

    const result = await this.deps.studyRecordQueryService.listRecords({
      accountId,
      filter: query.filter,
      date: query.date,
      cursor: query.cursor,
      limit: query.limit,
    });

    return reply.status(200).send(result);
  }

  async getRecordDetail(
    request: FastifyRequest,
    reply: FastifyReply,
    params: RecordDetailParamsInput,
  ): Promise<FastifyReply> {
    const accountId = requireAccountId(request.authAccountId);

    if (!this.deps.studyRecordQueryService) {
      throw new ApiError(
        'Record query service unavailable',
        503,
        'SERVICE_UNAVAILABLE',
      );
    }

    const result = await this.deps.studyRecordQueryService.getRecordDetail({
      accountId,
      attemptId: params.attemptId,
    });

    return reply.status(200).send(result);
  }
}
