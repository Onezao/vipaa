/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyReply, FastifyRequest } from 'fastify';
import { ApiError } from '@topeetop/shared-core';
import type { CapabilityKey, SubjectCode } from '@topeetop/vipaa-core';
import type { BackendDeps } from '../composition/backend.composition.js';
import { requireAccountId } from '../middlewares/auth.middleware.js';

export type TaskCategory = 'SPACED_REPETITION' | 'ONE_TIME';
export type TaskVisibility = 'PRIVATE' | 'PUBLIC';

export interface TaskInputItem {
  title: string;
  estimated_duration_sec?: number | null;
  capability_key?: CapabilityKey;
  payload: Record<string, unknown>;
  polyphone_overrides?: Record<string, string>;
}

export interface CreateTaskGroupInput {
  title: string;
  category: TaskCategory;
  sub_category?: string | null;
  subject: SubjectCode;
  group_type?: string | null;
  visibility?: TaskVisibility;
  min_review_rounds?: number;
  publish_immediately?: boolean;
  tasks?: TaskInputItem[];
}

export interface UpdateTaskGroupMetaInput {
  title?: string;
  subject?: SubjectCode;
  min_review_rounds?: number;
}

export interface BatchAppendTasksInput {
  tasks: TaskInputItem[];
  dry_run?: boolean;
}

export interface HotUpdateTaskInput {
  step_id: string;
  title: string;
  payload: Record<string, unknown>;
  estimated_duration_sec?: number | null;
  polyphone_overrides?: Record<string, string>;
  confirm_large_diff?: boolean;
  category?: TaskCategory;
  sub_category?: string | null;
  group_type?: string | null;
}

export interface ReorderTasksInput {
  task_ids: string[];
}

export interface GenerateCodeInput {
  code_type: 'SINGLE_USE' | 'LIMITED_SHARED';
  max_uses?: number;
  expires_at?: string | null;
}

export interface GroupIdParamsInput {
  groupId: string;
}

export interface GroupTaskParamsInput {
  groupId: string;
  taskId: string;
}

export interface GroupCodeParamsInput {
  groupId: string;
  codeId: string;
}

function mapTaskInputItem(item: TaskInputItem) {
  return {
    title: item.title,
    ...(item.estimated_duration_sec !== undefined
      ? { estimatedDurationSec: item.estimated_duration_sec }
      : {}),
    ...(item.capability_key !== undefined
      ? { capabilityKey: item.capability_key }
      : {}),
    payload: item.payload,
    ...(item.polyphone_overrides !== undefined
      ? { polyphoneOverrides: item.polyphone_overrides }
      : {}),
  };
}

export class ContentController {
  constructor(private readonly deps: BackendDeps) {}

  async listTaskGroups(
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<FastifyReply> {
    const accountId = requireAccountId(request.authAccountId);

    if (!this.deps.taskGroupService) {
      throw new ApiError(
        'Task group service unavailable',
        503,
        'SERVICE_UNAVAILABLE',
      );
    }

    const groups =
      await this.deps.taskGroupService.listManagedGroups(accountId);

    return reply.status(200).send({ groups });
  }

  async createTaskGroup(
    request: FastifyRequest,
    reply: FastifyReply,
    body: CreateTaskGroupInput,
  ): Promise<FastifyReply> {
    const accountId = requireAccountId(request.authAccountId);

    if (!this.deps.taskGroupService) {
      throw new ApiError(
        'Task group service unavailable',
        503,
        'SERVICE_UNAVAILABLE',
      );
    }

    const result = await this.deps.taskGroupService.createTaskGroup({
      creatorAccountId: accountId,
      title: body.title,
      category: body.category,
      ...(body.sub_category !== undefined
        ? { subCategory: body.sub_category }
        : {}),
      subject: body.subject,
      ...(body.group_type !== undefined ? { groupType: body.group_type } : {}),
      ...(body.visibility !== undefined ? { visibility: body.visibility } : {}),
      ...(body.min_review_rounds !== undefined
        ? { minReviewRounds: body.min_review_rounds }
        : {}),
      ...(body.publish_immediately !== undefined
        ? { publishImmediately: body.publish_immediately }
        : {}),
      ...(body.tasks !== undefined
        ? { tasks: body.tasks.map(mapTaskInputItem) }
        : {}),
    });

    return reply.status(201).send(result);
  }

  async updateTaskGroupMeta(
    request: FastifyRequest,
    reply: FastifyReply,
    params: GroupIdParamsInput,
    body: UpdateTaskGroupMetaInput,
  ): Promise<FastifyReply> {
    const accountId = requireAccountId(request.authAccountId);

    if (!this.deps.taskGroupService) {
      throw new ApiError(
        'Task group service unavailable',
        503,
        'SERVICE_UNAVAILABLE',
      );
    }

    const result = await this.deps.taskGroupService.updateTaskGroupMeta({
      creatorAccountId: accountId,
      taskGroupId: params.groupId,
      ...(body.title !== undefined ? { title: body.title } : {}),
      ...(body.subject !== undefined ? { subject: body.subject } : {}),
      ...(body.min_review_rounds !== undefined
        ? { minReviewRounds: body.min_review_rounds }
        : {}),
    });

    return reply.status(200).send(result);
  }

  async listGroupTasks(
    request: FastifyRequest,
    reply: FastifyReply,
    params: GroupIdParamsInput,
  ): Promise<FastifyReply> {
    const accountId = requireAccountId(request.authAccountId);

    if (this.deps.taskAudioService) {
      const result =
        await this.deps.taskAudioService.listCreatorGroupTasksWithAudio(
          accountId,
          params.groupId,
        );
      return reply.status(200).send(result);
    }

    if (!this.deps.taskGroupService) {
      throw new ApiError(
        'Task group service unavailable',
        503,
        'SERVICE_UNAVAILABLE',
      );
    }

    const result = await this.deps.taskGroupService.listGroupTasks(
      accountId,
      params.groupId,
    );

    return reply.status(200).send(result);
  }

  async publishTaskGroup(
    request: FastifyRequest,
    reply: FastifyReply,
    params: GroupIdParamsInput,
  ): Promise<FastifyReply> {
    const accountId = requireAccountId(request.authAccountId);

    if (!this.deps.taskGroupService) {
      throw new ApiError(
        'Task group service unavailable',
        503,
        'SERVICE_UNAVAILABLE',
      );
    }

    const result = await this.deps.taskGroupService.publishTaskGroup({
      creatorAccountId: accountId,
      taskGroupId: params.groupId,
    });

    return reply.status(200).send(result);
  }

  async takedownTaskGroup(
    request: FastifyRequest,
    reply: FastifyReply,
    params: GroupIdParamsInput,
  ): Promise<FastifyReply> {
    const accountId = requireAccountId(request.authAccountId);

    if (!this.deps.taskGroupService) {
      throw new ApiError(
        'Task group service unavailable',
        503,
        'SERVICE_UNAVAILABLE',
      );
    }

    const result = await this.deps.taskGroupService.takedownTaskGroup({
      creatorAccountId: accountId,
      taskGroupId: params.groupId,
    });

    return reply.status(200).send(result);
  }

  async republishTaskGroup(
    request: FastifyRequest,
    reply: FastifyReply,
    params: GroupIdParamsInput,
  ): Promise<FastifyReply> {
    const accountId = requireAccountId(request.authAccountId);

    if (!this.deps.taskGroupService) {
      throw new ApiError(
        'Task group service unavailable',
        503,
        'SERVICE_UNAVAILABLE',
      );
    }

    const result = await this.deps.taskGroupService.republishTaskGroup({
      creatorAccountId: accountId,
      taskGroupId: params.groupId,
    });

    return reply.status(200).send(result);
  }

  async deleteTaskGroup(
    request: FastifyRequest,
    reply: FastifyReply,
    params: GroupIdParamsInput,
  ): Promise<FastifyReply> {
    const accountId = requireAccountId(request.authAccountId);

    if (!this.deps.taskGroupService) {
      throw new ApiError(
        'Task group service unavailable',
        503,
        'SERVICE_UNAVAILABLE',
      );
    }

    const result = await this.deps.taskGroupService.deleteTaskGroup({
      creatorAccountId: accountId,
      taskGroupId: params.groupId,
    });

    return reply.status(200).send(result);
  }

  async batchAppendTasks(
    request: FastifyRequest,
    reply: FastifyReply,
    params: GroupIdParamsInput,
    body: BatchAppendTasksInput,
  ): Promise<FastifyReply> {
    const accountId = requireAccountId(request.authAccountId);

    if (!this.deps.taskGroupService) {
      throw new ApiError(
        'Task group service unavailable',
        503,
        'SERVICE_UNAVAILABLE',
      );
    }

    const result = await this.deps.taskGroupService.batchAppendTasks({
      creatorAccountId: accountId,
      taskGroupId: params.groupId,
      tasks: body.tasks.map(mapTaskInputItem),
      ...(body.dry_run !== undefined ? { dryRun: body.dry_run } : {}),
    });

    return reply.status(200).send(result);
  }

  async hotUpdateTask(
    request: FastifyRequest,
    reply: FastifyReply,
    params: GroupTaskParamsInput,
    body: HotUpdateTaskInput,
  ): Promise<FastifyReply> {
    const accountId = requireAccountId(request.authAccountId);

    if (!this.deps.taskGroupService) {
      throw new ApiError(
        'Task group service unavailable',
        503,
        'SERVICE_UNAVAILABLE',
      );
    }

    const result = await this.deps.taskGroupService.hotUpdateTask({
      creatorAccountId: accountId,
      taskGroupId: params.groupId,
      taskId: params.taskId,
      stepId: body.step_id,
      title: body.title,
      payload: body.payload,
      ...(body.estimated_duration_sec !== undefined
        ? { estimatedDurationSec: body.estimated_duration_sec }
        : {}),
      ...(body.polyphone_overrides !== undefined
        ? { polyphoneOverrides: body.polyphone_overrides }
        : {}),
      ...(body.confirm_large_diff !== undefined
        ? { confirmLargeDiff: body.confirm_large_diff }
        : {}),
      ...(body.category !== undefined ? { category: body.category } : {}),
      ...(body.sub_category !== undefined
        ? { subCategory: body.sub_category }
        : {}),
      ...(body.group_type !== undefined ? { groupType: body.group_type } : {}),
    });

    return reply.status(200).send(result);
  }

  async reorderTasks(
    request: FastifyRequest,
    reply: FastifyReply,
    params: GroupIdParamsInput,
    body: ReorderTasksInput,
  ): Promise<FastifyReply> {
    const accountId = requireAccountId(request.authAccountId);

    if (!this.deps.taskGroupService) {
      throw new ApiError(
        'Task group service unavailable',
        503,
        'SERVICE_UNAVAILABLE',
      );
    }

    const result = await this.deps.taskGroupService.reorderTasks({
      creatorAccountId: accountId,
      taskGroupId: params.groupId,
      taskIds: body.task_ids,
    });

    return reply.status(200).send(result);
  }

  async removeTask(
    request: FastifyRequest,
    reply: FastifyReply,
    params: GroupTaskParamsInput,
  ): Promise<FastifyReply> {
    const accountId = requireAccountId(request.authAccountId);

    if (!this.deps.taskGroupService) {
      throw new ApiError(
        'Task group service unavailable',
        503,
        'SERVICE_UNAVAILABLE',
      );
    }

    const result = await this.deps.taskGroupService.removeTask({
      creatorAccountId: accountId,
      taskGroupId: params.groupId,
      taskId: params.taskId,
    });

    return reply.status(200).send(result);
  }

  async listCodes(
    request: FastifyRequest,
    reply: FastifyReply,
    params: GroupIdParamsInput,
  ): Promise<FastifyReply> {
    const accountId = requireAccountId(request.authAccountId);

    if (!this.deps.subscriptionCodeService) {
      throw new ApiError(
        'Subscription code service unavailable',
        503,
        'SERVICE_UNAVAILABLE',
      );
    }

    const result = await this.deps.subscriptionCodeService.listCodes({
      creatorAccountId: accountId,
      taskGroupId: params.groupId,
    });

    return reply.status(200).send(result);
  }

  async generateCode(
    request: FastifyRequest,
    reply: FastifyReply,
    params: GroupIdParamsInput,
    body: GenerateCodeInput,
  ): Promise<FastifyReply> {
    const accountId = requireAccountId(request.authAccountId);

    if (!this.deps.subscriptionCodeService) {
      throw new ApiError(
        'Subscription code service unavailable',
        503,
        'SERVICE_UNAVAILABLE',
      );
    }

    const result = await this.deps.subscriptionCodeService.generateCode({
      creatorAccountId: accountId,
      taskGroupId: params.groupId,
      codeType: body.code_type,
      ...(body.max_uses !== undefined ? { maxUses: body.max_uses } : {}),
      ...(body.expires_at !== undefined ? { expiresAt: body.expires_at } : {}),
    });

    return reply.status(201).send(result);
  }

  async revokeCode(
    request: FastifyRequest,
    reply: FastifyReply,
    params: GroupCodeParamsInput,
  ): Promise<FastifyReply> {
    const accountId = requireAccountId(request.authAccountId);

    if (!this.deps.subscriptionCodeService) {
      throw new ApiError(
        'Subscription code service unavailable',
        503,
        'SERVICE_UNAVAILABLE',
      );
    }

    const result = await this.deps.subscriptionCodeService.revokeCode({
      creatorAccountId: accountId,
      taskGroupId: params.groupId,
      codeId: params.codeId,
    });

    return reply.status(200).send(result);
  }
}
