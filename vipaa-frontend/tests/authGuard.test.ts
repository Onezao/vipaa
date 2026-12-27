/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { NavigationGuardWithThis, Router } from 'vue-router';
import {
  AUTH_TOKEN_STORAGE_KEY,
  installAuthGuard,
  resolveAuthRedirect,
} from '@/router/authGuard';

describe('authGuard', () => {
  it('exports the expected auth token storage key', () => {
    expect(AUTH_TOKEN_STORAGE_KEY).toBe('vipaa_access_token');
  });

  it('redirects unauthenticated users from protected routes to login with redirect query', () => {
    expect(
      resolveAuthRedirect(
        { path: '/home', fullPath: '/home', meta: { requiresAuth: true } },
        false
      )
    ).toEqual({
      path: '/auth/login',
      query: { redirect: '/home' },
    });

    expect(
      resolveAuthRedirect(
        { path: '/study/abc', fullPath: '/study/abc?x=1', meta: { requiresAuth: true } },
        false
      )
    ).toEqual({
      path: '/auth/login',
      query: { redirect: '/study/abc?x=1' },
    });
  });

  it('allows authenticated access to protected routes and redirects away from /auth/* routes', () => {
    expect(
      resolveAuthRedirect(
        { path: '/home', fullPath: '/home', meta: { requiresAuth: true } },
        true
      )
    ).toBeNull();

    expect(
      resolveAuthRedirect(
        { path: '/auth/login', fullPath: '/auth/login', meta: { requiresAuth: false } },
        true
      )
    ).toBe('/home');
  });

  it('allows unauthenticated access to public auth pages', () => {
    expect(
      resolveAuthRedirect(
        { path: '/auth/register', fullPath: '/auth/register', meta: { requiresAuth: false } },
        false
      )
    ).toBeNull();
  });

  it('installs a beforeEach navigation guard on the router', () => {
    let registeredGuard: NavigationGuardWithThis<undefined> | null = null;
    const mockRouter = {
      beforeEach: (guard: NavigationGuardWithThis<undefined>) => {
        registeredGuard = guard;
        return () => undefined;
      },
    } as unknown as Router;

    let authed = false;
    installAuthGuard(mockRouter, () => authed);

    expect(registeredGuard).not.toBeNull();
    const runGuard = registeredGuard as unknown as (
      to: { path: string; fullPath: string; meta: { requiresAuth?: boolean } }
    ) => unknown;

    expect(
      runGuard({ path: '/home', fullPath: '/home', meta: { requiresAuth: true } })
    ).toEqual({ path: '/auth/login', query: { redirect: '/home' } });

    authed = true;
    expect(
      runGuard({ path: '/home', fullPath: '/home', meta: { requiresAuth: true } })
    ).toBe(true);
  });
});
