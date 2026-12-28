/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { test } from '@playwright/test';
import {
  ROLE_NAMES,
  loginAs,
  storageStatePath,
} from '../fixtures/roles';

for (const role of ROLE_NAMES) {
  test(`authenticate ${role} through the real login UI and persist storage state`, async ({
    page,
  }) => {
    await loginAs(page, role);
    await page.context().storageState({ path: storageStatePath(role) });
  });
}
