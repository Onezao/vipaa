/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyInstance } from 'fastify';
import { ApiError } from '@topeetop/shared-core';
import { z } from 'zod';
import type { AuthPreHandler, BackendDeps } from '../types/deps.js';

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

function requireAccountId(authAccountId: string | undefined): string {
  if (!authAccountId) {
    throw new ApiError('Authentication required', 401, 'UNAUTHORIZED');
  }
  return authAccountId;
}

export function registerAttemptRoutes(
  app: FastifyInstance,
  deps: BackendDeps,
  authGuard: AuthPreHandler,
): void {
  app.post(
    '/api/v1/attempts/:attemptId/manual-override',
    { preHandler: authGuard },
    async (request, reply) => {
      const accountId = requireAccountId(request.authAccountId);
      const params = attemptIdParamsSchema.parse(request.params);
      const body = manualOverrideBodySchema.parse(request.body);

      if (!deps.gradingOrchestratorService) {
        throw new ApiError(
          'Grading service unavailable',
          503,
          'SERVICE_UNAVAILABLE',
        );
      }

      const result =
        await deps.gradingOrchestratorService.applyManualOverride({
          accountId,
          attemptId: params.attemptId,
          reason: body.reason,
        });

      return reply.status(200).send(result);
    },
  );

  app.post(
    '/api/v1/attempts/self-check',
    { preHandler: authGuard },
    async (request, reply) => {
      const accountId = requireAccountId(request.authAccountId);
      const body = selfCheckBodySchema.parse(request.body);

      if (!deps.gradingOrchestratorService) {
        throw new ApiError(
          'Grading service unavailable',
          503,
          'SERVICE_UNAVAILABLE',
        );
      }

      const result = await deps.gradingOrchestratorService.submitSelfCheck({
        accountId,
        taskGroupId: body.task_group_id,
        taskId: body.task_id,
        stepId: body.step_id,
        capabilityKey: body.capability_key,
        practiceMode: body.practice_mode,
        idempotencyKey: body.idempotency_key,
        taskContentSnapshot: body.task_content_snapshot,
      });

      return reply.status(200).send(result);
    },
  );
}
