/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyInstance } from 'fastify';
import { ApiError } from '@topeetop/shared-core';
import { z } from 'zod';
import type { AuthPreHandler, BackendDeps } from '../types/deps.js';

const statsOverviewQuerySchema = z.object({
  days: z.enum(['14', '100']).optional(),
});

const listRecordsQuerySchema = z.object({
  filter: z
    .enum([
      'ALL',
      'MISTAKES_DEDUPED',
      'FAILED_OR_MISTAKES',
      'MANUAL_PASSED',
      'SELF_CHECKED',
    ])
    .optional(),
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(20).optional(),
});

const recordDetailParamsSchema = z.object({
  attemptId: z.string().min(1).max(12),
});

function requireAccountId(authAccountId: string | undefined): string {
  if (!authAccountId) {
    throw new ApiError('Authentication required', 401, 'UNAUTHORIZED');
  }
  return authAccountId;
}

export function registerStatsRoutes(
  app: FastifyInstance,
  deps: BackendDeps,
  authGuard: AuthPreHandler,
): void {
  app.get(
    '/api/v1/stats/overview',
    { preHandler: authGuard },
    async (request, reply) => {
      const accountId = requireAccountId(request.authAccountId);
      const query = statsOverviewQuerySchema.parse(request.query);
      const days = Number(query.days ?? '100') as 14 | 100;

      if (!deps.studyStatsService) {
        throw new ApiError(
          'Stats service unavailable',
          503,
          'SERVICE_UNAVAILABLE',
        );
      }

      const result = await deps.studyStatsService.getOverview({
        accountId,
        days,
      });

      return reply.status(200).send(result);
    },
  );

  app.get(
    '/api/v1/records',
    { preHandler: authGuard },
    async (request, reply) => {
      const accountId = requireAccountId(request.authAccountId);
      const query = listRecordsQuerySchema.parse(request.query);

      if (!deps.studyRecordQueryService) {
        throw new ApiError(
          'Record query service unavailable',
          503,
          'SERVICE_UNAVAILABLE',
        );
      }

      const result = await deps.studyRecordQueryService.listRecords({
        accountId,
        filter: query.filter,
        date: query.date,
        cursor: query.cursor,
        limit: query.limit,
      });

      return reply.status(200).send(result);
    },
  );

  app.get(
    '/api/v1/records/:attemptId',
    { preHandler: authGuard },
    async (request, reply) => {
      const accountId = requireAccountId(request.authAccountId);
      const params = recordDetailParamsSchema.parse(request.params);

      if (!deps.studyRecordQueryService) {
        throw new ApiError(
          'Record query service unavailable',
          503,
          'SERVICE_UNAVAILABLE',
        );
      }

      const result = await deps.studyRecordQueryService.getRecordDetail({
        accountId,
        attemptId: params.attemptId,
      });

      return reply.status(200).send(result);
    },
  );
}
