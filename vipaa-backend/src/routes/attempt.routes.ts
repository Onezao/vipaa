/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type {
  AuthPreHandler,
  BackendDeps,
} from '../composition/backend.composition.js';
import { AttemptController } from '../controllers/AttemptController.js';

const attemptIdParamsSchema = z.object({
  attemptId: z.string().min(1).max(12),
});

const manualOverrideBodySchema = z.object({
  reason: z.string().min(1).max(32),
});

const selfCheckBodySchema = z.object({
  task_group_id: z.string().min(1).max(12),
  task_id: z.string().min(1).max(12),
  step_id: z.string().min(1).max(64),
  capability_key: z.enum(['voice_recite', 'vision_dictation', 'vision_blanks']),
  practice_mode: z.enum(['PLANNED', 'FREE']),
  idempotency_key: z.string().min(1).max(64),
  task_content_snapshot: z.record(z.unknown()),
});

export function registerAttemptRoutes(
  app: FastifyInstance,
  deps: BackendDeps,
  authGuard: AuthPreHandler,
): void {
  const controller = new AttemptController(deps);

  app.post(
    '/api/vipaa/v1/attempts/:attemptId/manual-override',
    { preHandler: authGuard },
    async (request, reply) => {
      const params = attemptIdParamsSchema.parse(request.params);
      const body = manualOverrideBodySchema.parse(request.body);
      return controller.manualOverride(request, reply, params, body);
    },
  );

  app.post(
    '/api/vipaa/v1/attempts/self-check',
    { preHandler: authGuard },
    async (request, reply) => {
      const body = selfCheckBodySchema.parse(request.body);
      return controller.selfCheck(request, reply, body);
    },
  );
}
