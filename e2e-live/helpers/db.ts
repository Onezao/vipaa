/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';
import { Client } from 'pg';
import {
  E2E_DB_NAME_PATTERN,
  REPO_ROOT,
  getAdminDatabaseUrl,
  getDatabaseUrl,
  getDbName,
} from './env';

export { getAdminDatabaseUrl, getDatabaseUrl, getDbName };

const BOOTSTRAP_LOCK_KEY = '7744112233445566';
const SCHEMA_DIR = path.join(REPO_ROOT, 'db-schema');
const AUTH_SCHEMA_FILE = path.resolve(__dirname, '..', 'setup', 'sql', 'auth-schema.sql');
const CONNECTION_TIMEOUT_MS = 5_000;

export interface MigrationFile {
  name: string;
  version: number;
  filePath: string;
}

const AUTH_SYSTEM_CONFIG_SEEDS: ReadonlyArray<{
  key: string;
  value: string;
  category: string;
}> = [
  { key: 'global.allow_register', value: 'true', category: 'global' },
  { key: 'global.login_pwd', value: 'true', category: 'global' },
  { key: 'global.login_phone', value: 'true', category: 'global' },
  { key: 'global.login_email', value: 'false', category: 'global' },
  { key: 'security.password_min_len', value: '8', category: 'security' },
  { key: 'app.name', value: 'Vipaa E2E', category: 'system' },
];

function assertSafeE2eDbName(dbName: string): void {
  if (!E2E_DB_NAME_PATTERN.test(dbName)) {
    throw new Error(
      `Refusing to operate on non-e2e database "${dbName}": must match ${E2E_DB_NAME_PATTERN.source}`,
    );
  }
}

function createClient(connectionString: string): Client {
  return new Client({
    connectionString,
    connectionTimeoutMillis: CONNECTION_TIMEOUT_MS,
  });
}

export function listMigrationFiles(): MigrationFile[] {
  return fs
    .readdirSync(SCHEMA_DIR)
    .filter((name) => /^migration_v\d+.*\.sql$/i.test(name))
    .map((name) => {
      const match = name.match(/^migration_v(\d+)/i);
      return {
        name,
        version: match ? Number.parseInt(match[1], 10) : 0,
        filePath: path.join(SCHEMA_DIR, name),
      };
    })
    .sort((a, b) => a.version - b.version || a.name.localeCompare(b.name));
}

async function applyVipaaMigrations(client: Client): Promise<void> {
  const files = listMigrationFiles();
  if (files.length === 0) {
    throw new Error(`No migration_v*.sql files found in ${SCHEMA_DIR}`);
  }
  for (const file of files) {
    const sql = fs.readFileSync(file.filePath, 'utf8');
    try {
      await client.query(sql);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`Migration ${file.name} failed during e2e bootstrap: ${message}`);
    }
  }
}

async function applyAuthSchema(client: Client): Promise<void> {
  const sql = fs.readFileSync(AUTH_SCHEMA_FILE, 'utf8');
  try {
    await client.query(sql);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`auth-schema.sql failed during e2e bootstrap: ${message}`);
  }
}

async function seedAuthSystemConfig(client: Client): Promise<void> {
  for (const seed of AUTH_SYSTEM_CONFIG_SEEDS) {
    await client.query(
      `INSERT INTO admin.system_config (key, value, category)
       VALUES ($1, $2, $3)
       ON CONFLICT (key) DO UPDATE SET
         value = EXCLUDED.value,
         category = EXCLUDED.category,
         updated_at = NOW()`,
      [seed.key, seed.value, seed.category],
    );
  }
}

/**
 * Idempotent ephemeral-database bootstrap. Safe to call concurrently from multiple
 * webServer processes: a session-level PostgreSQL advisory lock serializes creation
 * and migration, and `public.e2e_bootstrap` marks completion.
 */
export async function bootstrapDatabase(): Promise<void> {
  const dbName = getDbName();
  assertSafeE2eDbName(dbName);

  const adminClient = createClient(getAdminDatabaseUrl());
  await adminClient.connect();
  let lockHeld = false;
  let targetClient: Client | null = null;

  try {
    await adminClient.query('SELECT pg_advisory_lock($1::bigint)', [BOOTSTRAP_LOCK_KEY]);
    lockHeld = true;

    const existing = await adminClient.query<{ datname: string }>(
      'SELECT datname FROM pg_database WHERE datname = $1',
      [dbName],
    );
    if (existing.rows.length === 0) {
      await adminClient.query(`CREATE DATABASE "${dbName}"`);
    }

    targetClient = createClient(getDatabaseUrl());
    await targetClient.connect();

    const bootstrapped = await targetClient.query<{ reg: string | null }>(
      `SELECT to_regclass('public.e2e_bootstrap')::text AS reg`,
    );
    if (bootstrapped.rows[0]?.reg) {
      return;
    }

    await applyVipaaMigrations(targetClient);
    await applyAuthSchema(targetClient);
    await seedAuthSystemConfig(targetClient);

    const runId = process.env.E2E_RUN_ID ?? dbName;
    await targetClient.query(
      `CREATE TABLE public.e2e_bootstrap (
         run_id TEXT NOT NULL,
         bootstrapped_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
       )`,
    );
    await targetClient.query('INSERT INTO public.e2e_bootstrap (run_id) VALUES ($1)', [runId]);
  } finally {
    if (targetClient) {
      try {
        await targetClient.end();
      } catch {
        // Ignore close errors during bootstrap teardown.
      }
    }
    if (lockHeld) {
      try {
        await adminClient.query('SELECT pg_advisory_unlock($1::bigint)', [BOOTSTRAP_LOCK_KEY]);
      } catch {
        // Ignore unlock errors; closing the admin connection releases the lock.
      }
    }
    try {
      await adminClient.end();
    } catch {
      // Ignore close errors during bootstrap teardown.
    }
  }
}

export async function dropDatabase(dbName?: string): Promise<void> {
  const target = dbName ?? process.env.E2E_DB_NAME ?? '';
  assertSafeE2eDbName(target);

  const adminClient = createClient(getAdminDatabaseUrl());
  await adminClient.connect();
  try {
    await adminClient.query(
      `SELECT pg_terminate_backend(pid)
       FROM pg_stat_activity
       WHERE datname = $1 AND pid <> pg_backend_pid()`,
      [target],
    );
    await adminClient.query(`DROP DATABASE IF EXISTS "${target}"`);
  } finally {
    await adminClient.end();
  }
}

export async function listE2eDatabases(): Promise<string[]> {
  const adminClient = createClient(getAdminDatabaseUrl());
  await adminClient.connect();
  try {
    const result = await adminClient.query<{ datname: string }>(
      `SELECT datname FROM pg_database WHERE datname LIKE 'vipaa_e2e_%' ORDER BY 1`,
    );
    return result.rows.map((row) => row.datname);
  } finally {
    await adminClient.end();
  }
}

export async function withDbClient<T>(fn: (client: Client) => Promise<T>): Promise<T> {
  const client = createClient(getDatabaseUrl());
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

export async function queryRows<T extends Record<string, unknown> = Record<string, unknown>>(
  sql: string,
  params?: unknown[],
): Promise<T[]> {
  return withDbClient(async (client) => {
    const result = await client.query(sql, params);
    return result.rows as unknown as T[];
  });
}

export async function executeSql(sql: string, params?: unknown[]): Promise<number> {
  return withDbClient(async (client) => {
    const result = await client.query(sql, params);
    return result.rowCount ?? 0;
  });
}

export async function getLatestVerificationCode(
  receiver: string,
  scenario: string,
): Promise<string> {
  const rows = await queryRows<{ code: string }>(
    `SELECT code
     FROM security.verification_codes
     WHERE receiver = $1 AND scenario = $2
     ORDER BY sent_at DESC
     LIMIT 1`,
    [receiver, scenario],
  );
  const row = rows[0];
  if (!row) {
    throw new Error(
      `No verification code found for receiver=${receiver} scenario=${scenario}`,
    );
  }
  return row.code;
}
