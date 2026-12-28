/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { Router } from 'vue-router';

export const AUTH_TOKEN_STORAGE_KEY = 'vipaa_access_token';

const BACK_FALLBACK_PREFIXES: ReadonlyArray<readonly [string, string]> = [
  ['/me/', '/me'],
  ['/create/', '/create'],
  ['/library/', '/library'],
  ['/auth/', '/auth/login'],
];

/**
 * Resolve the parent fallback route path when navigating back from a secondary page.
 */
export function resolveBackFallback(path: string): string {
  if (path === '/records') {
    return '/me';
  }
  for (const [prefix, fallback] of BACK_FALLBACK_PREFIXES) {
    if (path.startsWith(prefix)) {
      return fallback;
    }
  }
  return '/home';
}

export interface AuthRedirectTarget {
  path: string;
  query: {
    redirect: string;
  };
}

export interface AuthGuardRoute {
  path: string;
  fullPath: string;
  meta: {
    requiresAuth?: boolean;
  };
}

export function resolveAuthRedirect(
  to: AuthGuardRoute,
  isAuthenticated: boolean
): string | AuthRedirectTarget | null {
  if (to.meta.requiresAuth && !isAuthenticated) {
    return {
      path: '/auth/login',
      query: { redirect: to.fullPath },
    };
  }
  if (to.path.startsWith('/auth/') && isAuthenticated) {
    return '/home';
  }
  return null;
}

export function installAuthGuard(targetRouter: Router, isAuthenticated: () => boolean): void {
  targetRouter.beforeEach((to) => {
    const redirect = resolveAuthRedirect(to, isAuthenticated());
    if (redirect !== null) {
      return redirect;
    }
    return true;
  });
}
