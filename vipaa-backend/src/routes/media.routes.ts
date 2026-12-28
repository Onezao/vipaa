/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type {
  AuthPreHandler,
  BackendDeps,
} from '../composition/backend.composition.js';
import { MediaController } from '../controllers/MediaController.js';

const presignUploadBodySchema = z.object({
  purpose: z.enum(['RECITE_AUDIO', 'VISION_PHOTO', 'AVATAR']),
  content_type: z.string().min(1),
  size_bytes: z.number().int().positive(),
});

export function registerMediaRoutes(
  app: FastifyInstance,
  deps: BackendDeps,
  authGuard: AuthPreHandler,
): void {
  const controller = new MediaController(deps);

  app.post(
    '/api/vipaa/v1/media/presign-upload',
    { preHandler: authGuard },
    async (request, reply) => {
      const body = presignUploadBodySchema.parse(request.body);
      return controller.presignUpload(request, reply, body);
    },
  );
}
