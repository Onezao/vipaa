/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyReply, FastifyRequest } from 'fastify';
import { ApiError } from '@topeetop/shared-core';
import type { BackendDeps } from '../composition/backend.composition.js';
import { requireAccountId } from '../middlewares/auth.middleware.js';

export interface DeleteAccountInput {
  password: string;
}

export interface UpdateProfileInput {
  nickname?: string;
  bio?: string | null;
  gender?: string | null;
  locale?: 'zh-CN' | 'en-US';
}

export class AccountController {
  constructor(private readonly deps: BackendDeps) {}

  async getProfile(
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<FastifyReply> {
    const accountId = requireAccountId(request.authAccountId);

    if (!this.deps.getUserProfile) {
      throw new ApiError(
        'User profile service unavailable',
        503,
        'SERVICE_UNAVAILABLE',
      );
    }

    const profile = await this.deps.getUserProfile(accountId);
    if (!profile) {
      throw new ApiError('User profile not found', 404, 'PROFILE_NOT_FOUND');
    }

    return reply.status(200).send({ profile });
  }

  async updateProfile(
    request: FastifyRequest,
    reply: FastifyReply,
    body: UpdateProfileInput,
  ): Promise<FastifyReply> {
    const accountId = requireAccountId(request.authAccountId);

    if (!this.deps.updateUserProfile) {
      throw new ApiError(
        'User profile service unavailable',
        503,
        'SERVICE_UNAVAILABLE',
      );
    }

    const profile = await this.deps.updateUserProfile(accountId, body);
    if (!profile) {
      throw new ApiError('User profile not found', 404, 'PROFILE_NOT_FOUND');
    }

    return reply.status(200).send({ profile });
  }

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
