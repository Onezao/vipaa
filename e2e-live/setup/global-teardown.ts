/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { dropDatabase, listE2eDatabases } from '../helpers/db';

export default async function globalTeardown(): Promise<void> {
  const dbName = process.env.E2E_DB_NAME;
  if (typeof dbName !== 'string' || dbName.length === 0) {
    throw new Error('E2E_DB_NAME is not set for globalTeardown');
  }

  await dropDatabase(dbName);

  const residual = await listE2eDatabases();
  if (residual.length > 0) {
    throw new Error(
      `Residual vipaa_e2e_* databases remain after teardown: ${residual.join(', ')}`,
    );
  }

  console.log(`[e2e-live] global-teardown dropped ${dbName}; no vipaa_e2e_* databases remain`);
}
