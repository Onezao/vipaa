/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type {
  AuthPreHandler,
  BackendDeps,
} from '../composition/backend.composition.js';
import { StudyController } from '../controllers/StudyController.js';

const taskIdParamsSchema = z.object({
  taskId: z.string().min(1).max(12),
});

const deferTailBodySchema = z.object({
  task_group_id: z.string().min(1).max(12),
});

const heartbeatBodySchema = z.object({
  batch_id: z.string().min(1).max(64),
  study_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  delta_sec: z.number().int().min(1).max(90),
});

const studySettingsBodySchema = z.object({
  daily_new_limit: z.number().int().min(1).max(30),
  daily_review_limit: z.number().int().min(5).max(100),
  fuzzy_pinyin_enabled: z.boolean().optional(),
});

export function registerStudyRoutes(
  app: FastifyInstance,
  deps: BackendDeps,
  authGuard: AuthPreHandler,
): void {
  const controller = new StudyController(deps);

  app.get(
    '/api/vipaa/v1/study/today-queue',
    { preHandler: authGuard },
    async (request, reply) => {
      return controller.getTodayQueue(request, reply);
    },
  );

  app.get(
    '/api/vipaa/v1/study/tasks/:taskId',
    { preHandler: authGuard },
    async (request, reply) => {
      const params = taskIdParamsSchema.parse(request.params);
      return controller.getTaskDetail(request, reply, params);
    },
  );

  app.post(
    '/api/vipaa/v1/study/tasks/:taskId/defer-tail',
    { preHandler: authGuard },
    async (request, reply) => {
      const params = taskIdParamsSchema.parse(request.params);
      const body = deferTailBodySchema.parse(request.body);
      return controller.deferTail(request, reply, params, body);
    },
  );

  app.post(
    '/api/vipaa/v1/study/queue/extra-batch',
    { preHandler: authGuard },
    async (request, reply) => {
      return controller.requestExtraBatch(request, reply);
    },
  );

  app.post(
    '/api/vipaa/v1/study/tasks/:taskId/restart-review',
    { preHandler: authGuard },
    async (request, reply) => {
      const params = taskIdParamsSchema.parse(request.params);
      return controller.restartReview(request, reply, params);
    },
  );

  app.post(
    '/api/vipaa/v1/study/heartbeat',
    { preHandler: authGuard },
    async (request, reply) => {
      const body = heartbeatBodySchema.parse(request.body);
      return controller.recordHeartbeat(request, reply, body);
    },
  );

  app.patch(
    '/api/vipaa/v1/me/study-settings',
    { preHandler: authGuard },
    async (request, reply) => {
      const body = studySettingsBodySchema.parse(request.body);
      return controller.updateStudySettings(request, reply, body);
    },
  );
}
