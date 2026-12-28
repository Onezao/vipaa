/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyReply, FastifyRequest } from 'fastify';
import { ApiError } from '@topeetop/shared-core';
import type { BackendDeps } from '../composition/backend.composition.js';
import { requireAccountId } from '../middlewares/auth.middleware.js';

export interface DeleteAccountInput {
  password: string;
}

export class AccountController {
  constructor(private readonly deps: BackendDeps) {}

  async deleteAccount(
    request: FastifyRequest,
    reply: FastifyReply,
    body: DeleteAccountInput,
  ): Promise<FastifyReply> {
    const accountId = requireAccountId(request.authAccountId);

    if (!this.deps.accountLifecycleService) {
      throw new ApiError(
        'Account lifecycle service unavailable',
        503,
        'SERVICE_UNAVAILABLE',
      );
    }

    const result =
      await this.deps.accountLifecycleService.requestAccountDeletion({
        accountId,
        password: body.password,
      });

    return reply.status(200).send(result);
  }
}
