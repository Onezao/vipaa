/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyReply, FastifyRequest } from 'fastify';
import { ApiError } from '@topeetop/shared-core';
import type { BackendDeps } from '../composition/backend.composition.js';
import { requireAccountId } from '../middlewares/auth.middleware.js';

const ONE_MINUTE_MS = 60 * 1000;
const ONE_HOUR_MS = 60 * 60 * 1000;
const REDEEM_LIMIT_PER_MINUTE = 10;
const REDEEM_LIMIT_PER_HOUR = 30;

export interface LibraryGroupIdParamsInput {
  groupId: string;
}

export interface RedeemCodeInput {
  code: string;
}

export interface PinSubscriptionInput {
  pinned: boolean;
}

function createRedeemRateLimiter(): (accountId: string, now?: number) => void {
  const buckets = new Map<string, number[]>();

  return (accountId: string, now: number = Date.now()) => {
    const hourCutoff = now - ONE_HOUR_MS;
    const minuteCutoff = now - ONE_MINUTE_MS;

    // Prune expired entries across all buckets to keep memory bounded
    for (const [key, timestamps] of buckets.entries()) {
      const pruned = timestamps.filter((ts) => ts > hourCutoff);
      if (pruned.length === 0) {
        buckets.delete(key);
      } else if (pruned.length !== timestamps.length) {
        buckets.set(key, pruned);
      }
    }

    const recentHour = buckets.get(accountId) ?? [];
    const recentMinuteCount = recentHour.filter((ts) => ts > minuteCutoff).length;

    if (
      recentMinuteCount >= REDEEM_LIMIT_PER_MINUTE ||
      recentHour.length >= REDEEM_LIMIT_PER_HOUR
    ) {
      throw new ApiError(
        'Too many redeem attempts, please try again later',
        429,
        'RATE_LIMIT_EXCEEDED',
      );
    }

    recentHour.push(now);
    buckets.set(accountId, recentHour);
  };
}

export class LibraryController {
  private readonly checkRedeemRateLimit = createRedeemRateLimiter();

  constructor(private readonly deps: BackendDeps) {}

  async listStarterGroups(
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<FastifyReply> {
    requireAccountId(request.authAccountId);

    if (!this.deps.subscriptionLibraryService) {
      throw new ApiError(
        'Subscription library service unavailable',
        503,
        'SERVICE_UNAVAILABLE',
      );
    }

    const result =
      await this.deps.subscriptionLibraryService.listOfficialStarterGroups();

    return reply.status(200).send(result);
  }

  async joinStarterGroup(
    request: FastifyRequest,
    reply: FastifyReply,
    params: LibraryGroupIdParamsInput,
  ): Promise<FastifyReply> {
    const accountId = requireAccountId(request.authAccountId);

    if (!this.deps.subscriptionLibraryService) {
      throw new ApiError(
        'Subscription library service unavailable',
        503,
        'SERVICE_UNAVAILABLE',
      );
    }

    const result = await this.deps.subscriptionLibraryService.joinStarterGroup({
      accountId,
      taskGroupId: params.groupId,
    });

    return reply.status(200).send(result);
  }

  async selfSubscribe(
    request: FastifyRequest,
    reply: FastifyReply,
    params: LibraryGroupIdParamsInput,
  ): Promise<FastifyReply> {
    const accountId = requireAccountId(request.authAccountId);

    if (!this.deps.subscriptionLibraryService) {
      throw new ApiError(
        'Subscription library service unavailable',
        503,
        'SERVICE_UNAVAILABLE',
      );
    }

    const result = await this.deps.subscriptionLibraryService.selfSubscribe({
      creatorAccountId: accountId,
      taskGroupId: params.groupId,
    });

    return reply.status(200).send(result);
  }

  async redeemCode(
    request: FastifyRequest,
    reply: FastifyReply,
    body: RedeemCodeInput,
  ): Promise<FastifyReply> {
    const accountId = requireAccountId(request.authAccountId);

    this.checkRedeemRateLimit(accountId);

    if (!this.deps.subscriptionCodeService) {
      throw new ApiError(
        'Subscription code service unavailable',
        503,
        'SERVICE_UNAVAILABLE',
      );
    }

    const result = await this.deps.subscriptionCodeService.redeemCode({
      accountId,
      rawCode: body.code,
    });

    return reply.status(200).send(result);
  }

  async getLibraryShelf(
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<FastifyReply> {
    const accountId = requireAccountId(request.authAccountId);

    if (!this.deps.subscriptionLibraryService) {
      throw new ApiError(
        'Subscription library service unavailable',
        503,
        'SERVICE_UNAVAILABLE',
      );
    }

    const result = await this.deps.subscriptionLibraryService.getLibraryShelf({
      accountId,
    });

    return reply.status(200).send(result);
  }

  async togglePin(
    request: FastifyRequest,
    reply: FastifyReply,
    params: LibraryGroupIdParamsInput,
    body: PinSubscriptionInput,
  ): Promise<FastifyReply> {
    const accountId = requireAccountId(request.authAccountId);

    if (!this.deps.subscriptionLibraryService) {
      throw new ApiError(
        'Subscription library service unavailable',
        503,
        'SERVICE_UNAVAILABLE',
      );
    }

    const result = await this.deps.subscriptionLibraryService.togglePin({
      accountId,
      taskGroupId: params.groupId,
      pinned: body.pinned,
    });

    return reply.status(200).send(result);
  }

  async ackNewTasks(
    request: FastifyRequest,
    reply: FastifyReply,
    params: LibraryGroupIdParamsInput,
  ): Promise<FastifyReply> {
    const accountId = requireAccountId(request.authAccountId);

    if (!this.deps.subscriptionLibraryService) {
      throw new ApiError(
        'Subscription library service unavailable',
        503,
        'SERVICE_UNAVAILABLE',
      );
    }

    const result = await this.deps.subscriptionLibraryService.ackNewTasks({
      accountId,
      taskGroupId: params.groupId,
    });

    return reply.status(200).send(result);
  }

  async unsubscribe(
    request: FastifyRequest,
    reply: FastifyReply,
    params: LibraryGroupIdParamsInput,
  ): Promise<FastifyReply> {
    const accountId = requireAccountId(request.authAccountId);

    if (!this.deps.subscriptionLibraryService) {
      throw new ApiError(
        'Subscription library service unavailable',
        503,
        'SERVICE_UNAVAILABLE',
      );
    }

    const result = await this.deps.subscriptionLibraryService.unsubscribe({
      accountId,
      taskGroupId: params.groupId,
    });

    return reply.status(200).send(result);
  }

  async restoreSubscription(
    request: FastifyRequest,
    reply: FastifyReply,
    params: LibraryGroupIdParamsInput,
  ): Promise<FastifyReply> {
    const accountId = requireAccountId(request.authAccountId);

    if (!this.deps.subscriptionLibraryService) {
      throw new ApiError(
        'Subscription library service unavailable',
        503,
        'SERVICE_UNAVAILABLE',
      );
    }

    const result =
      await this.deps.subscriptionLibraryService.restoreSubscription({
        accountId,
        taskGroupId: params.groupId,
      });

    return reply.status(200).send(result);
  }
}
