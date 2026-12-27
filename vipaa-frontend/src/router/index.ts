/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { createRouter, createWebHistory } from 'vue-router';
import type { AppTabKey } from '@/components/ui/AppTabBar.vue';
import CreateView from '@/views/CreateView.vue';
import HomeView from '@/views/HomeView.vue';
import LibraryView from '@/views/LibraryView.vue';
import MeView from '@/views/MeView.vue';
import RecordsView from '@/views/RecordsView.vue';

declare module 'vue-router' {
  interface RouteMeta {
    tab?: AppTabKey;
    showTabBar?: boolean;
    showBack?: boolean;
    wideContainer?: boolean;
    titleKey?: string;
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
      component: HomeView,
      meta: {
        tab: 'home',
        showTabBar: true,
        titleKey: 'home.title',
      },
    },
    {
      path: '/library',
      name: 'library',
      component: LibraryView,
      meta: {
        tab: 'library',
        showTabBar: true,
        titleKey: 'library.title',
      },
    },
    {
      path: '/create',
      name: 'create',
      component: CreateView,
      meta: {
        tab: 'create',
        showTabBar: true,
        wideContainer: true,
        titleKey: 'create.title',
      },
    },
    {
      path: '/me',
      name: 'me',
      component: MeView,
      meta: {
        tab: 'me',
        showTabBar: true,
        titleKey: 'me.title',
      },
    },
    {
      path: '/records',
      name: 'records',
      component: RecordsView,
      meta: {
        showTabBar: false,
        showBack: true,
        titleKey: 'records.title',
      },
    },
  ],
});
