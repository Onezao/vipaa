/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import {
  createVipaaRuntime,
  VIPAA_SCHEMA,
  type VipaaRuntime,
} from '@topeetop/vipaa-core';
import { authAccountPolicyGuard } from './plugins/authAccountPolicy.js';
import { createAuthGuard } from './plugins/authGuard.js';
import { registerErrorHandler } from './plugins/errorHandler.js';
import { registerAccountRoutes } from './routes/accountRoutes.js';
import { registerAttemptRoutes } from './routes/attemptRoutes.js';
import { registerContentRoutes } from './routes/contentRoutes.js';
import { registerGradingRoutes } from './routes/gradingRoutes.js';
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
    let dbStatus: 'connected' | 'not_configured' | 'error' = 'not_configured';
    if (deps.quotaAndBreakerService) {
      try {
        await deps.quotaAndBreakerService.getSystemConfig();
        dbStatus = 'connected';
      } catch {
        dbStatus = 'error';
      }
    }
    return {
      status: dbStatus === 'error' ? 'degraded' : 'ok',
      service: 'vipaa-backend',
      schema: VIPAA_SCHEMA,
      db: dbStatus,
    };
  });

  if (deps.authCorePlugin) {
    app.addHook('preHandler', authAccountPolicyGuard);
    await app.register(deps.authCorePlugin, { prefix: '/api/auth/v1' });
  }
  if (deps.jwksPlugin) {
    await app.register(deps.jwksPlugin, { prefix: '/api/auth/.well-known' });
  }

  await registerAccountRoutes(app, deps, authGuard);
  await registerMediaRoutes(app, deps, authGuard);
  await registerGradingRoutes(app, deps, authGuard);
  await registerAttemptRoutes(app, deps, authGuard);
  await registerStatsRoutes(app, deps, authGuard);
  await registerStudyRoutes(app, deps, authGuard);
  await registerContentRoutes(app, deps, authGuard);
  await registerLibraryRoutes(app, deps, authGuard);

  return app;
}

export function buildBackendDepsFromRuntime(
  runtime: VipaaRuntime,
  overrides: Partial<BackendDeps> = {},
): BackendDeps {
  return {
    quotaAndBreakerService: runtime.quotaAndBreakerService,
    mediaService: runtime.mediaService,
    gradingOrchestratorService: runtime.gradingOrchestratorService,
    accountLifecycleService: runtime.accountLifecycleService,
    taskGroupService: runtime.taskGroupService,
    subscriptionCodeService: runtime.subscriptionCodeService,
    subscriptionLibraryService: runtime.subscriptionLibraryService,
    taskProgressService: runtime.taskProgressService,
    studyQueueService: runtime.studyQueueService,
    studyHeartbeatService: runtime.studyHeartbeatService,
    studyStatsService: runtime.studyStatsService,
    studyRecordQueryService: runtime.studyRecordQueryService,
    loadGradingStepContext: (input) => runtime.loadGradingStepContext(input),
    ...overrides,
  };
}

const isDirectRun = require.main === module;
if (isDirectRun) {
  const port = Number(process.env.PORT ?? 8080);
  const host = process.env.HOST ?? '0.0.0.0';
  const dbUrl = process.env.DB_URL;
  const runtime = dbUrl
    ? createVipaaRuntime({
        dbUrl,
        s3Bucket: process.env.S3_BUCKET,
        s3Region: process.env.S3_REGION,
        s3Endpoint: process.env.S3_ENDPOINT,
        s3AccessKeyId: process.env.S3_ACCESS_KEY_ID,
        s3SecretAccessKey: process.env.S3_SECRET_ACCESS_KEY,
      })
    : undefined;

  const deps: BackendDeps = runtime
    ? buildBackendDepsFromRuntime(runtime)
    : {};

  buildApp(deps)
    .then((app) => {
      if (runtime) {
        app.addHook('onClose', async () => {
          await runtime.close();
        });
      }
      return app.listen({ port, host });
    })
    .catch((error: unknown) => {
      console.error('Failed to start vipaa-backend:', error);
      process.exit(1);
    });
}
