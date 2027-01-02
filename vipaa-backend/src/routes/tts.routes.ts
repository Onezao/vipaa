/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type {
  AuthPreHandler,
  BackendDeps,
} from '../composition/backend.composition.js';
import { TtsController } from '../controllers/TtsController.js';

const listVoicesQuerySchema = z.object({
  locale: z.enum(['zh-CN', 'en-US']),
});

const groupIdParamsSchema = z.object({
  groupId: z.string().min(1).max(12),
});

const taskStepParamsSchema = z.object({
  taskId: z.string().min(1).max(12),
  stepId: z.string().min(1).max(12),
});

const generateTtsBodySchema = z
  .object({
    voice_code: z.string().min(1).max(64).optional(),
  })
  .strict()
  .optional()
  .default({});

export function registerTtsRoutes(
  app: FastifyInstance,
  deps: BackendDeps,
  authGuard: AuthPreHandler,
): void {
  const controller = new TtsController(deps);

  app.get(
    '/api/vipaa/v1/tts/voices',
    { preHandler: authGuard },
    async (request, reply) => {
      const query = listVoicesQuerySchema.parse(request.query);
      return controller.listVoices(request, reply, query);
    },
  );

  app.get(
    '/api/vipaa/v1/creator/task-groups/:groupId/tasks/tts-status',
    { preHandler: authGuard },
    async (request, reply) => {
      const params = groupIdParamsSchema.parse(request.params);
      return controller.listGroupTasksTtsStatus(request, reply, params);
    },
  );

  app.post(
    '/api/vipaa/v1/creator/tasks/:taskId/steps/:stepId/tts/generate',
    { preHandler: authGuard },
    async (request, reply) => {
      const params = taskStepParamsSchema.parse(request.params);
      const body = generateTtsBodySchema.parse(request.body ?? {});
      return controller.generateTaskStepAudio(request, reply, params, body);
    },
  );

  app.get(
    '/api/vipaa/v1/tasks/:taskId/steps/:stepId/tts-url',
    { preHandler: authGuard },
    async (request, reply) => {
      const params = taskStepParamsSchema.parse(request.params);
      return controller.getTaskStepPlaybackUrl(request, reply, params);
    },
  );
}
