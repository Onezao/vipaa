/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { createRouter, createWebHistory } from 'vue-router';
import {
  AUTH_TOKEN_STORAGE_KEY,
  installAuthGuard,
  resolveAuthRedirect,
} from './guard';
import type { AppTabKey } from '@/components/ui/AppTabBar.vue';

declare module 'vue-router' {
  interface RouteMeta {
    tab?: AppTabKey;
    showTabBar?: boolean;
    showBack?: boolean;
    wideContainer?: boolean;
    titleKey?: string;
    requiresAuth?: boolean;
  }
}

export { AUTH_TOKEN_STORAGE_KEY, installAuthGuard, resolveAuthRedirect };

function readDefaultAuthenticated(): boolean {
  try {
    if (typeof globalThis.localStorage === 'undefined') {
      return false;
    }
    const token = globalThis.localStorage.getItem(AUTH_TOKEN_STORAGE_KEY);
    return typeof token === 'string' && token.length > 0;
  } catch {
    return false;
  }
}

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    {
      path: '/',
      redirect: '/home',
    },
    {
      path: '/home',
      name: 'home',
      component: () => import('@/views/HomeView.vue'),
      meta: {
        tab: 'home',
        showTabBar: true,
        titleKey: 'home.title',
        requiresAuth: true,
      },
    },
    {
      path: '/library',
      name: 'library',
      component: () => import('@/views/LibraryView.vue'),
      meta: {
        tab: 'library',
        showTabBar: true,
        titleKey: 'library.title',
        requiresAuth: true,
      },
    },
    {
      path: '/create',
      name: 'create',
      component: () => import('@/views/CreateView.vue'),
      meta: {
        tab: 'create',
        showTabBar: true,
        wideContainer: true,
        titleKey: 'create.title',
        requiresAuth: true,
      },
    },
    {
      path: '/me',
      name: 'me',
      component: () => import('@/views/MeView.vue'),
      meta: {
        tab: 'me',
        showTabBar: true,
        titleKey: 'me.title',
        requiresAuth: true,
      },
    },
    {
      path: '/records',
      name: 'records',
      component: () => import('@/views/RecordsView.vue'),
      meta: {
        showTabBar: false,
        showBack: true,
        titleKey: 'records.title',
        requiresAuth: true,
      },
    },
    {
      path: '/auth/login',
      name: 'auth-login',
      component: () => import('@/views/auth/LoginView.vue'),
      meta: {
        showTabBar: false,
        showBack: false,
        titleKey: 'auth.loginTitle',
        requiresAuth: false,
      },
    },
    {
      path: '/auth/register',
      name: 'auth-register',
      component: () => import('@/views/auth/RegisterView.vue'),
      meta: {
        showTabBar: false,
        showBack: true,
        titleKey: 'auth.registerTitle',
        requiresAuth: false,
      },
    },
    {
      path: '/auth/reset-password',
      name: 'auth-reset-password',
      component: () => import('@/views/auth/ResetPasswordView.vue'),
      meta: {
        showTabBar: false,
        showBack: true,
        titleKey: 'auth.resetTitle',
        requiresAuth: false,
      },
    },
    {
      path: '/study/:taskId',
      name: 'study',
      component: () => import('@/views/study/StudyView.vue'),
      meta: {
        showTabBar: false,
        showBack: true,
        titleKey: 'study.defaultVoiceTitle',
        requiresAuth: true,
      },
    },
  ],
});

installAuthGuard(router, readDefaultAuthenticated);
