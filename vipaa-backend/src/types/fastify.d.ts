/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import 'fastify';

declare module 'fastify' {
  interface FastifyRequest {
    authAccountId?: string;
  }
}
