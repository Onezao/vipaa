/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import Fastify, { type FastifyInstance } from 'fastify';
import { VIPAA_SCHEMA } from '@topeetop/vipaa-core';
import type { AccountDeletionCompensationHandler } from './jobs/accountDeletionCompensation.job.js';
import type { MediaCleanupHandler } from './jobs/mediaCleanup.job.js';
import type { TtsGenerationHandler } from './jobs/ttsGeneration.job.js';
import type { TtsDeferredSweepHandler } from './jobs/types.js';
import { registerInternalJobsRoutes } from './routes/internalJobs.routes.js';

export interface WorkerAppDependencies {
  internalAuthSecrets?: ReadonlyArray<string | undefined>;
  mediaCleanupHandler?: MediaCleanupHandler;
  accountDeletionCompensationHandler?: AccountDeletionCompensationHandler;
  ttsGenerationHandler?: TtsGenerationHandler;
  ttsDeferredSweepHandler?: TtsDeferredSweepHandler;
  onClose?: () => Promise<void>;
}

export async function createWorkerApp(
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

  registerInternalJobsRoutes(app, {
    internalAuthSecrets: deps.internalAuthSecrets ?? [],
    mediaCleanupHandler: deps.mediaCleanupHandler,
    accountDeletionCompensationHandler: deps.accountDeletionCompensationHandler,
    ttsGenerationHandler: deps.ttsGenerationHandler,
    ttsDeferredSweepHandler: deps.ttsDeferredSweepHandler,
  });

  if (deps.onClose) {
    app.addHook('onClose', async () => {
      await deps.onClose?.();
    });
  }

  return app;
}

export const buildWorkerApp = createWorkerApp;
