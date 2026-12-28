/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import * as fs from 'node:fs';
import * as path from 'node:path';

const routerSource = fs.readFileSync(
  path.resolve(__dirname, '../src/router/index.ts'),
  'utf8'
);

function extractRouteBlock(source: string, routeName: string): string {
  const escaped = routeName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = source.match(
    new RegExp(`\\{[\\s\\S]*?name:\\s*'${escaped}'[\\s\\S]*?meta:\\s*\\{[\\s\\S]*?\\}[\\s\\S]*?\\}`)
  );
  if (!match) {
    throw new Error(`Route block not found for "${routeName}"`);
  }
  return match[0];
}

describe('Phase 1 secondary routes registration', () => {
  const expectedRoutes: Array<{ path: string; name: string; titleKey: string }> = [
    {
      path: '/create/groups/:groupId/tasks',
      name: 'creator-group-tasks',
      titleKey: 'create.tasksTitle',
    },
    {
      path: '/create/groups/:groupId/codes',
      name: 'creator-group-codes',
      titleKey: 'create.codesTitle',
    },
    {
      path: '/create/groups/:groupId/preview',
      name: 'creator-group-preview',
      titleKey: 'create.previewTitle',
    },
    {
      path: '/library/groups/:groupId',
      name: 'library-detail',
      titleKey: 'library.title',
    },
    {
      path: '/me/profile',
      name: 'me-profile',
      titleKey: 'me.profileSettings',
    },
    {
      path: '/me/study-settings',
      name: 'me-study-settings',
      titleKey: 'me.studySettings',
    },
    {
      path: '/me/security',
      name: 'me-security',
      titleKey: 'me.securitySettings',
    },
  ];

  it.each(expectedRoutes)(
    'registers route $name ($path) with requiresAuth=true, showTabBar=false, showBack=true',
    ({ path: routePath, name, titleKey }) => {
      const block = extractRouteBlock(routerSource, name);
      expect(block).toContain(`path: '${routePath}'`);
      expect(block).toContain(`name: '${name}'`);
      expect(block).toContain(`titleKey: '${titleKey}'`);
      expect(block).toContain('requiresAuth: true');
      expect(block).toContain('showTabBar: false');
      expect(block).toContain('showBack: true');
    }
  );
});
