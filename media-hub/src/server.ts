/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { createMediaHubApp } from './app.js';
import {
  buildMediaHubDeps,
  createMediaHubRuntime,
} from './composition/mediaHub.composition.js';
import { loadMediaHubEnv } from './config/env.config.js';

export async function startMediaHubServer(): Promise<FastifyInstance> {
  const env = loadMediaHubEnv();
  const runtime = createMediaHubRuntime(env);

  let runtimeClosed = false;
  const closeRuntimeOnce = async (): Promise<void> => {
    if (runtimeClosed) {
      return;
    }
    runtimeClosed = true;
    await runtime.close();
  };

  let app: FastifyInstance;
  try {
    const deps = buildMediaHubDeps(runtime);
    app = await createMediaHubApp(deps);

    app.addHook('onClose', async () => {
      await closeRuntimeOnce();
    });

    await app.listen({ port: env.PORT, host: env.HOST });
  } catch (error) {
    await closeRuntimeOnce().catch(() => undefined);
    throw error;
  }

  let isShuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (isShuttingDown) {
      return;
    }
    isShuttingDown = true;
    app.log.info({ signal }, 'Shutting down Media Hub server');
    try {
      await app.close();
      process.exit(0);
    } catch {
      process.exit(1);
    }
  };

  process.once('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.once('SIGTERM', () => {
    void shutdown('SIGTERM');
  });

  return app;
}

const currentFilePath = fileURLToPath(import.meta.url);
const invokedEntryPath = process.argv[1] ? resolve(process.argv[1]) : '';
if (invokedEntryPath === currentFilePath) {
  startMediaHubServer().catch((error: unknown) => {
    const message =
      error instanceof Error ? error.message : 'Unknown startup error';
    console.error('Failed to start media-hub:', message);
    process.exit(1);
  });
}
