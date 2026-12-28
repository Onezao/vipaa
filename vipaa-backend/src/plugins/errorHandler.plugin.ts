/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyInstance } from 'fastify';
import { ApiError } from '@topeetop/shared-core';
import { sanitizeForLog } from '@topeetop/vipaa-core';
import { ZodError } from 'zod';

interface ErrorEnvelope {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

export function registerErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler((error: unknown, request, reply) => {
    if (ApiError.isApiError(error)) {
      const payload: ErrorEnvelope = {
        error: {
          code: error.errorCode,
          message: error.message,
          ...(error.details !== undefined ? { details: error.details } : {}),
        },
      };
      return reply.status(error.statusCode).send(payload);
    }

    if (error instanceof ZodError) {
      return reply.status(400).send({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Request validation failed',
          details: error.issues.map((issue) => ({
            path: issue.path.join('.'),
            code: issue.code,
            message: issue.message,
          })),
        },
      });
    }

    const fastifyErr = error as {
      statusCode?: number;
      code?: string;
      message?: string;
      validation?: unknown;
    };

    if (fastifyErr?.validation) {
      return reply.status(400).send({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Request validation failed',
          details: fastifyErr.validation,
        },
      });
    }

    const statusCode =
      typeof fastifyErr?.statusCode === 'number' &&
      fastifyErr.statusCode >= 400 &&
      fastifyErr.statusCode < 500
        ? fastifyErr.statusCode
        : 500;

    if (statusCode >= 500) {
      request.log.error(
        sanitizeForLog({
          url: request.url,
          method: request.method,
          errorMessage:
            error instanceof Error ? error.message : 'INTERNAL_SERVER_ERROR',
        }),
        'Unhandled server error',
      );
    }

    return reply.status(statusCode).send({
      error: {
        code:
          statusCode >= 500
            ? 'INTERNAL_SERVER_ERROR'
            : (fastifyErr?.code ?? 'BAD_REQUEST').toUpperCase(),
        message:
          statusCode >= 500
            ? 'Internal server error'
            : (fastifyErr?.message ?? 'Bad request'),
      },
    });
  });
}
