/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError } from '@topeetop/shared-core';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { AppAuthAndBudgetService } from '../services/AppAuthAndBudgetService.js';
import type { ClientAppRow } from '../types/index.js';

declare module 'fastify' {
  interface FastifyRequest {
    clientApp?: ClientAppRow;
  }
}

export type AppAuthServiceLike = Pick<
  AppAuthAndBudgetService,
  'authenticateApp'
>;

export type AppAuthPreHandler = (
  request: FastifyRequest,
  reply: FastifyReply,
) => Promise<void>;

function extractAppKeyHeader(request: FastifyRequest): string | null {
  const rawHeader = request.headers['x-app-key'];
  if (typeof rawHeader !== 'string') {
    return null;
  }
  const trimmed = rawHeader.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function createAppAuthMiddleware(
  authService: AppAuthServiceLike,
): AppAuthPreHandler {
  return async function appAuthPreHandler(
    request: FastifyRequest,
    _reply: FastifyReply,
  ): Promise<void> {
    const apiKey = extractAppKeyHeader(request);
    if (!apiKey) {
      throw new ApiError(
        'Missing X-App-Key authentication header',
        401,
        'UNAUTHORIZED_APP',
      );
    }

    request.clientApp = await authService.authenticateApp(apiKey);
  };
}

export function requireClientApp(request: FastifyRequest): ClientAppRow {
  if (!request.clientApp) {
    throw new ApiError(
      'Application authentication context is missing',
      401,
      'UNAUTHORIZED_APP',
    );
  }
  return request.clientApp;
}
