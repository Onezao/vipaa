/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import {
  buildWorkerApp,
  createWorkerApp,
  type WorkerAppDependencies,
} from './app.js';
import {
  buildRuntimeDependencies,
  type BuildRuntimeDependenciesOptions,
} from './composition/workerRuntime.composition.js';
import { loadWorkerEnv } from './config/env.config.js';
import { WORKER_CRON_JOBS } from './scheduler.js';

export {
  createWorkerApp,
  buildWorkerApp,
  buildRuntimeDependencies,
  WORKER_CRON_JOBS,
  type WorkerAppDependencies,
  type BuildRuntimeDependenciesOptions,
};

const isDirectRun = require.main === module;
if (isDirectRun) {
  const env = loadWorkerEnv();
  const deps = buildRuntimeDependencies(env);

  createWorkerApp({
    ...deps,
    internalAuthSecrets: [
      env.TASK_RELAY_CALLBACK_TOKEN,
      env.INTERNAL_API_SECRET,
    ],
  })
    .then((app) => {
      const shutdown = async () => {
        await app.close();
        process.exit(0);
      };
      process.once('SIGTERM', () => {
        void shutdown();
      });
      process.once('SIGINT', () => {
        void shutdown();
      });
      return app.listen({ port: env.PORT, host: env.HOST });
    })
    .catch((error: unknown) => {
      console.error('Failed to start vipaa-worker:', error);
      process.exit(1);
    });
}
