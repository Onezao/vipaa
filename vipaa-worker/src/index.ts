/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import Fastify, { type FastifyInstance } from 'fastify';
import { VIPAA_SCHEMA } from '@topeetop/vipaa-core';

export async function buildWorkerApp(): Promise<FastifyInstance> {
  const app = Fastify({ logger: true });

  app.get('/health', async () => {
    return {
      status: 'ok',
      service: 'vipaa-worker',
      schema: VIPAA_SCHEMA,
    };
  });

  return app;
}

const isDirectRun = require.main === module;
if (isDirectRun) {
  const port = Number(process.env.PORT ?? 8082);
  const host = process.env.HOST ?? '0.0.0.0';
  buildWorkerApp()
    .then((app) => app.listen({ port, host }))
    .catch((error: unknown) => {
      console.error('Failed to start vipaa-worker:', error);
      process.exit(1);
    });
}
