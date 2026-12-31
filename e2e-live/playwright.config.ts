/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium, defineConfig } from '@playwright/test';

const runId =
  process.env.E2E_RUN_ID ??
  `r${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`;
process.env.E2E_RUN_ID = runId;
process.env.E2E_DB_NAME = process.env.E2E_DB_NAME ?? `vipaa_e2e_${runId}`;

if (!/^vipaa_e2e_[a-z0-9_]+$/.test(process.env.E2E_DB_NAME)) {
  throw new Error(
    `Invalid E2E_DB_NAME "${process.env.E2E_DB_NAME}": must match /^vipaa_e2e_[a-z0-9_]+$/`,
  );
}

const REPO_ROOT = path.resolve(__dirname, '..');
const SERVE_SCRIPT = 'node_modules/.bin/tsx e2e-live/setup/serve.ts';

function findCachedChromium(): string | undefined {
  const cacheDir =
    process.env.PLAYWRIGHT_BROWSERS_PATH ??
    (process.platform === 'darwin'
      ? path.join(os.homedir(), 'Library', 'Caches', 'ms-playwright')
      : path.join(os.homedir(), '.cache', 'ms-playwright'));

  let entries: string[];
  try {
    entries = fs.readdirSync(cacheDir);
  } catch {
    return undefined;
  }

  const chromiumDirs = entries
    .filter((name) => /^chromium-\d+$/.test(name))
    .sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]));

  for (const dir of chromiumDirs) {
    const fullDir = path.join(cacheDir, dir);
    const candidates: string[] = [];

    if (process.platform === 'darwin') {
      let macDirs: string[] = [];
      try {
        macDirs = fs.readdirSync(fullDir).filter((name) => name.startsWith('chrome-mac'));
      } catch {
        macDirs = [];
      }
      for (const macDir of macDirs.sort()) {
        candidates.push(
          path.join(
            fullDir,
            macDir,
            'Google Chrome for Testing.app',
            'Contents',
            'MacOS',
            'Google Chrome for Testing',
          ),
        );
        candidates.push(
          path.join(fullDir, macDir, 'Chromium.app', 'Contents', 'MacOS', 'Chromium'),
        );
      }
    } else {
      candidates.push(path.join(fullDir, 'chrome-linux', 'chrome'));
    }

    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    }
  }

  return undefined;
}

function resolveExecutablePath(): string | undefined {
  const override = process.env.PLAYWRIGHT_EXECUTABLE_PATH?.trim();
  if (override) {
    return override;
  }
  const expected = chromium.executablePath();
  if (expected && fs.existsSync(expected)) {
    return undefined;
  }
  return findCachedChromium();
}

const executablePath = resolveExecutablePath();

// Headless Chromium synthesizes a non-silent audio track for getUserMedia with
// these flags, so VoiceReciteRunner's RMS/duration silence precheck passes.
const FAKE_MEDIA_ARGS = [
  '--use-fake-device-for-media-stream',
  '--use-fake-ui-for-media-stream',
];

export default defineConfig({
  testDir: './',
  outputDir: './test-results-live',
  reporter: [['list']],
  workers: 1,
  timeout: 90_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL: 'http://127.0.0.1:5174',
    viewport: { width: 390, height: 812 },
    isMobile: true,
    hasTouch: true,
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    permissions: ['microphone'],
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    launchOptions: {
      args: [...FAKE_MEDIA_ARGS],
      ...(executablePath ? { executablePath } : {}),
    },
  },
  projects: [
    {
      name: 'setup',
      testMatch: /setup\/00-auth\.setup\.ts$/,
    },
    {
      name: 'smoke',
      testMatch: /smoke\/.*\.spec\.ts$/,
      dependencies: ['setup'],
    },
    {
      name: 'security',
      testMatch: /security\/.*\.spec\.ts$/,
      dependencies: ['setup'],
      workers: 1,
    },
    {
      name: 'journeys',
      testMatch: /journeys\/.*\.spec\.ts$/,
      dependencies: ['setup'],
      workers: 1,
    },
  ],
  globalSetup: './setup/global-setup.ts',
  globalTeardown: './setup/global-teardown.ts',
  webServer: [
    {
      command: `${SERVE_SCRIPT} backend`,
      url: 'http://127.0.0.1:8080/health',
      cwd: REPO_ROOT,
      reuseExistingServer: false,
      timeout: 120_000,
      stdout: 'pipe',
      stderr: 'pipe',
    },
    {
      command: `${SERVE_SCRIPT} stub`,
      url: 'http://127.0.0.1:8090/health',
      cwd: REPO_ROOT,
      reuseExistingServer: false,
      timeout: 120_000,
      stdout: 'pipe',
      stderr: 'pipe',
    },
    {
      command: `${SERVE_SCRIPT} worker`,
      url: 'http://127.0.0.1:8082/health',
      cwd: REPO_ROOT,
      reuseExistingServer: false,
      timeout: 120_000,
      stdout: 'pipe',
      stderr: 'pipe',
    },
    {
      command: `${SERVE_SCRIPT} frontend`,
      url: 'http://127.0.0.1:5174',
      cwd: REPO_ROOT,
      reuseExistingServer: false,
      timeout: 120_000,
      stdout: 'pipe',
      stderr: 'pipe',
    },
  ],
});
