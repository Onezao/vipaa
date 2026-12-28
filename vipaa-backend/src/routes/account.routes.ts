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

export function registerAccountRoutes(
  app: FastifyInstance,
  deps: BackendDeps,
  authGuard: AuthPreHandler,
): void {
  const controller = new AccountController(deps);

  app.delete(
    '/api/vipaa/v1/me/account',
    { preHandler: authGuard },
    async (request, reply) => {
      const body = deleteAccountBodySchema.parse(request.body);
      return controller.deleteAccount(request, reply, body);
    },
  );
}
