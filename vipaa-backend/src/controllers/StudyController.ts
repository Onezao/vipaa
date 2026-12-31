/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyReply, FastifyRequest } from 'fastify';
import { ApiError } from '@topeetop/shared-core';
import type { BackendDeps } from '../composition/backend.composition.js';
import { requireAccountId } from '../middlewares/auth.middleware.js';

export interface StudyTaskIdParamsInput {
  taskId: string;
}

export interface DeferTailInput {
  task_group_id: string;
}

export interface HeartbeatInput {
  batch_id: string;
  study_date: string;
  delta_sec: number;
}

export interface StudySettingsInput {
  daily_new_limit: number;
  daily_review_limit: number;
  fuzzy_pinyin_enabled?: boolean;
}

export class StudyController {
  constructor(private readonly deps: BackendDeps) {}

  async getTodayQueue(
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<FastifyReply> {
    const accountId = requireAccountId(request.authAccountId);

    if (!this.deps.studyQueueService) {
      throw new ApiError(
        'Study queue service unavailable',
        503,
        'SERVICE_UNAVAILABLE',
      );
    }

    const result = await this.deps.studyQueueService.buildTodayQueue({
      accountId,
    });

    return reply.status(200).send(result);
  }

  async getTaskDetail(
    request: FastifyRequest,
    reply: FastifyReply,
    params: StudyTaskIdParamsInput,
  ): Promise<FastifyReply> {
    const accountId = requireAccountId(request.authAccountId);

    if (!this.deps.loadStudyTaskDetail) {
      throw new ApiError(
        'Study task detail service unavailable',
        503,
        'SERVICE_UNAVAILABLE',
      );
    }

    const result = await this.deps.loadStudyTaskDetail({
      accountId,
      taskId: params.taskId,
    });

    return reply.status(200).send(result);
  }

  async deferTail(
    request: FastifyRequest,
    reply: FastifyReply,
    params: StudyTaskIdParamsInput,
    body: DeferTailInput,
  ): Promise<FastifyReply> {
    const accountId = requireAccountId(request.authAccountId);

    if (!this.deps.taskProgressService) {
      throw new ApiError(
        'Task progress service unavailable',
        503,
        'SERVICE_UNAVAILABLE',
      );
    }

    const result = await this.deps.taskProgressService.deferToTail({
      accountId,
      taskId: params.taskId,
      taskGroupId: body.task_group_id,
    });

    return reply.status(200).send(result);
  }

  async requestExtraBatch(
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<FastifyReply> {
    const accountId = requireAccountId(request.authAccountId);

    if (!this.deps.studyQueueService) {
      throw new ApiError(
        'Study queue service unavailable',
        503,
        'SERVICE_UNAVAILABLE',
      );
    }

    const result = await this.deps.studyQueueService.requestExtraBatch({
      accountId,
    });

    return reply.status(200).send(result);
  }

  async restartReview(
    request: FastifyRequest,
    reply: FastifyReply,
    params: StudyTaskIdParamsInput,
  ): Promise<FastifyReply> {
    const accountId = requireAccountId(request.authAccountId);

    if (!this.deps.taskProgressService) {
      throw new ApiError(
        'Task progress service unavailable',
        503,
        'SERVICE_UNAVAILABLE',
      );
    }

    const result = await this.deps.taskProgressService.restartReview({
      accountId,
      taskId: params.taskId,
    });

    return reply.status(200).send(result);
  }

  async recordHeartbeat(
    request: FastifyRequest,
    reply: FastifyReply,
    body: HeartbeatInput,
  ): Promise<FastifyReply> {
    const accountId = requireAccountId(request.authAccountId);

    if (!this.deps.studyHeartbeatService) {
      throw new ApiError(
        'Study heartbeat service unavailable',
        503,
        'SERVICE_UNAVAILABLE',
      );
    }

    const result = await this.deps.studyHeartbeatService.recordHeartbeat({
      accountId,
      batchId: body.batch_id,
      studyDate: body.study_date,
      deltaSec: body.delta_sec,
    });

    return reply.status(200).send(result);
  }

  async updateStudySettings(
    request: FastifyRequest,
    reply: FastifyReply,
    body: StudySettingsInput,
  ): Promise<FastifyReply> {
    const accountId = requireAccountId(request.authAccountId);

    if (!this.deps.studyQueueService) {
      throw new ApiError(
        'Study queue service unavailable',
        503,
        'SERVICE_UNAVAILABLE',
      );
    }

    const result = await this.deps.studyQueueService.updateStudySettings({
      accountId,
      dailyNewLimit: body.daily_new_limit,
      dailyReviewLimit: body.daily_review_limit,
      ...(body.fuzzy_pinyin_enabled !== undefined
        ? { fuzzyPinyinEnabled: body.fuzzy_pinyin_enabled }
        : {}),
    });

    return reply.status(200).send(result);
  }
}
