/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { UserProfile } from '@/stores/studySettings.store';

export interface LogoutSessionLike {
  getAccessToken(): string | null;
  setAccessToken(token: string | null): void;
}

export interface StorageLike {
  removeItem(key: string): void;
}

export interface PerformMeLogoutOptions {
  sessionClient: LogoutSessionLike;
  tokenStorageKey: string;
  fetchImpl?: (input: string, init?: RequestInit) => Promise<Response>;
  storage?: StorageLike | null;
  onBeforeRedirect?: () => void;
  replaceRoute: (path: string) => Promise<unknown>;
}

export function resolveProfileDisplayName(
  profile: UserProfile | null | undefined,
  formatAccountFallback: (accountId: string) => string,
  guestLabel: string
): string {
  const nickname = profile?.nickname?.trim();
  if (nickname && nickname.length > 0) {
    return nickname;
  }
  if (profile?.account_id) {
    return formatAccountFallback(profile.account_id);
  }
  return guestLabel;
}

export async function performMeLogout(options: PerformMeLogoutOptions): Promise<void> {
  const fetchFn =
    options.fetchImpl ??
    ((input: string, init?: RequestInit) => globalThis.fetch(input, init));

  try {
    const headers: Record<string, string> = {
      'X-Requested-With': 'vipaa-pwa',
    };
    const accessToken = options.sessionClient.getAccessToken();
    if (accessToken) {
      headers.Authorization = `Bearer ${accessToken}`;
    }
    await fetchFn('/api/auth/v1/logout', {
      method: 'POST',
      credentials: 'same-origin',
      headers,
    });
  } catch {
    // Best-effort server logout; always clear local session and redirect.
  }

  options.sessionClient.setAccessToken(null);

  const storage =
    options.storage !== undefined
      ? options.storage
      : typeof globalThis.localStorage !== 'undefined'
        ? globalThis.localStorage
        : null;
  try {
    storage?.removeItem(options.tokenStorageKey);
  } catch {
    // Ignore storage access errors in restricted environments.
  }

  options.onBeforeRedirect?.();
  await options.replaceRoute('/auth/login');
}
