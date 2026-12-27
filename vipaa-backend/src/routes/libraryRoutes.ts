/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyInstance } from 'fastify';
import { ApiError } from '@topeetop/shared-core';
import { z } from 'zod';
import type { AuthPreHandler, BackendDeps } from '../types/deps.js';

const ONE_MINUTE_MS = 60 * 1000;
const ONE_HOUR_MS = 60 * 60 * 1000;
const REDEEM_LIMIT_PER_MINUTE = 10;
const REDEEM_LIMIT_PER_HOUR = 30;

const groupIdParamsSchema = z.object({
  groupId: z.string().min(1).max(12),
});

const redeemBodySchema = z.object({
  code: z.string().min(1).max(32),
});

const pinBodySchema = z.object({
  pinned: z.boolean(),
});

function requireAccountId(authAccountId: string | undefined): string {
  if (!authAccountId) {
    throw new ApiError('Authentication required', 401, 'UNAUTHORIZED');
  }
  return authAccountId;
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

export function registerLibraryRoutes(
  app: FastifyInstance,
  deps: BackendDeps,
  authGuard: AuthPreHandler,
): void {
  const checkRedeemRateLimit = createRedeemRateLimiter();

  app.get(
    '/api/v1/starter-groups',
    { preHandler: authGuard },
    async (request, reply) => {
      requireAccountId(request.authAccountId);

      if (!deps.subscriptionLibraryService) {
        throw new ApiError(
          'Subscription library service unavailable',
          503,
          'SERVICE_UNAVAILABLE',
        );
      }

      const result =
        await deps.subscriptionLibraryService.listOfficialStarterGroups();

      return reply.status(200).send(result);
    },
  );

  app.post(
    '/api/v1/starter-groups/:groupId/join',
    { preHandler: authGuard },
    async (request, reply) => {
      const accountId = requireAccountId(request.authAccountId);
      const params = groupIdParamsSchema.parse(request.params);

      if (!deps.subscriptionLibraryService) {
        throw new ApiError(
          'Subscription library service unavailable',
          503,
          'SERVICE_UNAVAILABLE',
        );
      }

      const result = await deps.subscriptionLibraryService.joinStarterGroup({
        accountId,
        taskGroupId: params.groupId,
      });

      return reply.status(200).send(result);
    },
  );

  app.post(
    '/api/v1/creator/task-groups/:groupId/self-subscribe',
    { preHandler: authGuard },
    async (request, reply) => {
      const accountId = requireAccountId(request.authAccountId);
      const params = groupIdParamsSchema.parse(request.params);

      if (!deps.subscriptionLibraryService) {
        throw new ApiError(
          'Subscription library service unavailable',
          503,
          'SERVICE_UNAVAILABLE',
        );
      }

      const result = await deps.subscriptionLibraryService.selfSubscribe({
        creatorAccountId: accountId,
        taskGroupId: params.groupId,
      });

      return reply.status(200).send(result);
    },
  );

  app.post(
    '/api/v1/subscriptions/redeem',
    { preHandler: authGuard },
    async (request, reply) => {
      const accountId = requireAccountId(request.authAccountId);
      const body = redeemBodySchema.parse(request.body);

      checkRedeemRateLimit(accountId);

      if (!deps.subscriptionCodeService) {
        throw new ApiError(
          'Subscription code service unavailable',
          503,
          'SERVICE_UNAVAILABLE',
        );
      }

      const result = await deps.subscriptionCodeService.redeemCode({
        accountId,
        rawCode: body.code,
      });

      return reply.status(200).send(result);
    },
  );

  app.get(
    '/api/v1/library/subscriptions',
    { preHandler: authGuard },
    async (request, reply) => {
      const accountId = requireAccountId(request.authAccountId);

      if (!deps.subscriptionLibraryService) {
        throw new ApiError(
          'Subscription library service unavailable',
          503,
          'SERVICE_UNAVAILABLE',
        );
      }

      const result = await deps.subscriptionLibraryService.getLibraryShelf({
        accountId,
      });

      return reply.status(200).send(result);
    },
  );

  app.post(
    '/api/v1/library/subscriptions/:groupId/pin',
    { preHandler: authGuard },
    async (request, reply) => {
      const accountId = requireAccountId(request.authAccountId);
      const params = groupIdParamsSchema.parse(request.params);
      const body = pinBodySchema.parse(request.body);

      if (!deps.subscriptionLibraryService) {
        throw new ApiError(
          'Subscription library service unavailable',
          503,
          'SERVICE_UNAVAILABLE',
        );
      }

      const result = await deps.subscriptionLibraryService.togglePin({
        accountId,
        taskGroupId: params.groupId,
        pinned: body.pinned,
      });

      return reply.status(200).send(result);
    },
  );

  app.post(
    '/api/v1/library/subscriptions/:groupId/ack-new',
    { preHandler: authGuard },
    async (request, reply) => {
      const accountId = requireAccountId(request.authAccountId);
      const params = groupIdParamsSchema.parse(request.params);

      if (!deps.subscriptionLibraryService) {
        throw new ApiError(
          'Subscription library service unavailable',
          503,
          'SERVICE_UNAVAILABLE',
        );
      }

      const result = await deps.subscriptionLibraryService.ackNewTasks({
        accountId,
        taskGroupId: params.groupId,
      });

      return reply.status(200).send(result);
    },
  );

  app.delete(
    '/api/v1/library/subscriptions/:groupId',
    { preHandler: authGuard },
    async (request, reply) => {
      const accountId = requireAccountId(request.authAccountId);
      const params = groupIdParamsSchema.parse(request.params);

      if (!deps.subscriptionLibraryService) {
        throw new ApiError(
          'Subscription library service unavailable',
          503,
          'SERVICE_UNAVAILABLE',
        );
      }

      const result = await deps.subscriptionLibraryService.unsubscribe({
        accountId,
        taskGroupId: params.groupId,
      });

      return reply.status(200).send(result);
    },
  );

  app.post(
    '/api/v1/library/subscriptions/:groupId/restore',
    { preHandler: authGuard },
    async (request, reply) => {
      const accountId = requireAccountId(request.authAccountId);
      const params = groupIdParamsSchema.parse(request.params);

      if (!deps.subscriptionLibraryService) {
        throw new ApiError(
          'Subscription library service unavailable',
          503,
          'SERVICE_UNAVAILABLE',
        );
      }

      const result = await deps.subscriptionLibraryService.restoreSubscription({
        accountId,
        taskGroupId: params.groupId,
      });

      return reply.status(200).send(result);
    },
  );
}
