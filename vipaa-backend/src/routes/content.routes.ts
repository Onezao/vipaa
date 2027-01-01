/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { SUBJECT_CODES } from '@topeetop/vipaa-core';
import type {
  AuthPreHandler,
  BackendDeps,
} from '../composition/backend.composition.js';
import { ContentController } from '../controllers/ContentController.js';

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
const subjectSchema = z.enum(SUBJECT_CODES);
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
  subject: subjectSchema,
  group_type: z.string().max(64).nullable().optional(),
  visibility: visibilitySchema.optional(),
  min_review_rounds: z.number().int().min(1).max(5).optional(),
  publish_immediately: z.boolean().optional(),
  tasks: z.array(taskInputItemSchema).max(300).optional(),
});

const updateTaskGroupMetaBodySchema = z
  .object({
    title: z.string().min(1).max(120).optional(),
    subject: subjectSchema.optional(),
    min_review_rounds: z.number().int().min(1).max(5).optional(),
  })
  .refine(
    (value) =>
      value.title !== undefined ||
      value.subject !== undefined ||
      value.min_review_rounds !== undefined,
    { message: 'At least one of title, subject or min_review_rounds is required' },
  );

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

export function registerContentRoutes(
  app: FastifyInstance,
  deps: BackendDeps,
  authGuard: AuthPreHandler,
): void {
  const controller = new ContentController(deps);

  app.get(
    '/api/vipaa/v1/creator/task-groups',
    { preHandler: authGuard },
    async (request, reply) => {
      return controller.listTaskGroups(request, reply);
    },
  );

  app.post(
    '/api/vipaa/v1/creator/task-groups',
    { preHandler: authGuard },
    async (request, reply) => {
      const body = createTaskGroupBodySchema.parse(request.body);
      return controller.createTaskGroup(request, reply, body);
    },
  );

  app.patch(
    '/api/vipaa/v1/creator/task-groups/:groupId',
    { preHandler: authGuard },
    async (request, reply) => {
      const params = groupIdParamsSchema.parse(request.params);
      const body = updateTaskGroupMetaBodySchema.parse(request.body);
      return controller.updateTaskGroupMeta(request, reply, params, body);
    },
  );

  app.get(
    '/api/vipaa/v1/creator/task-groups/:groupId/tasks',
    { preHandler: authGuard },
    async (request, reply) => {
      const params = groupIdParamsSchema.parse(request.params);
      return controller.listGroupTasks(request, reply, params);
    },
  );

  app.post(
    '/api/vipaa/v1/creator/task-groups/:groupId/publish',
    { preHandler: authGuard },
    async (request, reply) => {
      const params = groupIdParamsSchema.parse(request.params);
      return controller.publishTaskGroup(request, reply, params);
    },
  );

  app.post(
    '/api/vipaa/v1/creator/task-groups/:groupId/takedown',
    { preHandler: authGuard },
    async (request, reply) => {
      const params = groupIdParamsSchema.parse(request.params);
      return controller.takedownTaskGroup(request, reply, params);
    },
  );

  app.post(
    '/api/vipaa/v1/creator/task-groups/:groupId/republish',
    { preHandler: authGuard },
    async (request, reply) => {
      const params = groupIdParamsSchema.parse(request.params);
      return controller.republishTaskGroup(request, reply, params);
    },
  );

  app.delete(
    '/api/vipaa/v1/creator/task-groups/:groupId',
    { preHandler: authGuard },
    async (request, reply) => {
      const params = groupIdParamsSchema.parse(request.params);
      return controller.deleteTaskGroup(request, reply, params);
    },
  );

  app.post(
    '/api/vipaa/v1/creator/task-groups/:groupId/tasks/batch-append',
    { preHandler: authGuard },
    async (request, reply) => {
      const params = groupIdParamsSchema.parse(request.params);
      const body = batchAppendBodySchema.parse(request.body);
      return controller.batchAppendTasks(request, reply, params, body);
    },
  );

  app.patch(
    '/api/vipaa/v1/creator/task-groups/:groupId/tasks/:taskId',
    { preHandler: authGuard },
    async (request, reply) => {
      const params = groupTaskParamsSchema.parse(request.params);
      const body = hotUpdateTaskBodySchema.parse(request.body);
      return controller.hotUpdateTask(request, reply, params, body);
    },
  );

  app.put(
    '/api/vipaa/v1/creator/task-groups/:groupId/tasks/reorder',
    { preHandler: authGuard },
    async (request, reply) => {
      const params = groupIdParamsSchema.parse(request.params);
      const body = reorderTasksBodySchema.parse(request.body);
      return controller.reorderTasks(request, reply, params, body);
    },
  );

  app.delete(
    '/api/vipaa/v1/creator/task-groups/:groupId/tasks/:taskId',
    { preHandler: authGuard },
    async (request, reply) => {
      const params = groupTaskParamsSchema.parse(request.params);
      return controller.removeTask(request, reply, params);
    },
  );

  app.get(
    '/api/vipaa/v1/creator/task-groups/:groupId/codes',
    { preHandler: authGuard },
    async (request, reply) => {
      const params = groupIdParamsSchema.parse(request.params);
      return controller.listCodes(request, reply, params);
    },
  );

  app.post(
    '/api/vipaa/v1/creator/task-groups/:groupId/codes',
    { preHandler: authGuard },
    async (request, reply) => {
      const params = groupIdParamsSchema.parse(request.params);
      const body = generateCodeBodySchema.parse(request.body);
      return controller.generateCode(request, reply, params, body);
    },
  );

  app.post(
    '/api/vipaa/v1/creator/task-groups/:groupId/codes/:codeId/revoke',
    { preHandler: authGuard },
    async (request, reply) => {
      const params = groupCodeParamsSchema.parse(request.params);
      return controller.revokeCode(request, reply, params);
    },
  );
}
