/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyReply, FastifyRequest } from 'fastify';
import { ApiError } from '@topeetop/shared-core';
import type { CapabilityKey, PracticeMode } from '@topeetop/vipaa-core';
import type { BackendDeps } from '../composition/backend.composition.js';
import { requireAccountId } from '../middlewares/auth.middleware.js';

export interface AttemptIdParamsInput {
  attemptId: string;
}

export interface ManualOverrideInput {
  reason: string;
}

export interface SelfCheckInput {
  task_group_id: string;
  task_id: string;
  step_id: string;
  capability_key: CapabilityKey;
  practice_mode: PracticeMode;
  idempotency_key: string;
  task_content_snapshot: Record<string, unknown>;
}

export class AttemptController {
  constructor(private readonly deps: BackendDeps) {}

  async manualOverride(
    request: FastifyRequest,
    reply: FastifyReply,
    params: AttemptIdParamsInput,
    body: ManualOverrideInput,
  ): Promise<FastifyReply> {
    const accountId = requireAccountId(request.authAccountId);

    if (!this.deps.gradingOrchestratorService) {
      throw new ApiError(
        'Grading service unavailable',
        503,
        'SERVICE_UNAVAILABLE',
      );
    }

    const result =
      await this.deps.gradingOrchestratorService.applyManualOverride({
        accountId,
        attemptId: params.attemptId,
        reason: body.reason,
      });

    return reply.status(200).send(result);
  }

  async selfCheck(
    request: FastifyRequest,
    reply: FastifyReply,
    body: SelfCheckInput,
  ): Promise<FastifyReply> {
    const accountId = requireAccountId(request.authAccountId);

    if (!this.deps.gradingOrchestratorService) {
      throw new ApiError(
        'Grading service unavailable',
        503,
        'SERVICE_UNAVAILABLE',
      );
    }

    const result = await this.deps.gradingOrchestratorService.submitSelfCheck({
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
  }
}
