/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyReply, FastifyRequest } from 'fastify';
import { ApiError } from '@topeetop/shared-core';
import type { BackendDeps } from '../composition/backend.composition.js';
import { requireAccountId } from '../middlewares/auth.middleware.js';

export interface PresignUploadInput {
  purpose: 'RECITE_AUDIO' | 'VISION_PHOTO' | 'AVATAR';
  content_type: string;
  size_bytes: number;
}

export class MediaController {
  constructor(private readonly deps: BackendDeps) {}

  async presignUpload(
    request: FastifyRequest,
    reply: FastifyReply,
    body: PresignUploadInput,
  ): Promise<FastifyReply> {
    const accountId = requireAccountId(request.authAccountId);

    if (body.purpose === 'RECITE_AUDIO' || body.purpose === 'VISION_PHOTO') {
      if (!this.deps.quotaAndBreakerService) {
        throw new ApiError(
          'Quota service unavailable',
          503,
          'SERVICE_UNAVAILABLE',
        );
      }

      const resource =
        body.purpose === 'RECITE_AUDIO' ? 'VOICE_SECONDS' : 'PHOTO_COUNT';
      const quota = await this.deps.quotaAndBreakerService.checkLearnerQuota(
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

    if (!this.deps.mediaService) {
      throw new ApiError(
        'Media service unavailable',
        503,
        'SERVICE_UNAVAILABLE',
      );
    }

    const result = await this.deps.mediaService.presignUpload({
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
  }
}
