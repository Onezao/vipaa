/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { DbClient } from '../../db/BaseMapper.js';
import type { UserProfileMapper } from '../../db/UserProfileMapper.js';

export async function isActivePermanentRootAdmin(
  userProfileMapper: UserProfileMapper | undefined,
  accountId: string,
  client?: DbClient,
): Promise<boolean> {
  if (!userProfileMapper) {
    return false;
  }
  const profile = await userProfileMapper.findByAccountId(accountId, client);
  return (
    profile !== null &&
    profile.is_permanent_root_admin === true &&
    profile.account_status === 'ACTIVE'
  );
}
