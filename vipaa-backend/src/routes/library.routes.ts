/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type {
  AuthPreHandler,
  BackendDeps,
} from '../composition/backend.composition.js';
import { LibraryController } from '../controllers/LibraryController.js';

const groupIdParamsSchema = z.object({
  groupId: z.string().min(1).max(12),
});

const redeemBodySchema = z.object({
  code: z.string().min(1).max(32),
});

const pinBodySchema = z.object({
  pinned: z.boolean(),
});

export function registerLibraryRoutes(
  app: FastifyInstance,
  deps: BackendDeps,
  authGuard: AuthPreHandler,
): void {
  const controller = new LibraryController(deps);

  app.get(
    '/api/vipaa/v1/starter-groups',
    { preHandler: authGuard },
    async (request, reply) => {
      return controller.listStarterGroups(request, reply);
    },
  );

  app.post(
    '/api/vipaa/v1/starter-groups/:groupId/join',
    { preHandler: authGuard },
    async (request, reply) => {
      const params = groupIdParamsSchema.parse(request.params);
      return controller.joinStarterGroup(request, reply, params);
    },
  );

  app.post(
    '/api/vipaa/v1/creator/task-groups/:groupId/self-subscribe',
    { preHandler: authGuard },
    async (request, reply) => {
      const params = groupIdParamsSchema.parse(request.params);
      return controller.selfSubscribe(request, reply, params);
    },
  );

  app.post(
    '/api/vipaa/v1/subscriptions/redeem',
    { preHandler: authGuard },
    async (request, reply) => {
      const body = redeemBodySchema.parse(request.body);
      return controller.redeemCode(request, reply, body);
    },
  );

  app.get(
    '/api/vipaa/v1/library/subscriptions',
    { preHandler: authGuard },
    async (request, reply) => {
      return controller.getLibraryShelf(request, reply);
    },
  );

  app.post(
    '/api/vipaa/v1/library/subscriptions/:groupId/pin',
    { preHandler: authGuard },
    async (request, reply) => {
      const params = groupIdParamsSchema.parse(request.params);
      const body = pinBodySchema.parse(request.body);
      return controller.togglePin(request, reply, params, body);
    },
  );

  app.post(
    '/api/vipaa/v1/library/subscriptions/:groupId/ack-new',
    { preHandler: authGuard },
    async (request, reply) => {
      const params = groupIdParamsSchema.parse(request.params);
      return controller.ackNewTasks(request, reply, params);
    },
  );

  app.delete(
    '/api/vipaa/v1/library/subscriptions/:groupId',
    { preHandler: authGuard },
    async (request, reply) => {
      const params = groupIdParamsSchema.parse(request.params);
      return controller.unsubscribe(request, reply, params);
    },
  );

  app.post(
    '/api/vipaa/v1/library/subscriptions/:groupId/restore',
    { preHandler: authGuard },
    async (request, reply) => {
      const params = groupIdParamsSchema.parse(request.params);
      return controller.restoreSubscription(request, reply, params);
    },
  );
}
