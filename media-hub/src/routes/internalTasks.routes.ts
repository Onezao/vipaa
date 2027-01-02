/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { TtsHubController } from '../controllers/TtsHubController.js';
import { createInternalPskMiddleware } from '../middlewares/internalPsk.middleware.js';
import { MAX_TTS_TEXT_CHARS } from '../services/MediaHubTtsService.js';

export const MEDIA_HUB_INTERNAL_PREFIX = '/api/media-hub/v1/internal';

export const internalTtsTaskBodySchema = z
  .object({
    jobId: z.string().trim().min(1).max(64).optional(),
    job_id: z.string().trim().min(1).max(64).optional(),
    contentHash: z.string().trim().min(1).max(128).optional(),
    content_hash: z.string().trim().min(1).max(128).optional(),
    locale: z.string().trim().min(2).max(16).optional(),
    voiceCode: z.string().trim().min(1).max(64).optional(),
    voice_code: z.string().trim().min(1).max(64).optional(),
    text: z.string().trim().min(1).max(MAX_TTS_TEXT_CHARS).optional(),
  })
  .strict()
  .superRefine((data, context) => {
    if (!data.jobId && !data.job_id) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Either jobId or job_id is required',
        path: ['jobId'],
      });
    }
    if (data.jobId && data.job_id && data.jobId !== data.job_id) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'jobId and job_id must match when both are provided',
        path: ['job_id'],
      });
    }
  });

export interface InternalTasksRoutesDeps {
  controller: TtsHubController;
  acceptedPsks: ReadonlyArray<string | undefined>;
}

export async function registerInternalTasksRoutes(
  app: FastifyInstance,
  deps: InternalTasksRoutesDeps,
): Promise<void> {
  const internalPskGuard = createInternalPskMiddleware({
    acceptedPsks: deps.acceptedPsks,
  });

  await app.register(
    async (internalApp) => {
      internalApp.addHook('preHandler', internalPskGuard);

      internalApp.post('/tasks/tts', async (request, reply) => {
        const parsed = internalTtsTaskBodySchema.parse(request.body);
        const resolvedJobId = parsed.jobId ?? parsed.job_id ?? '';

        const result = await deps.controller.executeInternalTtsTask({
          jobId: resolvedJobId,
          ...(parsed.text !== undefined ? { text: parsed.text } : {}),
        });

        request.log.info(
          {
            jobId: result.job_id,
            status: result.status,
            ...(result.asset_id ? { assetId: result.asset_id } : {}),
            ...(result.error_code ? { errorCode: result.error_code } : {}),
            ...(result.callback_delivered !== undefined
              ? { callbackDelivered: result.callback_delivered }
              : {}),
          },
          'Processed internal Media Hub TTS task',
        );

        // Always return HTTP 200 for terminal outcomes (including FAILED) so TaskRelay stops silent retries.
        return reply.code(200).send(result);
      });
    },
    { prefix: MEDIA_HUB_INTERNAL_PREFIX },
  );
}
