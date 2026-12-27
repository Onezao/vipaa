/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyInstance, FastifyReply } from 'fastify';
import { ApiError } from '@topeetop/shared-core';
import type { CapabilityKey, LocaleCode, PracticeMode } from '@topeetop/vipaa-core';
import { z } from 'zod';
import type { AuthPreHandler, BackendDeps } from '../types/deps.js';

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

function requireAccountId(authAccountId: string | undefined): string {
  if (!authAccountId) {
    throw new ApiError('Authentication required', 401, 'UNAUTHORIZED');
  }
  return authAccountId;
}

interface NormalizedGradingRequest {
  accountId: string;
  taskId: string;
  stepId: string;
  capabilityKey: CapabilityKey;
  practiceMode: PracticeMode;
  locale: LocaleCode;
  idempotencyKey: string;
  mediaKeys: string[];
}

async function handleGradingSubmission(
  deps: BackendDeps,
  input: NormalizedGradingRequest,
  reply: FastifyReply,
): Promise<FastifyReply> {
  if (!deps.loadGradingStepContext || !deps.gradingOrchestratorService) {
    throw new ApiError(
      'Grading service unavailable',
      503,
      'SERVICE_UNAVAILABLE',
    );
  }

  const context = await deps.loadGradingStepContext({
    accountId: input.accountId,
    taskId: input.taskId,
    stepId: input.stepId,
  });

  const result = await deps.gradingOrchestratorService.submitGrading({
    accountId: input.accountId,
    taskGroupId: context.taskGroupId,
    taskId: context.taskId,
    stepId: context.stepId,
    capabilityKey: input.capabilityKey,
    practiceMode: input.practiceMode,
    locale: input.locale,
    idempotencyKey: input.idempotencyKey,
    stepPayload: context.stepPayload,
    taskContentSnapshot: context.taskContentSnapshot,
    mediaKeys: input.mediaKeys,
  });

  return reply.status(result.httpStatus).send(result.body);
}

export function registerGradingRoutes(
  app: FastifyInstance,
  deps: BackendDeps,
  authGuard: AuthPreHandler,
): void {
  app.post(
    '/api/v1/recite/check',
    { preHandler: authGuard },
    async (request, reply) => {
      const accountId = requireAccountId(request.authAccountId);
      const body = reciteCheckBodySchema.parse(request.body);

      return handleGradingSubmission(
        deps,
        {
          accountId,
          taskId: body.task_id,
          stepId: body.step_id,
          capabilityKey: 'voice_recite',
          practiceMode: body.practice_mode,
          locale: body.locale,
          idempotencyKey: body.idempotency_key,
          mediaKeys: [body.media_key],
        },
        reply,
      );
    },
  );

  app.post(
    '/api/v1/vision/dictation/check',
    { preHandler: authGuard },
    async (request, reply) => {
      const accountId = requireAccountId(request.authAccountId);
      const body = visionCheckBodySchema.parse(request.body);

      return handleGradingSubmission(
        deps,
        {
          accountId,
          taskId: body.task_id,
          stepId: body.step_id,
          capabilityKey: 'vision_dictation',
          practiceMode: body.practice_mode,
          locale: body.locale,
          idempotencyKey: body.idempotency_key,
          mediaKeys: body.media_keys,
        },
        reply,
      );
    },
  );

  app.post(
    '/api/v1/vision/blanks/check',
    { preHandler: authGuard },
    async (request, reply) => {
      const accountId = requireAccountId(request.authAccountId);
      const body = visionCheckBodySchema.parse(request.body);

      return handleGradingSubmission(
        deps,
        {
          accountId,
          taskId: body.task_id,
          stepId: body.step_id,
          capabilityKey: 'vision_blanks',
          practiceMode: body.practice_mode,
          locale: body.locale,
          idempotencyKey: body.idempotency_key,
          mediaKeys: body.media_keys,
        },
        reply,
      );
    },
  );
}
