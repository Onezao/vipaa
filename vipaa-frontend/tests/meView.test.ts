/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import * as fs from 'node:fs';
import * as path from 'node:path';
import { AUTH_TOKEN_STORAGE_KEY } from '@/router/guard';
import { performMeLogout, resolveProfileDisplayName } from '@/utils/meProfile';

describe('MeView profile display and logout helpers', () => {
  it('prefers non-empty trimmed nickname over account_id fallback and guest label', () => {
    const formatFallback = (accountId: string): string => `User ${accountId}`;

    expect(
      resolveProfileDisplayName(
        {
          account_id: 'acc123456789',
          nickname: '  Alice  ',
          bio: null,
          gender: null,
          locale: 'zh-CN',
        },
        formatFallback,
        'Guest'
      )
    ).toBe('Alice');

    expect(
      resolveProfileDisplayName(
        {
          account_id: 'acc123456789',
          nickname: '   ',
          bio: null,
          gender: null,
          locale: 'en-US',
        },
        formatFallback,
        'Guest'
      )
    ).toBe('User acc123456789');

    expect(
      resolveProfileDisplayName(
        {
          account_id: 'acc123456789',
          nickname: null,
          bio: null,
          gender: null,
          locale: null,
        },
        formatFallback,
        'Guest'
      )
    ).toBe('User acc123456789');

    expect(resolveProfileDisplayName(null, formatFallback, 'Guest')).toBe('Guest');
  });

  it('calls logout endpoint best-effort, clears token and storage, and redirects to login', async () => {
    const fetchCalls: Array<{ input: string; init?: RequestInit }> = [];
    let currentToken: string | null = 'tok_secret_123';
    const removedKeys: string[] = [];
    const redirectedPaths: string[] = [];
    let profileReset = false;

    await performMeLogout({
      sessionClient: {
        getAccessToken: () => currentToken,
        setAccessToken: (token) => {
          currentToken = token;
        },
      },
      tokenStorageKey: AUTH_TOKEN_STORAGE_KEY,
      fetchImpl: async (input, init) => {
        fetchCalls.push({ input, init });
        return new Response(null, { status: 204 });
      },
      storage: {
        removeItem: (key) => {
          removedKeys.push(key);
        },
      },
      onBeforeRedirect: () => {
        profileReset = true;
      },
      replaceRoute: async (targetPath) => {
        redirectedPaths.push(targetPath);
      },
    });

    expect(fetchCalls).toHaveLength(1);
    expect(fetchCalls[0].input).toBe('/api/auth/v1/logout');
    expect(fetchCalls[0].init?.method).toBe('POST');
    expect(currentToken).toBeNull();
    expect(removedKeys).toEqual([AUTH_TOKEN_STORAGE_KEY]);
    expect(profileReset).toBe(true);
    expect(redirectedPaths).toEqual(['/auth/login']);
  });

  it('still clears local session and redirects when logout request rejects', async () => {
    let currentToken: string | null = 'tok_secret_456';
    const removedKeys: string[] = [];
    const redirectedPaths: string[] = [];

    await performMeLogout({
      sessionClient: {
        getAccessToken: () => currentToken,
        setAccessToken: (token) => {
          currentToken = token;
        },
      },
      tokenStorageKey: AUTH_TOKEN_STORAGE_KEY,
      fetchImpl: async () => {
        throw new Error('network down');
      },
      storage: {
        removeItem: (key) => {
          removedKeys.push(key);
        },
      },
      replaceRoute: async (targetPath) => {
        redirectedPaths.push(targetPath);
      },
    });

    expect(currentToken).toBeNull();
    expect(removedKeys).toEqual([AUTH_TOKEN_STORAGE_KEY]);
    expect(redirectedPaths).toEqual(['/auth/login']);
  });

  it('wires MeView onMounted fetchProfile, displayName, and logout handler', () => {
    const source = fs.readFileSync(
      path.resolve(__dirname, '../src/views/MeView.vue'),
      'utf8'
    );

    expect(source).toContain('onMounted(');
    expect(source).toContain('Boolean(getVipaaAuthSession().getAccessToken())');
    expect(source).toContain('studySettingsStore.fetchProfile()');
    expect(source).toContain('{{ displayName }}');
    expect(source).not.toContain("{{ t('me.guestName') }}");
    expect(source).toContain('@click="handleLogout"');
  });
});
