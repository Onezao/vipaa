/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import crypto from 'node:crypto';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import {
  INTERNAL_API_SECRET,
  REPO_ROOT,
  STUB_AI_URL,
  STUB_S3_URL,
  STUB_TTS_WS_URL,
  getDatabaseUrl,
} from '../helpers/env';
import { bootstrapDatabase } from '../helpers/db';
import { startStub } from './stub';

type ServeRole = 'backend' | 'frontend' | 'worker' | 'stub';

const TSX_BIN = path.join(REPO_ROOT, 'node_modules', '.bin', 'tsx');

function cleanInheritedEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of Object.keys(env)) {
    if (
      key.startsWith('TASK_RELAY_') ||
      key.startsWith('DELIVERY_') ||
      key.endsWith('_CIPHER')
    ) {
      delete env[key];
    }
  }
  return env;
}

function buildBackendEnv(): NodeJS.ProcessEnv {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

  return {
    ...cleanInheritedEnv(),
    NODE_ENV: 'development',
    PORT: '8080',
    HOST: process.env.E2E_BACKEND_HOST ?? '0.0.0.0',
    DB_URL: getDatabaseUrl(),
    MOUNT_AUTH_PLUGIN: 'true',
    CACHE_DRIVER: 'memory',
    JWT_CURRENT_VERSION: 'v1',
    JWT_CURRENT_PUBLIC_KEY: publicKey,
    JWT_CURRENT_PRIVATE_KEY: privateKey,
    CORS_ORIGIN: '*',
    DASHSCOPE_BASE_URL: STUB_AI_URL,
    DASHSCOPE_API_KEY: 'e2e-stub',
    S3_BUCKET: 'vipaa-e2e',
    S3_REGION: 'us-east-1',
    S3_ENDPOINT: STUB_S3_URL,
    S3_ACCESS_KEY_ID: 'e2e',
    S3_SECRET_ACCESS_KEY: 'e2e',
  };
}

function buildWorkerEnv(): NodeJS.ProcessEnv {
  return {
    ...cleanInheritedEnv(),
    NODE_ENV: 'development',
    PORT: '8082',
    HOST: '127.0.0.1',
    DB_URL: getDatabaseUrl(),
    INTERNAL_API_SECRET,
    DASHSCOPE_API_KEY: 'e2e-stub',
    DASHSCOPE_TTS_WS_URL: STUB_TTS_WS_URL,
    S3_ENDPOINT: STUB_S3_URL,
    S3_BUCKET: 'vipaa-e2e',
    S3_REGION: 'us-east-1',
    S3_ACCESS_KEY_ID: 'e2e',
    S3_SECRET_ACCESS_KEY: 'e2e',
  };
}

function buildFrontendEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env.NODE_ENV;
  return env;
}

function runChild(
  command: string,
  args: string[],
  options: { cwd: string; env: NodeJS.ProcessEnv },
): void {
  const child: ChildProcess = spawn(command, args, {
    cwd: options.cwd,
    env: options.env,
    stdio: 'inherit',
  });

  const forwardSignal = (signal: NodeJS.Signals): void => {
    if (!child.killed) {
      try {
        child.kill(signal);
      } catch {
        // Ignore signalling errors when the child already exited.
      }
    }
  };

  process.on('SIGTERM', () => forwardSignal('SIGTERM'));
  process.on('SIGINT', () => forwardSignal('SIGINT'));

  child.on('exit', (code, signal) => {
    if (signal) {
      process.exit(0);
    }
    process.exit(code ?? 0);
  });

  child.on('error', (error: Error) => {
    console.error(`[e2e-live] failed to spawn ${command}:`, error);
    process.exit(1);
  });
}

async function runStub(): Promise<void> {
  const stub = await startStub();
  console.log(
    `[e2e-live] stub listening on ${STUB_AI_URL}, ${STUB_S3_URL}, ${STUB_TTS_WS_URL}`,
  );

  let shuttingDown = false;
  const shutdown = (): void => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    void stub
      .close()
      .catch(() => undefined)
      .finally(() => process.exit(0));
  };

  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
}

async function main(): Promise<void> {
  const role = process.argv[2];
  if (role !== 'backend' && role !== 'frontend' && role !== 'worker' && role !== 'stub') {
    throw new Error(
      `Unknown serve role "${role ?? ''}". Usage: tsx e2e-live/setup/serve.ts <backend|frontend|worker|stub>`,
    );
  }

  const resolvedRole: ServeRole = role;

  // Ensure the ephemeral database is migrated before any child starts,
  // so health endpoints never observe a half-initialized schema.
  if (resolvedRole !== 'frontend') {
    await bootstrapDatabase();
  }

  if (resolvedRole === 'stub') {
    await runStub();
    return;
  }

  if (resolvedRole === 'backend') {
    runChild(TSX_BIN, ['src/app.ts'], {
      cwd: path.join(REPO_ROOT, 'vipaa-backend'),
      env: buildBackendEnv(),
    });
    return;
  }

  if (resolvedRole === 'worker') {
    runChild(TSX_BIN, ['src/index.ts'], {
      cwd: path.join(REPO_ROOT, 'vipaa-worker'),
      env: buildWorkerEnv(),
    });
    return;
  }

  runChild('npm', ['run', 'dev', '--workspace=@topeetop/vipaa-frontend'], {
    cwd: REPO_ROOT,
    env: buildFrontendEnv(),
  });
}

main().catch((error: unknown) => {
  console.error('[e2e-live] serve.ts failed:', error);
  process.exit(1);
});
