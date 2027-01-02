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
import {
  TTS_GENERATION_ROUTE_PATH,
  type TtsGenerationHandler,
} from '../jobs/ttsGeneration.job.js';
import {
  createInternalAuthHook,
  extractRelayMetadata,
} from '../plugins/internalAuth.plugin.js';

export interface InternalJobsRouteDependencies {
  internalAuthSecrets: ReadonlyArray<string | undefined>;
  mediaCleanupHandler?: MediaCleanupHandler;
  accountDeletionCompensationHandler?: AccountDeletionCompensationHandler;
  ttsGenerationHandler?: TtsGenerationHandler;
}

const jobLimitBodySchema = z
  .object({
    limit: z.number().int().min(1).max(500).optional(),
  })
  .strict()
  .optional();

const ttsJobBodySchema = z
  .object({
    jobId: z.string().min(1).max(32),
    assetId: z.string().min(1).max(32),
    contentHash: z.string().min(1).max(128),
    text: z.string().min(1).max(20000),
    locale: z.string().min(2).max(16),
    voiceCode: z.string().min(1).max(64),
    providerVoice: z.string().min(1).max(64),
    providerModel: z.string().min(1).max(128),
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
          jobId: parsed.data.jobId,
          assetId: parsed.data.assetId,
          idempotencyKey: relayMeta.idempotencyKey,
        },
        'Processed TTS task',
      );

      if (result.status === 'FAILED') {
        // Return HTTP 200 so task-relay-server does not silently retry after failure is recorded.
        return reply.code(200).send({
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
  });
}
