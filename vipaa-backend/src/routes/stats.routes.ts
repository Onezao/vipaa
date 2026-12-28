/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type {
  AuthPreHandler,
  BackendDeps,
} from '../composition/backend.composition.js';
import { StatsController } from '../controllers/StatsController.js';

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

export function registerStatsRoutes(
  app: FastifyInstance,
  deps: BackendDeps,
  authGuard: AuthPreHandler,
): void {
  const controller = new StatsController(deps);

  app.get(
    '/api/vipaa/v1/stats/overview',
    { preHandler: authGuard },
    async (request, reply) => {
      const query = statsOverviewQuerySchema.parse(request.query);
      return controller.getOverview(request, reply, query);
    },
  );

  app.get(
    '/api/vipaa/v1/records',
    { preHandler: authGuard },
    async (request, reply) => {
      const query = listRecordsQuerySchema.parse(request.query);
      return controller.listRecords(request, reply, query);
    },
  );

  app.get(
    '/api/vipaa/v1/records/:attemptId',
    { preHandler: authGuard },
    async (request, reply) => {
      const params = recordDetailParamsSchema.parse(request.params);
      return controller.getRecordDetail(request, reply, params);
    },
  );
}
