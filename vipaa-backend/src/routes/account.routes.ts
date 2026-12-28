/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type {
  AuthPreHandler,
  BackendDeps,
} from '../composition/backend.composition.js';
import { AccountController } from '../controllers/AccountController.js';

const deleteAccountBodySchema = z.object({
  password: z.string().min(1),
});

const updateProfileBodySchema = z.object({
  nickname: z.string().trim().min(1).max(30).optional(),
  bio: z.string().trim().max(200).nullable().optional(),
  gender: z.string().trim().max(16).nullable().optional(),
  locale: z.enum(['zh-CN', 'en-US']).optional(),
});

export function registerAccountRoutes(
  app: FastifyInstance,
  deps: BackendDeps,
  authGuard: AuthPreHandler,
): void {
  const controller = new AccountController(deps);

  app.get(
    '/api/vipaa/v1/me/profile',
    { preHandler: authGuard },
    async (request, reply) => controller.getProfile(request, reply),
  );

  app.patch(
    '/api/vipaa/v1/me/profile',
    { preHandler: authGuard },
    async (request, reply) => {
      const body = updateProfileBodySchema.parse(request.body);
      return controller.updateProfile(request, reply, body);
    },
  );

  app.delete(
    '/api/vipaa/v1/me/account',
    { preHandler: authGuard },
    async (request, reply) => {
      const body = deleteAccountBodySchema.parse(request.body);
      return controller.deleteAccount(request, reply, body);
    },
  );
}
