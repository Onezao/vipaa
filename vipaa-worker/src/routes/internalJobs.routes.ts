/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  ACCOUNT_DELETION_COMPENSATION_ROUTE_PATH,
  type AccountDeletionCompensationHandler,
} from '../jobs/accountDeletionCompensation.job.js';
import {
  MEDIA_CLEANUP_ROUTE_PATH,
  type MediaCleanupHandler,
} from '../jobs/mediaCleanup.job.js';
import { TTS_DEFERRED_SWEEP_ROUTE_PATH } from '../jobs/ttsDeferredSweep.job.js';
import {
  TTS_GENERATION_ROUTE_PATH,
  type TtsGenerationHandler,
} from '../jobs/ttsGeneration.job.js';
import type { TtsDeferredSweepHandler } from '../jobs/types.js';
import {
  createInternalAuthHook,
  extractRelayMetadata,
} from '../plugins/internalAuth.plugin.js';

export interface InternalJobsRouteDependencies {
  internalAuthSecrets: ReadonlyArray<string | undefined>;
  mediaCleanupHandler?: MediaCleanupHandler;
  accountDeletionCompensationHandler?: AccountDeletionCompensationHandler;
  ttsGenerationHandler?: TtsGenerationHandler;
  ttsDeferredSweepHandler?: TtsDeferredSweepHandler;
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

function sendNotConfigured(
  reply: { code: (s: number) => { send: (body: unknown) => unknown } },
  code: string,
  message: string,
) {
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

export function registerInternalJobsRoutes(
  app: FastifyInstance,
  deps: InternalJobsRouteDependencies,
): void {
  const internalAuthGuard = createInternalAuthHook({
    acceptedSecrets: deps.internalAuthSecrets,
  });

  app.register(async (internalApp) => {
    internalApp.addHook('preHandler', internalAuthGuard);

    // Async callback invoked by task-relay-server when a TTS synthesis task is dispatched.
    internalApp.post(TTS_GENERATION_ROUTE_PATH, async (request, reply) => {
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
    internalApp.post(MEDIA_CLEANUP_ROUTE_PATH, async (request, reply) => {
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
    });

    // Scheduled job triggered via cron-scheduler-server -> task-relay-server.
    internalApp.post(
      ACCOUNT_DELETION_COMPENSATION_ROUTE_PATH,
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
    internalApp.post(TTS_DEFERRED_SWEEP_ROUTE_PATH, async (request, reply) => {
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
    });
  });
}
