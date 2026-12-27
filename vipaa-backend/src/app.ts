/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import { VIPAA_SCHEMA } from '@topeetop/vipaa-core';
import { createAuthGuard } from './plugins/authGuard.js';
import { registerErrorHandler } from './plugins/errorHandler.js';
import { registerAttemptRoutes } from './routes/attemptRoutes.js';
import { registerContentRoutes } from './routes/contentRoutes.js';
import { registerLibraryRoutes } from './routes/libraryRoutes.js';
import { registerMediaRoutes } from './routes/mediaRoutes.js';
import { registerStatsRoutes } from './routes/statsRoutes.js';
import { registerStudyRoutes } from './routes/studyRoutes.js';
import type { BackendDeps } from './types/deps.js';

export async function buildApp(deps: BackendDeps = {}): Promise<FastifyInstance> {
  const app = Fastify({ logger: true });
  await app.register(cors, { origin: true, credentials: true });

  registerErrorHandler(app);
  const authGuard = createAuthGuard(deps);

  app.get('/health', async () => {
    return {
      status: 'ok',
      service: 'vipaa-backend',
      schema: VIPAA_SCHEMA,
    };
  });

  await registerMediaRoutes(app, deps, authGuard);
  await registerAttemptRoutes(app, deps, authGuard);
  await registerStatsRoutes(app, deps, authGuard);
  await registerStudyRoutes(app, deps, authGuard);
  await registerContentRoutes(app, deps, authGuard);
  await registerLibraryRoutes(app, deps, authGuard);

  return app;
}

const isDirectRun = require.main === module;
if (isDirectRun) {
  const port = Number(process.env.PORT ?? 8080);
  const host = process.env.HOST ?? '0.0.0.0';
  buildApp()
    .then((app) => app.listen({ port, host }))
    .catch((error: unknown) => {
      console.error('Failed to start vipaa-backend:', error);
      process.exit(1);
    });
}
