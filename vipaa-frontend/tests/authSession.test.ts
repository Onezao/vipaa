/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import {
  AuthSessionClient,
  AuthSessionError,
  type AuthInvalidationCode,
  type FetchLike,
} from '@/api/authSession';

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json',
    },
  });
}

describe('AuthSessionClient', () => {
  it('stores access token in memory and notifies onTokenChanged', () => {
    const observedTokens: Array<string | null> = [];
    const client = new AuthSessionClient({
      onTokenChanged: (token) => {
        observedTokens.push(token);
      },
    });

    expect(client.getAccessToken()).toBeNull();
    client.setAccessToken('tok_initial');
    expect(client.getAccessToken()).toBe('tok_initial');
    client.logout();
    expect(client.getAccessToken()).toBeNull();
    expect(client.isAuthReady()).toBe(true);
    expect(observedTokens).toEqual(['tok_initial', null]);
  });

  it('performs single-flight refresh on concurrent 401 TOKEN_EXPIRED responses without hardcoded external domains', async () => {
    const requestedUrls: string[] = [];
    let refreshCallCount = 0;

    const fetchImpl: FetchLike = async (input, init) => {
      requestedUrls.push(input);
      const headers = new Headers(init?.headers);
      const authHeader = headers.get('Authorization');

      if (input.includes('/api/auth/v1/token')) {
        refreshCallCount += 1;
        await new Promise((resolve) => setTimeout(resolve, 10));
        expect(headers.get('X-Requested-With')).toBe('vipaa-pwa');
        return jsonResponse({ accessToken: 'tok_refreshed' }, 200);
      }

      if (authHeader === 'Bearer tok_expired') {
        return jsonResponse(
          { code: 'TOKEN_EXPIRED', message: 'Access token expired' },
          401
        );
      }

      if (authHeader === 'Bearer tok_refreshed') {
        return jsonResponse({ ok: true, path: input }, 200);
      }

      return jsonResponse({ code: 'UNAUTHORIZED', message: 'Missing token' }, 401);
    };

    const client = new AuthSessionClient({ fetchImpl });
    client.setAccessToken('tok_expired');

    const [first, second] = await Promise.all([
      client.request<{ ok: boolean; path: string }>('/api/vipaa/v1/tasks'),
      client.request<{ ok: boolean; path: string }>('/api/vipaa/v1/profile'),
    ]);

    expect(first).toEqual({ ok: true, path: '/api/vipaa/v1/tasks' });
    expect(second).toEqual({ ok: true, path: '/api/vipaa/v1/profile' });
    expect(refreshCallCount).toBe(1);
    expect(client.getAccessToken()).toBe('tok_refreshed');
    for (const url of requestedUrls) {
      expect(url).not.toContain('topee.' + 'top');
    }
  });

  it('clears token and invokes onSessionInvalidated when refresh fails with REFRESH_EXPIRED', async () => {
    const invalidatedCodes: AuthInvalidationCode[] = [];

    const fetchImpl: FetchLike = async (input) => {
      if (input.includes('/api/auth/v1/token')) {
        return jsonResponse(
          { code: 'REFRESH_EXPIRED', message: 'Refresh token expired' },
          401
        );
      }
      return jsonResponse({ code: 'TOKEN_EXPIRED', message: 'Expired' }, 401);
    };

    const client = new AuthSessionClient({
      fetchImpl,
      onSessionInvalidated: (code) => {
        invalidatedCodes.push(code);
      },
    });
    client.setAccessToken('tok_stale');

    await expect(client.request('/api/vipaa/v1/protected')).rejects.toBeInstanceOf(AuthSessionError);
    expect(client.getAccessToken()).toBeNull();
    expect(invalidatedCodes).toEqual(['REFRESH_EXPIRED']);
  });
});
