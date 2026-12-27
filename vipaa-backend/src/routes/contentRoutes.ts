/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyInstance } from 'fastify';
import { ApiError } from '@topeetop/shared-core';
import { z } from 'zod';
import type { AuthPreHandler, BackendDeps } from '../types/deps.js';

const groupIdParamsSchema = z.object({
  groupId: z.string().min(1).max(12),
});

const groupTaskParamsSchema = z.object({
  groupId: z.string().min(1).max(12),
  taskId: z.string().min(1).max(12),
});

const groupCodeParamsSchema = z.object({
  groupId: z.string().min(1).max(12),
  codeId: z.string().min(1).max(12),
});

const categorySchema = z.enum(['SPACED_REPETITION', 'ONE_TIME']);
const visibilitySchema = z.enum(['PRIVATE', 'PUBLIC']);
const capabilityKeySchema = z.enum([
  'voice_recite',
  'vision_dictation',
  'vision_blanks',
]);

const taskInputItemSchema = z.object({
  title: z.string().min(1).max(200),
  estimated_duration_sec: z.number().int().positive().nullable().optional(),
  capability_key: capabilityKeySchema.optional(),
  payload: z.record(z.unknown()),
  polyphone_overrides: z.record(z.string()).optional(),
});

const createTaskGroupBodySchema = z.object({
  title: z.string().min(1).max(120),
  category: categorySchema,
  sub_category: z.string().max(64).nullable().optional(),
  subject: z.string().max(64).nullable().optional(),
  group_type: z.string().max(64).nullable().optional(),
  visibility: visibilitySchema.optional(),
  min_review_rounds: z.number().int().min(1).max(5).optional(),
  publish_immediately: z.boolean().optional(),
  tasks: z.array(taskInputItemSchema).max(300).optional(),
});

const batchAppendBodySchema = z.object({
  tasks: z.array(taskInputItemSchema).min(1).max(300),
  dry_run: z.boolean().optional(),
});

const hotUpdateTaskBodySchema = z.object({
  step_id: z.string().min(1).max(64),
  title: z.string().min(1).max(200),
  payload: z.record(z.unknown()),
  estimated_duration_sec: z.number().int().positive().nullable().optional(),
  polyphone_overrides: z.record(z.string()).optional(),
  confirm_large_diff: z.boolean().optional(),
  category: categorySchema.optional(),
  sub_category: z.string().max(64).nullable().optional(),
  group_type: z.string().max(64).nullable().optional(),
});

const reorderTasksBodySchema = z.object({
  task_ids: z.array(z.string().min(1).max(12)),
});

const generateCodeBodySchema = z.object({
  code_type: z.enum(['SINGLE_USE', 'LIMITED_SHARED']),
  max_uses: z.number().int().min(1).max(1000).optional(),
  expires_at: z.string().datetime().nullable().optional(),
});

function requireAccountId(authAccountId: string | undefined): string {
  if (!authAccountId) {
    throw new ApiError('Authentication required', 401, 'UNAUTHORIZED');
  }
  return authAccountId;
}

function mapTaskInputItem(item: z.infer<typeof taskInputItemSchema>) {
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

export function registerContentRoutes(
  app: FastifyInstance,
  deps: BackendDeps,
  authGuard: AuthPreHandler,
): void {
  app.post(
    '/api/v1/creator/task-groups',
    { preHandler: authGuard },
    async (request, reply) => {
      const accountId = requireAccountId(request.authAccountId);
      const body = createTaskGroupBodySchema.parse(request.body);

      if (!deps.taskGroupService) {
        throw new ApiError(
          'Task group service unavailable',
          503,
          'SERVICE_UNAVAILABLE',
        );
      }

      const result = await deps.taskGroupService.createTaskGroup({
        creatorAccountId: accountId,
        title: body.title,
        category: body.category,
        ...(body.sub_category !== undefined
          ? { subCategory: body.sub_category }
          : {}),
        ...(body.subject !== undefined ? { subject: body.subject } : {}),
        ...(body.group_type !== undefined
          ? { groupType: body.group_type }
          : {}),
        ...(body.visibility !== undefined
          ? { visibility: body.visibility }
          : {}),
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
    },
  );

  app.post(
    '/api/v1/creator/task-groups/:groupId/publish',
    { preHandler: authGuard },
    async (request, reply) => {
      const accountId = requireAccountId(request.authAccountId);
      const params = groupIdParamsSchema.parse(request.params);

      if (!deps.taskGroupService) {
        throw new ApiError(
          'Task group service unavailable',
          503,
          'SERVICE_UNAVAILABLE',
        );
      }

      const result = await deps.taskGroupService.publishTaskGroup({
        creatorAccountId: accountId,
        taskGroupId: params.groupId,
      });

      return reply.status(200).send(result);
    },
  );

  app.post(
    '/api/v1/creator/task-groups/:groupId/takedown',
    { preHandler: authGuard },
    async (request, reply) => {
      const accountId = requireAccountId(request.authAccountId);
      const params = groupIdParamsSchema.parse(request.params);

      if (!deps.taskGroupService) {
        throw new ApiError(
          'Task group service unavailable',
          503,
          'SERVICE_UNAVAILABLE',
        );
      }

      const result = await deps.taskGroupService.takedownTaskGroup({
        creatorAccountId: accountId,
        taskGroupId: params.groupId,
      });

      return reply.status(200).send(result);
    },
  );

  app.post(
    '/api/v1/creator/task-groups/:groupId/republish',
    { preHandler: authGuard },
    async (request, reply) => {
      const accountId = requireAccountId(request.authAccountId);
      const params = groupIdParamsSchema.parse(request.params);

      if (!deps.taskGroupService) {
        throw new ApiError(
          'Task group service unavailable',
          503,
          'SERVICE_UNAVAILABLE',
        );
      }

      const result = await deps.taskGroupService.republishTaskGroup({
        creatorAccountId: accountId,
        taskGroupId: params.groupId,
      });

      return reply.status(200).send(result);
    },
  );

  app.delete(
    '/api/v1/creator/task-groups/:groupId',
    { preHandler: authGuard },
    async (request, reply) => {
      const accountId = requireAccountId(request.authAccountId);
      const params = groupIdParamsSchema.parse(request.params);

      if (!deps.taskGroupService) {
        throw new ApiError(
          'Task group service unavailable',
          503,
          'SERVICE_UNAVAILABLE',
        );
      }

      const result = await deps.taskGroupService.deleteTaskGroup({
        creatorAccountId: accountId,
        taskGroupId: params.groupId,
      });

      return reply.status(200).send(result);
    },
  );

  app.post(
    '/api/v1/creator/task-groups/:groupId/tasks/batch-append',
    { preHandler: authGuard },
    async (request, reply) => {
      const accountId = requireAccountId(request.authAccountId);
      const params = groupIdParamsSchema.parse(request.params);
      const body = batchAppendBodySchema.parse(request.body);

      if (!deps.taskGroupService) {
        throw new ApiError(
          'Task group service unavailable',
          503,
          'SERVICE_UNAVAILABLE',
        );
      }

      const result = await deps.taskGroupService.batchAppendTasks({
        creatorAccountId: accountId,
        taskGroupId: params.groupId,
        tasks: body.tasks.map(mapTaskInputItem),
        ...(body.dry_run !== undefined ? { dryRun: body.dry_run } : {}),
      });

      return reply.status(200).send(result);
    },
  );

  app.patch(
    '/api/v1/creator/task-groups/:groupId/tasks/:taskId',
    { preHandler: authGuard },
    async (request, reply) => {
      const accountId = requireAccountId(request.authAccountId);
      const params = groupTaskParamsSchema.parse(request.params);
      const body = hotUpdateTaskBodySchema.parse(request.body);

      if (!deps.taskGroupService) {
        throw new ApiError(
          'Task group service unavailable',
          503,
          'SERVICE_UNAVAILABLE',
        );
      }

      const result = await deps.taskGroupService.hotUpdateTask({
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
        ...(body.group_type !== undefined
          ? { groupType: body.group_type }
          : {}),
      });

      return reply.status(200).send(result);
    },
  );

  app.put(
    '/api/v1/creator/task-groups/:groupId/tasks/reorder',
    { preHandler: authGuard },
    async (request, reply) => {
      const accountId = requireAccountId(request.authAccountId);
      const params = groupIdParamsSchema.parse(request.params);
      const body = reorderTasksBodySchema.parse(request.body);

      if (!deps.taskGroupService) {
        throw new ApiError(
          'Task group service unavailable',
          503,
          'SERVICE_UNAVAILABLE',
        );
      }

      const result = await deps.taskGroupService.reorderTasks({
        creatorAccountId: accountId,
        taskGroupId: params.groupId,
        taskIds: body.task_ids,
      });

      return reply.status(200).send(result);
    },
  );

  app.delete(
    '/api/v1/creator/task-groups/:groupId/tasks/:taskId',
    { preHandler: authGuard },
    async (request, reply) => {
      const accountId = requireAccountId(request.authAccountId);
      const params = groupTaskParamsSchema.parse(request.params);

      if (!deps.taskGroupService) {
        throw new ApiError(
          'Task group service unavailable',
          503,
          'SERVICE_UNAVAILABLE',
        );
      }

      const result = await deps.taskGroupService.removeTask({
        creatorAccountId: accountId,
        taskGroupId: params.groupId,
        taskId: params.taskId,
      });

      return reply.status(200).send(result);
    },
  );

  app.get(
    '/api/v1/creator/task-groups/:groupId/codes',
    { preHandler: authGuard },
    async (request, reply) => {
      const accountId = requireAccountId(request.authAccountId);
      const params = groupIdParamsSchema.parse(request.params);

      if (!deps.subscriptionCodeService) {
        throw new ApiError(
          'Subscription code service unavailable',
          503,
          'SERVICE_UNAVAILABLE',
        );
      }

      const result = await deps.subscriptionCodeService.listCodes({
        creatorAccountId: accountId,
        taskGroupId: params.groupId,
      });

      return reply.status(200).send(result);
    },
  );

  app.post(
    '/api/v1/creator/task-groups/:groupId/codes',
    { preHandler: authGuard },
    async (request, reply) => {
      const accountId = requireAccountId(request.authAccountId);
      const params = groupIdParamsSchema.parse(request.params);
      const body = generateCodeBodySchema.parse(request.body);

      if (!deps.subscriptionCodeService) {
        throw new ApiError(
          'Subscription code service unavailable',
          503,
          'SERVICE_UNAVAILABLE',
        );
      }

      const result = await deps.subscriptionCodeService.generateCode({
        creatorAccountId: accountId,
        taskGroupId: params.groupId,
        codeType: body.code_type,
        ...(body.max_uses !== undefined ? { maxUses: body.max_uses } : {}),
        ...(body.expires_at !== undefined
          ? { expiresAt: body.expires_at }
          : {}),
      });

      return reply.status(201).send(result);
    },
  );

  app.post(
    '/api/v1/creator/task-groups/:groupId/codes/:codeId/revoke',
    { preHandler: authGuard },
    async (request, reply) => {
      const accountId = requireAccountId(request.authAccountId);
      const params = groupCodeParamsSchema.parse(request.params);

      if (!deps.subscriptionCodeService) {
        throw new ApiError(
          'Subscription code service unavailable',
          503,
          'SERVICE_UNAVAILABLE',
        );
      }

      const result = await deps.subscriptionCodeService.revokeCode({
        creatorAccountId: accountId,
        taskGroupId: params.groupId,
        codeId: params.codeId,
      });

      return reply.status(200).send(result);
    },
  );
}
