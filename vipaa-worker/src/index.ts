/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import Fastify, { type FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  VIPAA_SCHEMA,
  createVipaaRuntime,
  type TaskStepRow,
} from '@topeetop/vipaa-core';
import {
  createAccountDeletionCompensationHandler,
  type AccountDeletionCompensationHandler,
} from './handlers/accountDeletionCompensationHandler.js';
import {
  createMediaCleanupHandler,
  type MediaCleanupHandler,
} from './handlers/mediaCleanupHandler.js';
import type { TtsGenerationHandler } from './handlers/ttsGenerationHandler.js';
import {
  createInternalAuthHook,
  extractRelayMetadata,
} from './plugins/internalAuth.js';

export type TtsDeferredSweepHandler = (limit?: number) => Promise<unknown>;

export interface WorkerAppDependencies {
  internalAuthSecrets?: ReadonlyArray<string | undefined>;
  mediaCleanupHandler?: MediaCleanupHandler;
  accountDeletionCompensationHandler?: AccountDeletionCompensationHandler;
  ttsGenerationHandler?: TtsGenerationHandler;
  ttsDeferredSweepHandler?: TtsDeferredSweepHandler;
  onClose?: () => Promise<void>;
}

const jobLimitBodySchema = z
  .object({
    limit: z.number().int().min(1).max(500).optional(),
  })
  .strict()
  .optional();

const ttsJobBodySchema = z
  .object({
    taskGroupId: z.string().min(1).max(32),
    taskId: z.string().min(1).max(32),
    stepId: z.string().min(1).max(32),
    ttsTextHash: z.string().min(1).max(128),
    text: z.string().min(1).max(20000),
    voiceLocale: z.string().min(2).max(16),
  })
  .strict();

function sendNotConfigured(reply: { code: (s: number) => { send: (body: unknown) => unknown } }, code: string, message: string) {
  return reply.code(503).send({
    error: { code, message },
  });
}

function sendValidationError(
  reply: { code: (s: number) => { send: (body: unknown) => unknown } },
  details: unknown,
) {
  return reply.code(400).send({
    error: {
      code: 'INVALID_PARAMS',
      message: 'Request body validation failed.',
      details,
    },
  });
}

export async function buildWorkerApp(
  deps: WorkerAppDependencies = {},
): Promise<FastifyInstance> {
  const app = Fastify({ logger: true });

  app.get('/health', async () => {
    return {
      status: 'ok',
      service: 'vipaa-worker',
      schema: VIPAA_SCHEMA,
    };
  });

  const acceptedSecrets = deps.internalAuthSecrets ?? [
    process.env.TASK_RELAY_CALLBACK_TOKEN,
    process.env.INTERNAL_API_SECRET,
  ];
  const internalAuthGuard = createInternalAuthHook({ acceptedSecrets });

  app.register(async (internalApp) => {
    internalApp.addHook('preHandler', internalAuthGuard);

    // Async callback invoked by task-relay-server when a TTS synthesis task is dispatched.
    internalApp.post('/api/v1/internal/tasks/tts', async (request, reply) => {
      if (!deps.ttsGenerationHandler) {
        return sendNotConfigured(
          reply,
          'TTS_HANDLER_NOT_CONFIGURED',
          'TTS generation handler is not configured.',
        );
      }

      const parsed = ttsJobBodySchema.safeParse(request.body);
      if (!parsed.success) {
        return sendValidationError(reply, parsed.error.flatten());
      }

      const relayMeta = extractRelayMetadata(request);
      const result = await deps.ttsGenerationHandler(parsed.data);

      request.log.info(
        {
          job: 'tts-generation',
          status: result.status,
          stepId: parsed.data.stepId,
          idempotencyKey: relayMeta.idempotencyKey,
        },
        'Processed TTS task',
      );

      if (result.status === 'FAILED') {
        // Return 502 so task-relay-server schedules exponential backoff retries.
        return reply.code(502).send({
          ok: false,
          job: 'tts-generation',
          result,
        });
      }

      return reply.code(200).send({
        ok: true,
        job: 'tts-generation',
        result,
      });
    });

    // Scheduled job triggered via cron-scheduler-server -> task-relay-server.
    internalApp.post(
      '/api/v1/internal/jobs/media-cleanup',
      async (request, reply) => {
        if (!deps.mediaCleanupHandler) {
          return sendNotConfigured(
            reply,
            'MEDIA_CLEANUP_HANDLER_NOT_CONFIGURED',
            'Media cleanup handler is not configured.',
          );
        }

        const parsed = jobLimitBodySchema.safeParse(request.body);
        if (!parsed.success) {
          return sendValidationError(reply, parsed.error.flatten());
        }

        const relayMeta = extractRelayMetadata(request);
        const result = await deps.mediaCleanupHandler(parsed.data?.limit);

        request.log.info(
          {
            job: 'media-cleanup',
            cronName: relayMeta.cronName,
            scheduledTime: relayMeta.scheduledTime,
            idempotencyKey: relayMeta.idempotencyKey,
          },
          'Processed media cleanup job',
        );

        return reply.code(200).send({
          ok: true,
          job: 'media-cleanup',
          result,
        });
      },
    );

    // Scheduled job triggered via cron-scheduler-server -> task-relay-server.
    internalApp.post(
      '/api/v1/internal/jobs/account-deletion-compensate',
      async (request, reply) => {
        if (!deps.accountDeletionCompensationHandler) {
          return sendNotConfigured(
            reply,
            'ACCOUNT_COMPENSATION_HANDLER_NOT_CONFIGURED',
            'Account deletion compensation handler is not configured.',
          );
        }

        const parsed = jobLimitBodySchema.safeParse(request.body);
        if (!parsed.success) {
          return sendValidationError(reply, parsed.error.flatten());
        }

        const relayMeta = extractRelayMetadata(request);
        const result = await deps.accountDeletionCompensationHandler(
          parsed.data?.limit,
        );

        request.log.info(
          {
            job: 'account-deletion-compensate',
            cronName: relayMeta.cronName,
            scheduledTime: relayMeta.scheduledTime,
            idempotencyKey: relayMeta.idempotencyKey,
          },
          'Processed account deletion compensation job',
        );

        return reply.code(200).send({
          ok: true,
          job: 'account-deletion-compensate',
          result,
        });
      },
    );

    // Daily 00:10 Asia/Shanghai sweep triggered via cron-scheduler-server -> task-relay-server.
    internalApp.post(
      '/api/v1/internal/jobs/tts-deferred-sweep',
      async (request, reply) => {
        if (!deps.ttsDeferredSweepHandler) {
          return sendNotConfigured(
            reply,
            'TTS_DEFERRED_SWEEP_NOT_CONFIGURED',
            'TTS deferred sweep handler is not configured.',
          );
        }

        const parsed = jobLimitBodySchema.safeParse(request.body);
        if (!parsed.success) {
          return sendValidationError(reply, parsed.error.flatten());
        }

        const relayMeta = extractRelayMetadata(request);
        const result = await deps.ttsDeferredSweepHandler(parsed.data?.limit);

        request.log.info(
          {
            job: 'tts-deferred-sweep',
            cronName: relayMeta.cronName,
            scheduledTime: relayMeta.scheduledTime,
            idempotencyKey: relayMeta.idempotencyKey,
          },
          'Processed deferred TTS sweep job',
        );

        return reply.code(200).send({
          ok: true,
          job: 'tts-deferred-sweep',
          result,
        });
      },
    );
  });

  if (deps.onClose) {
    app.addHook('onClose', async () => {
      await deps.onClose?.();
    });
  }

  return app;
}

export interface WorkerTtsTaskEnqueuer {
  enqueueStep(step: TaskStepRow): Promise<void>;
}

export interface BuildRuntimeDependenciesOptions {
  ttsTaskEnqueuer?: WorkerTtsTaskEnqueuer;
}

export function buildRuntimeDependencies(
  options: BuildRuntimeDependenciesOptions = {},
): WorkerAppDependencies {
  const dbUrl = process.env.DB_URL;
  if (!dbUrl) {
    return {};
  }

  const runtime = createVipaaRuntime({
    dbUrl,
    s3Bucket: process.env.S3_BUCKET,
    s3Region: process.env.S3_REGION,
    s3Endpoint: process.env.S3_ENDPOINT,
    s3AccessKeyId: process.env.S3_ACCESS_KEY_ID,
    s3SecretAccessKey: process.env.S3_SECRET_ACCESS_KEY,
  });

  const ttsDeferredSweepHandler: TtsDeferredSweepHandler | undefined =
    options.ttsTaskEnqueuer
      ? async (limit = 50) => {
          const enqueuer = options.ttsTaskEnqueuer;
          if (!enqueuer) {
            return { claimed: 0, enqueued: 0 };
          }
          const steps = await runtime.claimDeferredTtsSteps(limit);
          for (const step of steps) {
            await enqueuer.enqueueStep(step);
          }
          return { claimed: steps.length, enqueued: steps.length };
        }
      : undefined;

  return {
    mediaCleanupHandler: createMediaCleanupHandler({
      mediaService: runtime.mediaService,
      idempotencyCleanup: (limit) => runtime.cleanupExpiredIdempotency(limit),
    }),
    accountDeletionCompensationHandler: createAccountDeletionCompensationHandler({
      accountLifecycleService: runtime.accountLifecycleService,
    }),
    ...(ttsDeferredSweepHandler ? { ttsDeferredSweepHandler } : {}),
    onClose: () => runtime.close(),
  };
}

const isDirectRun = require.main === module;
if (isDirectRun) {
  const port = Number(process.env.PORT ?? 8082);
  const host = process.env.HOST ?? '0.0.0.0';
  const deps = buildRuntimeDependencies();

  buildWorkerApp(deps)
    .then((app) => {
      const shutdown = async () => {
        await app.close();
        process.exit(0);
      };
      process.once('SIGTERM', () => {
        void shutdown();
      });
      process.once('SIGINT', () => {
        void shutdown();
      });
      return app.listen({ port, host });
    })
    .catch((error: unknown) => {
      console.error('Failed to start vipaa-worker:', error);
      process.exit(1);
    });
}
