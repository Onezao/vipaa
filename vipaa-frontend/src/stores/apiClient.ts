/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { AuthSessionClient } from '@/api/authSession';
import { createApiClient, type ApiClient } from '@/api/client';

let apiClientInstance: ApiClient | null = null;
let authSessionInstance: AuthSessionClient | null = null;

export function getVipaaAuthSession(): AuthSessionClient {
  if (!authSessionInstance) {
    authSessionInstance = new AuthSessionClient();
  }
  return authSessionInstance;
}

export function getVipaaApiClient(): ApiClient {
  if (!apiClientInstance) {
    apiClientInstance = createApiClient({
      sessionClient: getVipaaAuthSession(),
    });
  }
  return apiClientInstance;
}

export function setVipaaApiClient(client: ApiClient | null): void {
  apiClientInstance = client;
}
