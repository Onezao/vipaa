/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import crypto from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';

export interface InternalAuthOptions {
  /**
   * Accepted secret values (e.g. TASK_RELAY_CALLBACK_TOKEN and INTERNAL_API_SECRET).
   * Supporting multiple values enables zero-downtime secret rotation.
   */
  acceptedSecrets: ReadonlyArray<string | undefined>;
}

export interface RelayMetadata {
  cronName?: string;
  scheduledTime?: string;
  idempotencyKey?: string;
}

function getHeaderString(
  request: FastifyRequest,
  name: string,
): string | undefined {
  const value = request.headers[name];
  if (typeof value === 'string' && value.trim().length > 0) {
    return value.trim();
  }
  return undefined;
}

function extractCandidateToken(request: FastifyRequest): string | undefined {
  const relayToken = getHeaderString(request, 'x-task-relay-token');
  if (relayToken) {
    return relayToken;
  }

  const authHeader = getHeaderString(request, 'authorization');
  if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer.length > 0) {
      return bearer;
    }
  }

  return undefined;
}

function timingSafeMatch(candidate: string, expected: string): boolean {
  const candidateBuf = Buffer.from(candidate, 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');
  if (candidateBuf.length !== expectedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(candidateBuf, expectedBuf);
}

export function extractRelayMetadata(request: FastifyRequest): RelayMetadata {
  return {
    cronName: getHeaderString(request, 'x-relay-cron-name'),
    scheduledTime: getHeaderString(request, 'x-relay-scheduled-time'),
    idempotencyKey: getHeaderString(request, 'x-idempotency-key'),
  };
}

export function createInternalAuthHook(options: InternalAuthOptions) {
  const secrets = options.acceptedSecrets
    .map((value) => (typeof value === 'string' ? value.trim() : ''))
    .filter((value) => value.length > 0);

  return async function internalAuthGuard(
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<void> {
    if (secrets.length === 0) {
      await reply.code(503).send({
        error: {
          code: 'INTERNAL_AUTH_NOT_CONFIGURED',
          message: 'Internal authentication secrets are not configured.',
        },
      });
      return;
    }

    const candidate = extractCandidateToken(request);
    if (!candidate) {
      await reply.code(401).send({
        error: {
          code: 'UNAUTHORIZED',
          message: 'Missing internal authentication token.',
        },
      });
      return;
    }

    const matched = secrets.some((expected) =>
      timingSafeMatch(candidate, expected),
    );
    if (!matched) {
      await reply.code(401).send({
        error: {
          code: 'UNAUTHORIZED',
          message: 'Invalid internal authentication token.',
        },
      });
    }
  };
}
