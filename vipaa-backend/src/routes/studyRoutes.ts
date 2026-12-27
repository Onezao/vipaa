/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyInstance } from 'fastify';
import { ApiError } from '@topeetop/shared-core';
import { z } from 'zod';
import type { AuthPreHandler, BackendDeps } from '../types/deps.js';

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

function requireAccountId(authAccountId: string | undefined): string {
  if (!authAccountId) {
    throw new ApiError('Authentication required', 401, 'UNAUTHORIZED');
  }
  return authAccountId;
}

export function registerStudyRoutes(
  app: FastifyInstance,
  deps: BackendDeps,
  authGuard: AuthPreHandler,
): void {
  app.get(
    '/api/v1/study/today-queue',
    { preHandler: authGuard },
    async (request, reply) => {
      const accountId = requireAccountId(request.authAccountId);

      if (!deps.studyQueueService) {
        throw new ApiError(
          'Study queue service unavailable',
          503,
          'SERVICE_UNAVAILABLE',
        );
      }

      const result = await deps.studyQueueService.buildTodayQueue({
        accountId,
      });

      return reply.status(200).send(result);
    },
  );

  app.post(
    '/api/v1/study/tasks/:taskId/defer-tail',
    { preHandler: authGuard },
    async (request, reply) => {
      const accountId = requireAccountId(request.authAccountId);
      const params = taskIdParamsSchema.parse(request.params);
      const body = deferTailBodySchema.parse(request.body);

      if (!deps.taskProgressService) {
        throw new ApiError(
          'Task progress service unavailable',
          503,
          'SERVICE_UNAVAILABLE',
        );
      }

      const result = await deps.taskProgressService.deferToTail({
        accountId,
        taskId: params.taskId,
        taskGroupId: body.task_group_id,
      });

      return reply.status(200).send(result);
    },
  );

  app.post(
    '/api/v1/study/queue/extra-batch',
    { preHandler: authGuard },
    async (request, reply) => {
      const accountId = requireAccountId(request.authAccountId);

      if (!deps.studyQueueService) {
        throw new ApiError(
          'Study queue service unavailable',
          503,
          'SERVICE_UNAVAILABLE',
        );
      }

      const result = await deps.studyQueueService.requestExtraBatch({
        accountId,
      });

      return reply.status(200).send(result);
    },
  );

  app.post(
    '/api/v1/study/tasks/:taskId/restart-review',
    { preHandler: authGuard },
    async (request, reply) => {
      const accountId = requireAccountId(request.authAccountId);
      const params = taskIdParamsSchema.parse(request.params);

      if (!deps.taskProgressService) {
        throw new ApiError(
          'Task progress service unavailable',
          503,
          'SERVICE_UNAVAILABLE',
        );
      }

      const result = await deps.taskProgressService.restartReview({
        accountId,
        taskId: params.taskId,
      });

      return reply.status(200).send(result);
    },
  );

  app.post(
    '/api/v1/study/heartbeat',
    { preHandler: authGuard },
    async (request, reply) => {
      const accountId = requireAccountId(request.authAccountId);
      const body = heartbeatBodySchema.parse(request.body);

      if (!deps.studyHeartbeatService) {
        throw new ApiError(
          'Study heartbeat service unavailable',
          503,
          'SERVICE_UNAVAILABLE',
        );
      }

      const result = await deps.studyHeartbeatService.recordHeartbeat({
        accountId,
        batchId: body.batch_id,
        studyDate: body.study_date,
        deltaSec: body.delta_sec,
      });

      return reply.status(200).send(result);
    },
  );

  app.patch(
    '/api/v1/me/study-settings',
    { preHandler: authGuard },
    async (request, reply) => {
      const accountId = requireAccountId(request.authAccountId);
      const body = studySettingsBodySchema.parse(request.body);

      if (!deps.studyQueueService) {
        throw new ApiError(
          'Study queue service unavailable',
          503,
          'SERVICE_UNAVAILABLE',
        );
      }

      const result = await deps.studyQueueService.updateStudySettings({
        accountId,
        dailyNewLimit: body.daily_new_limit,
        dailyReviewLimit: body.daily_review_limit,
        ...(body.fuzzy_pinyin_enabled !== undefined
          ? { fuzzyPinyinEnabled: body.fuzzy_pinyin_enabled }
          : {}),
      });

      return reply.status(200).send(result);
    },
  );
}
