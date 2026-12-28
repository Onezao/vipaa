/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError } from '@topeetop/shared-core';
import type {
  AuthPreHandler,
  BackendDeps,
} from '../composition/backend.composition.js';

export function requireAccountId(authAccountId: string | undefined): string {
  if (!authAccountId) {
    throw new ApiError('Authentication required', 401, 'UNAUTHORIZED');
  }
  return authAccountId;
}

export function createAuthMiddleware(deps: BackendDeps): AuthPreHandler {
  return async (request) => {
    const authHeader = request.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new ApiError('Authentication required', 401, 'UNAUTHORIZED');
    }

    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) {
      throw new ApiError('Authentication required', 401, 'UNAUTHORIZED');
    }

    if (!deps.verifyAccessToken) {
      throw new ApiError(
        'Auth verifier not configured',
        503,
        'AUTH_VERIFIER_UNAVAILABLE',
      );
    }

    let verified: { accountId: string };
    try {
      verified = await deps.verifyAccessToken(token);
    } catch (error: unknown) {
      if (ApiError.isApiError(error)) {
        throw error;
      }
      throw new ApiError('Invalid or expired token', 401, 'TOKEN_EXPIRED');
    }

    if (!verified?.accountId) {
      throw new ApiError('Invalid or expired token', 401, 'TOKEN_INVALID');
    }

    if (deps.accountLifecycleService) {
      const status = await deps.accountLifecycleService.getAccountStatus(
        verified.accountId,
      );
      if (status === 'BANNED') {
        throw new ApiError('Account is banned', 403, 'ACCOUNT_BANNED');
      }
      if (status === 'DELETING' || status === 'DELETED') {
        throw new ApiError('Account is deleted', 403, 'ACCOUNT_DELETED');
      }
    }

    request.authAccountId = verified.accountId;
  };
}

export const createAuthGuard = createAuthMiddleware;
