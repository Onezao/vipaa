/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type {
  AuthPreHandler,
  BackendDeps,
} from '../composition/backend.composition.js';
import { GradingController } from '../controllers/GradingController.js';

const commonGradingFields = {
  task_id: z.string().min(1).max(12),
  step_id: z.string().min(1).max(64),
  practice_mode: z.enum(['PLANNED', 'FREE']),
  locale: z.enum(['zh-CN', 'en-US']),
  idempotency_key: z.string().min(1).max(64),
};

const reciteCheckBodySchema = z
  .object({
    ...commonGradingFields,
    media_key: z.string().min(1).max(512),
  })
  .strict();

const visionCheckBodySchema = z
  .object({
    ...commonGradingFields,
    media_keys: z.array(z.string().min(1).max(512)).min(1).max(3),
  })
  .strict();

export function registerGradingRoutes(
  app: FastifyInstance,
  deps: BackendDeps,
  authGuard: AuthPreHandler,
): void {
  const controller = new GradingController(deps);

  app.post(
    '/api/vipaa/v1/recite/check',
    { preHandler: authGuard },
    async (request, reply) => {
      const body = reciteCheckBodySchema.parse(request.body);
      return controller.reciteCheck(request, reply, body);
    },
  );

  app.post(
    '/api/vipaa/v1/vision/dictation/check',
    { preHandler: authGuard },
    async (request, reply) => {
      const body = visionCheckBodySchema.parse(request.body);
      return controller.visionDictationCheck(request, reply, body);
    },
  );

  app.post(
    '/api/vipaa/v1/vision/blanks/check',
    { preHandler: authGuard },
    async (request, reply) => {
      const body = visionCheckBodySchema.parse(request.body);
      return controller.visionBlanksCheck(request, reply, body);
    },
  );
}
