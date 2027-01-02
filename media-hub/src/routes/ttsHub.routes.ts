/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { TtsHubController } from '../controllers/TtsHubController.js';
import {
  createAppAuthMiddleware,
  requireClientApp,
  type AppAuthServiceLike,
} from '../middlewares/appAuth.middleware.js';
import {
  MAX_BATCH_MATCH_ITEMS,
  MAX_TTS_TEXT_CHARS,
  MIN_BATCH_MATCH_ITEMS,
} from '../services/MediaHubTtsService.js';

export const MEDIA_HUB_V1_PREFIX = '/api/media-hub/v1';

export const listVoicesQuerySchema = z
  .object({
    locale: z.enum(['zh-CN', 'en-US']).optional(),
  })
  .strict();

export const matchBatchItemSchema = z
  .object({
    item_id: z.string().trim().min(1).max(128).optional(),
    text: z.string().trim().min(1).max(MAX_TTS_TEXT_CHARS),
    locale: z.string().trim().min(2).max(16),
    voice_code: z.string().trim().min(1).max(64),
  })
  .strict();

export const matchBatchBodySchema = z
  .object({
    items: z
      .array(matchBatchItemSchema)
      .min(MIN_BATCH_MATCH_ITEMS)
      .max(MAX_BATCH_MATCH_ITEMS),
  })
  .strict();

export const submitTtsJobBodySchema = z
  .object({
    text: z.string().trim().min(1).max(MAX_TTS_TEXT_CHARS),
    locale: z.string().trim().min(2).max(16),
    voice_code: z.string().trim().min(1).max(64),
    business_ref: z.string().trim().min(1).max(128).optional(),
    callback_url: z.string().trim().min(1).max(2048).optional(),
  })
  .strict();

export const getJobStatusParamsSchema = z
  .object({
    jobId: z.string().trim().min(1).max(64),
  })
  .strict();

export interface TtsHubRoutesDeps {
  controller: TtsHubController;
  authService: AppAuthServiceLike;
}

export async function registerTtsHubRoutes(
  app: FastifyInstance,
  deps: TtsHubRoutesDeps,
): Promise<void> {
  const appAuthGuard = createAppAuthMiddleware(deps.authService);

  await app.register(
    async (v1App) => {
      v1App.addHook('preHandler', appAuthGuard);

      v1App.get('/voices', async (request, reply) => {
        const query = listVoicesQuerySchema.parse(request.query ?? {});
        const response = await deps.controller.listVoices(query);
        return reply.code(200).send(response);
      });

      v1App.post('/tts/match-batch', async (request, reply) => {
        const clientApp = requireClientApp(request);
        const body = matchBatchBodySchema.parse(request.body);
        const response = await deps.controller.matchBatch(clientApp, body);
        return reply.code(200).send(response);
      });

      v1App.post('/tts/jobs', async (request, reply) => {
        const clientApp = requireClientApp(request);
        const body = submitTtsJobBodySchema.parse(request.body);
        const outcome = await deps.controller.submitJob(clientApp, body);
        return reply.code(outcome.statusCode).send(outcome.body);
      });

      v1App.get('/tts/jobs/:jobId', async (request, reply) => {
        const clientApp = requireClientApp(request);
        const params = getJobStatusParamsSchema.parse(request.params);
        const response = await deps.controller.getJobStatus(
          clientApp,
          params.jobId,
        );
        return reply.code(200).send(response);
      });
    },
    { prefix: MEDIA_HUB_V1_PREFIX },
  );
}
