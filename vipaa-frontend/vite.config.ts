/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import vue from '@vitejs/plugin-vue';
import { VitePWA } from 'vite-plugin-pwa';

type AppEnv = 'test' | 'product';

interface EnvIdentity {
  name: string;
  shortName: string;
  themeColor: string;
  backgroundColor: string;
  manifestId: string;
}

const packageJson = JSON.parse(
  readFileSync(path.resolve(__dirname, 'package.json'), 'utf8')
) as { version: string };
const appVersion = packageJson.version;

const envIdentity: Record<AppEnv, EnvIdentity> = {
  test: {
    name: 'Vipaa 测试',
    shortName: 'Vipaa Test',
    themeColor: '#f59e0b',
    backgroundColor: '#fffbeb',
    manifestId: '/vipaa-test/',
  },
  product: {
    name: 'Vipaa 智能学习助手',
    shortName: 'Vipaa',
    themeColor: '#4f46e5',
    backgroundColor: '#f8fafc',
    manifestId: '/vipaa-product/',
  },
};

export default defineConfig(({ command }) => {
  const rawAppEnv = process.env.APP_ENV ?? (command === 'serve' ? 'test' : 'product');
  if (rawAppEnv !== 'test' && rawAppEnv !== 'product') {
    throw new Error(`Invalid APP_ENV "${rawAppEnv}". Expected "test" or "product".`);
  }
  const appEnv: AppEnv = rawAppEnv;
  const identity = envIdentity[appEnv];

  const htmlEnvPlugin: Plugin = {
    name: 'vipaa-html-env',
    transformIndexHtml(html) {
      return html
        .replace(/__APP_NAME__/g, identity.name)
        .replace(/__APP_THEME_COLOR__/g, identity.themeColor);
    },
  };

  return {
    plugins: [
      vue(),
      htmlEnvPlugin,
      VitePWA({
        filename: 'sw.js',
        manifestFilename: 'manifest.webmanifest',
        registerType: 'autoUpdate',
        injectRegister: null,
        manifest: {
          id: identity.manifestId,
          lang: 'zh-CN',
          name: identity.name,
          short_name: identity.shortName,
          theme_color: identity.themeColor,
          background_color: identity.backgroundColor,
          start_url: '/',
          scope: '/',
          display: 'standalone',
        },
        workbox: {
          clientsClaim: true,
          skipWaiting: true,
          cleanupOutdatedCaches: true,
          cacheId: `vipaa-${appEnv}-${appVersion}`,
          navigateFallback: '/index.html',
          navigateFallbackDenylist: [/^\/api\//, /^\/openapi\//, /^\/internal\//],
        },
        devOptions: { enabled: false },
      }),
    ],
    define: {
      __APP_VERSION__: JSON.stringify(appVersion),
      APP_ENV: JSON.stringify(appEnv),
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src'),
      },
    },
    server: {
      port: 5174,
      host: '0.0.0.0',
      proxy: {
        '/api': {
          target: 'http://localhost:8080',
          changeOrigin: true,
        },
      },
    },
  };
});
