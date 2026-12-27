/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyInstance } from 'fastify';
import { ApiError } from '@topeetop/shared-core';
import { z } from 'zod';
import type { AuthPreHandler, BackendDeps } from '../types/deps.js';

const deleteAccountBodySchema = z.object({
  password: z.string().min(1),
});

function requireAccountId(authAccountId: string | undefined): string {
  if (!authAccountId) {
    throw new ApiError('Authentication required', 401, 'UNAUTHORIZED');
  }
  return authAccountId;
}

export function registerAccountRoutes(
  app: FastifyInstance,
  deps: BackendDeps,
  authGuard: AuthPreHandler,
): void {
  app.delete(
    '/api/v1/me/account',
    { preHandler: authGuard },
    async (request, reply) => {
      const accountId = requireAccountId(request.authAccountId);
      const body = deleteAccountBodySchema.parse(request.body);

      if (!deps.accountLifecycleService) {
        throw new ApiError(
          'Account lifecycle service unavailable',
          503,
          'SERVICE_UNAVAILABLE',
        );
      }

      const result = await deps.accountLifecycleService.requestAccountDeletion({
        accountId,
        password: body.password,
      });

      return reply.status(200).send(result);
    },
  );
}
