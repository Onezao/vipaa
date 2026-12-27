/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyInstance } from 'fastify';
import { ApiError } from '@topeetop/shared-core';
import { z } from 'zod';
import type { AuthPreHandler, BackendDeps } from '../types/deps.js';

const presignUploadBodySchema = z.object({
  purpose: z.enum(['RECITE_AUDIO', 'VISION_PHOTO', 'AVATAR']),
  content_type: z.string().min(1),
  size_bytes: z.number().int().positive(),
});

function requireAccountId(authAccountId: string | undefined): string {
  if (!authAccountId) {
    throw new ApiError('Authentication required', 401, 'UNAUTHORIZED');
  }
  return authAccountId;
}

export function registerMediaRoutes(
  app: FastifyInstance,
  deps: BackendDeps,
  authGuard: AuthPreHandler,
): void {
  app.post(
    '/api/v1/media/presign-upload',
    { preHandler: authGuard },
    async (request, reply) => {
      const accountId = requireAccountId(request.authAccountId);
      const body = presignUploadBodySchema.parse(request.body);

      if (body.purpose === 'RECITE_AUDIO' || body.purpose === 'VISION_PHOTO') {
        if (!deps.quotaAndBreakerService) {
          throw new ApiError(
            'Quota service unavailable',
            503,
            'SERVICE_UNAVAILABLE',
          );
        }

        const resource =
          body.purpose === 'RECITE_AUDIO' ? 'VOICE_SECONDS' : 'PHOTO_COUNT';
        const quota = await deps.quotaAndBreakerService.checkLearnerQuota(
          accountId,
          resource,
          1,
        );

        if (!quota.allowed) {
          if (quota.reason === 'CIRCUIT_OPEN') {
            throw new ApiError(
              'AI grading service is temporarily unavailable',
              503,
              'AI_CIRCUIT_BREAKER_OPEN',
            );
          }
          throw new ApiError(
            'Daily AI quota exceeded',
            429,
            'AI_DAILY_QUOTA_EXCEEDED',
          );
        }
      }

      if (!deps.mediaService) {
        throw new ApiError(
          'Media service unavailable',
          503,
          'SERVICE_UNAVAILABLE',
        );
      }

      const result = await deps.mediaService.presignUpload({
        accountId,
        purpose: body.purpose,
        contentType: body.content_type,
        sizeBytes: body.size_bytes,
      });

      return reply.status(200).send({
        media_key: result.mediaKey,
        upload_url: result.uploadUrl,
        expires_in_sec: result.expiresInSec,
        placeholder_id: result.placeholderId,
      });
    },
  );
}
