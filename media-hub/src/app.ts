/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError } from '@topeetop/shared-core';
import { maskPII } from '@topeetop/telemetry-core';
import Fastify, { type FastifyInstance } from 'fastify';
import { ZodError } from 'zod';
import { TtsHubController } from './controllers/TtsHubController.js';
import type { AppAuthServiceLike } from './middlewares/appAuth.middleware.js';
import { registerInternalTasksRoutes } from './routes/internalTasks.routes.js';
import { registerTtsHubRoutes } from './routes/ttsHub.routes.js';
import type { MediaHubTtsService } from './services/MediaHubTtsService.js';
import type { VoiceRoutingService } from './services/VoiceRoutingService.js';

export const MEDIA_HUB_SERVICE_NAME = 'media-hub';
export const MEDIA_HUB_DB_SCHEMA = 'audio';

export interface MediaHubAppDeps {
  authAndBudgetService: AppAuthServiceLike;
  voiceRoutingService: Pick<VoiceRoutingService, 'listPublicVoices'>;
  mediaHubTtsService: Pick<
    MediaHubTtsService,
    'matchBatch' | 'submitTtsJob' | 'getJobStatus' | 'executeAsyncTtsJob'
  >;
  internalPsks: ReadonlyArray<string | undefined>;
  checkDatabaseHealth?: () => Promise<boolean>;
  logger?: boolean;
}

interface ErrorEnvelope {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

interface FastifyErrorLike {
  statusCode?: number;
  code?: string;
  message?: string;
  validation?: unknown;
}

function isFastifyErrorLike(error: unknown): error is FastifyErrorLike {
  return typeof error === 'object' && error !== null;
}

function stripQueryString(url: string): string {
  const queryIndex = url.indexOf('?');
  return queryIndex >= 0 ? url.slice(0, queryIndex) : url;
}

function registerMediaHubErrorHandler(app: FastifyInstance): void {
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

    const fastifyErr = isFastifyErrorLike(error) ? error : undefined;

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
        maskPII({
          url: stripQueryString(request.url),
          method: request.method,
          errorMessage:
            error instanceof Error ? error.message : 'INTERNAL_SERVER_ERROR',
        }),
        'Unhandled Media Hub server error',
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

export async function createMediaHubApp(
  deps: MediaHubAppDeps,
): Promise<FastifyInstance> {
  const app = Fastify({
    logger:
      deps.logger === false
        ? false
        : {
            serializers: {
              req(request) {
                return {
                  method: request.method,
                  url: stripQueryString(request.url),
                };
              },
            },
            redact: {
              paths: [
                'req.headers["x-app-key"]',
                'req.headers["x-task-relay-psk"]',
                'req.headers.authorization',
                'req.headers["x-mediahub-signature"]',
                'req.headers.cookie',
                'apiKey',
                'api_key',
                'secret',
                'password',
                'token',
                'private_key',
                'authorization',
                'audioBuffer',
                'audioContent',
                '*.apiKey',
                '*.api_key',
                '*.secret',
                '*.password',
                '*.token',
                '*.private_key',
                '*.authorization',
                '*.audioBuffer',
                '*.audioContent',
              ],
              censor: '[REDACTED]',
            },
          },
  });

  registerMediaHubErrorHandler(app);

  app.get('/health', async () => {
    let dbStatus: 'connected' | 'not_configured' | 'error' = 'not_configured';
    if (deps.checkDatabaseHealth) {
      try {
        const healthy = await deps.checkDatabaseHealth();
        dbStatus = healthy ? 'connected' : 'error';
      } catch {
        dbStatus = 'error';
      }
    }

    return {
      status: dbStatus === 'error' ? 'degraded' : 'ok',
      service: MEDIA_HUB_SERVICE_NAME,
      schema: MEDIA_HUB_DB_SCHEMA,
      db: dbStatus,
    };
  });

  const controller = new TtsHubController({
    voiceRoutingService: deps.voiceRoutingService,
    mediaHubTtsService: deps.mediaHubTtsService,
  });

  await registerTtsHubRoutes(app, {
    controller,
    authService: deps.authAndBudgetService,
  });

  await registerInternalTasksRoutes(app, {
    controller,
    acceptedPsks: deps.internalPsks,
  });

  return app;
}
