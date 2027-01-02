/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { createHash, timingSafeEqual } from 'node:crypto';
import { ApiError } from '@topeetop/shared-core';
import type { FastifyReply, FastifyRequest } from 'fastify';

export interface InternalPskMiddlewareOptions {
  acceptedPsks: ReadonlyArray<string | undefined>;
}

export type InternalPskPreHandler = (
  request: FastifyRequest,
  reply: FastifyReply,
) => Promise<void>;

function extractHeaderString(
  request: FastifyRequest,
  headerName: string,
): string | null {
  const rawValue = request.headers[headerName];
  if (typeof rawValue !== 'string') {
    return null;
  }
  const trimmed = rawValue.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function extractCandidatePsk(request: FastifyRequest): string | null {
  const relayPskHeader = extractHeaderString(request, 'x-task-relay-psk');
  if (relayPskHeader) {
    return relayPskHeader;
  }

  const authHeader = extractHeaderString(request, 'authorization');
  if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer.length > 0) {
      return bearer;
    }
  }

  return null;
}

function timingSafeSecretEquals(candidate: string, expected: string): boolean {
  const candidateDigest = createHash('sha256')
    .update(candidate, 'utf8')
    .digest();
  const expectedDigest = createHash('sha256')
    .update(expected, 'utf8')
    .digest();
  return timingSafeEqual(candidateDigest, expectedDigest);
}

export function createInternalPskMiddleware(
  options: InternalPskMiddlewareOptions,
): InternalPskPreHandler {
  const acceptedSecrets = options.acceptedPsks
    .map((secret) => (typeof secret === 'string' ? secret.trim() : ''))
    .filter((secret) => secret.length > 0);

  return async function internalPskPreHandler(
    request: FastifyRequest,
    _reply: FastifyReply,
  ): Promise<void> {
    if (acceptedSecrets.length === 0) {
      throw new ApiError(
        'Internal TaskRelay PSK is not configured',
        503,
        'INTERNAL_AUTH_NOT_CONFIGURED',
      );
    }

    const candidate = extractCandidatePsk(request);
    if (!candidate) {
      throw new ApiError(
        'Missing internal authentication PSK',
        401,
        'INTERNAL_AUTH_FAILED',
      );
    }

    let matched = false;
    for (const expected of acceptedSecrets) {
      if (timingSafeSecretEquals(candidate, expected)) {
        matched = true;
      }
    }

    if (!matched) {
      throw new ApiError(
        'Invalid internal authentication PSK',
        401,
        'INTERNAL_AUTH_FAILED',
      );
    }
  };
}
