/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import path from 'node:path';

export const REPO_ROOT = path.resolve(__dirname, '..', '..');

export const FRONTEND_URL = process.env.E2E_FRONTEND_URL ?? 'http://127.0.0.1:5174';
export const BACKEND_URL = process.env.E2E_BACKEND_URL ?? 'http://127.0.0.1:8080';
export const WORKER_URL = process.env.E2E_WORKER_URL ?? 'http://127.0.0.1:8082';
export const STUB_AI_URL = process.env.E2E_STUB_AI_URL ?? 'http://127.0.0.1:8090';
export const STUB_S3_URL = process.env.E2E_STUB_S3_URL ?? 'http://127.0.0.1:8091';
export const STUB_TTS_WS_URL = process.env.E2E_STUB_TTS_WS_URL ?? 'ws://127.0.0.1:8092';
export const INTERNAL_API_SECRET = process.env.E2E_INTERNAL_API_SECRET ?? 'e2e-internal';

export const AUTH_DIR = process.env.E2E_AUTH_DIR ?? path.resolve(__dirname, '..', '.auth');
export const ACCOUNTS_FILE = path.join(AUTH_DIR, 'accounts.json');

export const E2E_DB_NAME_PATTERN = /^vipaa_e2e_[a-z0-9_]+$/;

export function getAdminDatabaseUrl(): string {
  return process.env.E2E_PG_ADMIN_URL ?? 'postgresql://127.0.0.1:5432/postgres';
}

export function getDbName(): string {
  const name = process.env.E2E_DB_NAME;
  if (typeof name !== 'string' || name.trim().length === 0) {
    throw new Error('E2E_DB_NAME is not set; e2e-live requires an ephemeral vipaa_e2e_* database name');
  }
  const trimmed = name.trim();
  if (!E2E_DB_NAME_PATTERN.test(trimmed)) {
    throw new Error(`Invalid E2E_DB_NAME "${trimmed}": must match ${E2E_DB_NAME_PATTERN.source}`);
  }
  return trimmed;
}

export function getDatabaseUrl(): string {
  const adminUrl = getAdminDatabaseUrl();
  const dbName = getDbName();
  const parsed = new URL(adminUrl);
  parsed.pathname = `/${dbName}`;
  return parsed.toString();
}
