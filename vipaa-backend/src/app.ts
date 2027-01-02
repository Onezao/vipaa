/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import {
  serializerCompiler,
  validatorCompiler,
} from 'fastify-type-provider-zod';
import { VIPAA_SCHEMA } from '@topeetop/vipaa-core';
import { createTtsJobEnqueuerAdapter } from './adapters/taskRelay.adapter.js';
import {
  buildBackendDepsFromRuntime,
  createBackendRuntimeFromEnv,
  createTtsTaskEnqueuerFromEnv,
  type BackendDeps,
} from './composition/backend.composition.js';
import { loadBackendEnv } from './config/env.config.js';
import { createAuthMiddleware } from './middlewares/auth.middleware.js';
import { authAccountPolicyGuard } from './plugins/authAccountPolicy.js';
import {
  createAccessTokenVerifier,
  createJwtProviderFromConfig,
  decorateJwtContainer,
  registerAuthCorePlugin,
} from './plugins/authCore.plugin.js';
import { registerErrorHandler } from './plugins/errorHandler.plugin.js';
import { registerAccountRoutes } from './routes/account.routes.js';
import { registerAttemptRoutes } from './routes/attempt.routes.js';
import { registerContentRoutes } from './routes/content.routes.js';
import { registerGradingRoutes } from './routes/grading.routes.js';
import { registerLibraryRoutes } from './routes/library.routes.js';
import { registerMediaRoutes } from './routes/media.routes.js';
import { registerStatsRoutes } from './routes/stats.routes.js';
import { registerStudyRoutes } from './routes/study.routes.js';
import { registerTtsRoutes } from './routes/tts.routes.js';

export { buildBackendDepsFromRuntime };

export async function buildApp(deps: BackendDeps = {}): Promise<FastifyInstance> {
  const app = Fastify({ logger: true });
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  await app.register(cors, { origin: true, credentials: true });

  registerErrorHandler(app);
  if (deps.jwtProvider) {
    decorateJwtContainer(app, deps.jwtProvider);
  }
  const authGuard = createAuthMiddleware(deps);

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
  await registerTtsRoutes(app, deps, authGuard);

  return app;
}

const isDirectRun = require.main === module;
if (isDirectRun) {
  const env = loadBackendEnv();
  const ttsTaskEnqueuer = createTtsTaskEnqueuerFromEnv(env);
  const ttsJobEnqueuer = ttsTaskEnqueuer
    ? createTtsJobEnqueuerAdapter(ttsTaskEnqueuer)
    : undefined;
  const runtime = createBackendRuntimeFromEnv(env, { ttsJobEnqueuer });
  const jwtProvider = createJwtProviderFromConfig(env);
  const verifyAccessToken = jwtProvider
    ? createAccessTokenVerifier(jwtProvider)
    : undefined;
  const deps: BackendDeps = runtime
    ? buildBackendDepsFromRuntime(runtime, {
        verifyAccessToken,
        jwtProvider: jwtProvider ?? undefined,
        ttsTaskEnqueuer,
      })
    : {
        verifyAccessToken,
        jwtProvider: jwtProvider ?? undefined,
        ttsTaskEnqueuer,
      };

  buildApp(deps)
    .then(async (app) => {
      if (env.MOUNT_AUTH_PLUGIN && runtime) {
        await registerAuthCorePlugin(app, env, {
          executeQuery: (sql, params) => runtime.db.executeQuery(sql, params),
        });
      }
      if (runtime) {
        app.addHook('onClose', async () => {
          await runtime.close();
        });
      }
      return app.listen({ port: env.PORT, host: env.HOST });
    })
    .catch((error: unknown) => {
      console.error('Failed to start vipaa-backend:', error);
      process.exit(1);
    });
}
