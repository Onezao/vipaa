/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import { VIPAA_SCHEMA } from '@topeetop/vipaa-core';

export async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({ logger: true });
  await app.register(cors, { origin: true, credentials: true });

  app.get('/health', async () => {
    return {
      status: 'ok',
      service: 'vipaa-backend',
      schema: VIPAA_SCHEMA,
    };
  });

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
