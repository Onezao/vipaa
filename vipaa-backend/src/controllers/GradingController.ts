/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyReply, FastifyRequest } from 'fastify';
import { ApiError } from '@topeetop/shared-core';
import type { CapabilityKey, LocaleCode, PracticeMode } from '@topeetop/vipaa-core';
import type { BackendDeps } from '../composition/backend.composition.js';
import { requireAccountId } from '../middlewares/auth.middleware.js';

export interface ReciteCheckInput {
  task_id: string;
  step_id: string;
  practice_mode: PracticeMode;
  locale: LocaleCode;
  idempotency_key: string;
  media_key: string;
}

export interface VisionCheckInput {
  task_id: string;
  step_id: string;
  practice_mode: PracticeMode;
  locale: LocaleCode;
  idempotency_key: string;
  media_keys: string[];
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

export class GradingController {
  constructor(private readonly deps: BackendDeps) {}

  private async submit(
    input: NormalizedGradingRequest,
    reply: FastifyReply,
  ): Promise<FastifyReply> {
    if (
      !this.deps.loadGradingStepContext ||
      !this.deps.gradingOrchestratorService
    ) {
      throw new ApiError(
        'Grading service unavailable',
        503,
        'SERVICE_UNAVAILABLE',
      );
    }

    const context = await this.deps.loadGradingStepContext({
      accountId: input.accountId,
      taskId: input.taskId,
      stepId: input.stepId,
    });

    const result = await this.deps.gradingOrchestratorService.submitGrading({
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
      fuzzyPinyinEnabled: context.fuzzyPinyinEnabled,
      mediaKeys: input.mediaKeys,
    });

    return reply.status(result.httpStatus).send(result.body);
  }

  async reciteCheck(
    request: FastifyRequest,
    reply: FastifyReply,
    body: ReciteCheckInput,
  ): Promise<FastifyReply> {
    const accountId = requireAccountId(request.authAccountId);

    return this.submit(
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
  }

  async visionDictationCheck(
    request: FastifyRequest,
    reply: FastifyReply,
    body: VisionCheckInput,
  ): Promise<FastifyReply> {
    const accountId = requireAccountId(request.authAccountId);

    return this.submit(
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
  }

  async visionBlanksCheck(
    request: FastifyRequest,
    reply: FastifyReply,
    body: VisionCheckInput,
  ): Promise<FastifyReply> {
    const accountId = requireAccountId(request.authAccountId);

    return this.submit(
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
  }
}
