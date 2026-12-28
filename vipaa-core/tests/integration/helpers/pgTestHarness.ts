/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Client, Pool, type PoolClient } from 'pg';
import type { DatabaseService } from '@topeetop/shared-core';
import type { DbClient } from '../../../src/db/BaseMapper.js';

const SCHEMA_DIR = path.resolve(__dirname, '../../../../db-schema');
const DB_NAME_PATTERN = /^vipaa_int_[a-z0-9_]+$/;
const MAX_IDENTIFIER_LEN = 63;
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);

export const EXPECTED_VIPAA_TABLES = [
  'attempt_media',
  'attempt_records',
  'compliance_audit_logs',
  'daily_ai_quotas',
  'daily_global_ai_costs',
  'daily_study_stats',
  'grading_idempotency_records',
  'subscription_codes',
  'subscriptions',
  'system_configs',
  'task_groups',
  'task_progress',
  'task_steps',
  'tasks',
  'user_profiles',
] as const;

export interface MigrationFile {
  name: string;
  version: number;
  filePath: string;
}

export interface MigrationSqlClient {
  query: (sql: string) => Promise<unknown>;
}

export type PgQueryTarget = string | { query: string; params?: unknown[] };

function wrapPoolClient(rawClient: PoolClient): DbClient {
  return {
    query: async (text: string, params?: unknown[]) => {
      const result = await rawClient.query(text, params as unknown[] | undefined);
      return {
        rows: result.rows as Record<string, unknown>[],
        rowCount: result.rowCount,
      };
    },
  };
}

export class PgTestDatabase {
  private readonly pool: Pool;
  private closed = false;

  constructor(dbUrl: string) {
    this.pool = new Pool({
      connectionString: dbUrl,
      max: 10,
      idleTimeoutMillis: 10000,
      connectionTimeoutMillis: 5000,
    });
  }

  async executeQuery<T = Record<string, unknown>>(
    target: PgQueryTarget,
    params?: unknown[],
  ): Promise<T[]> {
    const sql = typeof target === 'string' ? target : target.query;
    const values = typeof target === 'string' ? params : target.params;
    const result = await this.pool.query(sql, values as unknown[] | undefined);
    return result.rows as T[];
  }

  async getOne<T = Record<string, unknown>>(
    target: PgQueryTarget,
    params?: unknown[],
  ): Promise<T | null> {
    const rows = await this.executeQuery<T>(target, params);
    return rows[0] ?? null;
  }

  async executeTx<T>(callback: (client: DbClient) => Promise<T>): Promise<T> {
    const rawClient = await this.pool.connect();
    const client = wrapPoolClient(rawClient);
    try {
      await rawClient.query('BEGIN');
      const result = await callback(client);
      await rawClient.query('COMMIT');
      return result;
    } catch (error) {
      try {
        await rawClient.query('ROLLBACK');
      } catch {
        // Ignore rollback failures and rethrow the original error.
      }
      throw error;
    } finally {
      rawClient.release();
    }
  }

  async query<T = Record<string, unknown>>(
    sql: string,
    params?: unknown[],
  ): Promise<T[]> {
    return this.executeQuery<T>(sql, params);
  }

  async close(): Promise<void> {
    if (this.closed) {
      return;
    }
    this.closed = true;
    await this.pool.end();
  }
}

export type PgTestDatabaseService = DatabaseService & {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
};

export interface PgTestContext {
  dbUrl: string;
  dbName: string;
  db: PgTestDatabaseService;
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  reapplyMigrations(): Promise<void>;
  assertInvariantsClean(): Promise<void>;
  dispose(): Promise<void>;
}

export function listMigrationFiles(): MigrationFile[] {
  const entries = fs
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
  return entries;
}

async function runMigrationFiles(
  client: MigrationSqlClient,
  files: MigrationFile[],
): Promise<void> {
  for (const file of files) {
    const sql = fs.readFileSync(file.filePath, 'utf8');
    try {
      await client.query(sql);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`Migration ${file.name} failed: ${message}`);
    }
  }
}

export async function applyAllMigrations(
  dbUrlOrClient: string | MigrationSqlClient,
): Promise<void> {
  const files = listMigrationFiles();
  if (typeof dbUrlOrClient === 'string') {
    const client = new Client({
      connectionString: dbUrlOrClient,
      connectionTimeoutMillis: 5000,
    });
    await client.connect();
    try {
      await runMigrationFiles(client, files);
    } finally {
      await client.end();
    }
    return;
  }
  await runMigrationFiles(dbUrlOrClient, files);
}

function buildAdminUrlCandidates(): string[] {
  const candidates: string[] = [];
  const add = (url: string | null | undefined): void => {
    if (url && !candidates.includes(url)) {
      candidates.push(url);
    }
  };

  add(process.env.PG_ADMIN_URL);

  const envDbUrl = process.env.DB_URL;
  if (envDbUrl) {
    try {
      const parsed = new URL(envDbUrl);
      if (LOCAL_HOSTS.has(parsed.hostname)) {
        parsed.pathname = '/postgres';
        add(parsed.toString());
      }
    } catch {
      // Ignore malformed DB_URL values.
    }
  }

  add('postgresql://127.0.0.1:5432/postgres');
  add('postgresql://postgres@127.0.0.1:5432/postgres');
  return candidates;
}

async function resolveAdminUrl(): Promise<string> {
  const failures: string[] = [];
  for (const candidate of buildAdminUrlCandidates()) {
    const client = new Client({
      connectionString: candidate,
      connectionTimeoutMillis: 3000,
    });
    try {
      await client.connect();
      await client.end();
      return candidate;
    } catch (error) {
      try {
        await client.end();
      } catch {
        // Ignore close errors for failed connections.
      }
      const message = error instanceof Error ? error.message : String(error);
      failures.push(`${candidate} -> ${message}`);
    }
  }
  throw new Error(
    `Unable to connect to local PostgreSQL admin database. Tried: ${failures.join(' | ')}`,
  );
}

function sanitizePrefix(prefix: string): string {
  const cleaned = prefix
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '');
  const maxPrefixLen = MAX_IDENTIFIER_LEN - 'vipaa_int_'.length - 16;
  const bounded = (cleaned || 'test').slice(0, maxPrefixLen).replace(/_+$/g, '');
  return bounded || 'test';
}

function buildDbName(prefix: string): string {
  const suffix = `_${Date.now().toString(36)}_${randomBytes(3).toString('hex')}`;
  const dbName = `vipaa_int_${sanitizePrefix(prefix)}${suffix}`;
  if (dbName.length > MAX_IDENTIFIER_LEN || !DB_NAME_PATTERN.test(dbName)) {
    throw new Error(`INVALID_TEMP_DB_NAME: ${dbName}`);
  }
  return dbName;
}

function buildDbUrlFromAdmin(adminUrl: string, dbName: string): string {
  const parsed = new URL(adminUrl);
  parsed.pathname = `/${dbName}`;
  return parsed.toString();
}

async function dropDatabase(adminUrl: string, dbName: string): Promise<void> {
  if (!DB_NAME_PATTERN.test(dbName)) {
    throw new Error(`REFUSING_TO_DROP_NON_TEMP_DB: ${dbName}`);
  }
  const client = new Client({
    connectionString: adminUrl,
    connectionTimeoutMillis: 5000,
  });
  await client.connect();
  try {
    await client.query(
      `SELECT pg_terminate_backend(pid)
       FROM pg_stat_activity
       WHERE datname = $1 AND pid <> pg_backend_pid()`,
      [dbName],
    );
    await client.query(`DROP DATABASE IF EXISTS "${dbName}"`);
  } finally {
    await client.end();
  }
}

async function countScalar(db: PgTestDatabase, sql: string): Promise<number> {
  const rows = await db.query<{ total: number | string }>(sql);
  return Number(rows[0]?.total ?? 0);
}

async function assertInvariantsClean(db: PgTestDatabase): Promise<void> {
  const schemaRows = await db.query<{ schema_name: string }>(
    `SELECT schema_name
     FROM information_schema.schemata
     WHERE schema_name = 'vipaa'`,
  );
  if (schemaRows.length !== 1) {
    throw new Error('INVARIANT_SCHEMA_MISSING_FAILED: schema vipaa does not exist');
  }

  const tableRows = await db.query<{ table_name: string }>(
    `SELECT table_name
     FROM information_schema.tables
     WHERE table_schema = 'vipaa' AND table_type = 'BASE TABLE'
     ORDER BY table_name`,
  );
  const presentTables = new Set(tableRows.map((row) => row.table_name));
  const missingTables = EXPECTED_VIPAA_TABLES.filter((table) => !presentTables.has(table));
  if (
    missingTables.length > 0 ||
    presentTables.size !== EXPECTED_VIPAA_TABLES.length
  ) {
    throw new Error(
      `INVARIANT_SCHEMA_TABLES_FAILED: expected ${EXPECTED_VIPAA_TABLES.length} tables, missing=[${missingTables.join(',')}], present=${presentTables.size}`,
    );
  }

  const orphanChecks: Array<{ name: string; sql: string }> = [
    {
      name: 'TASK_PROGRESS',
      sql: `SELECT COUNT(*)::int AS total
            FROM vipaa.task_progress tp
            WHERE NOT EXISTS (SELECT 1 FROM vipaa.task_groups g WHERE g.id = tp.task_group_id)
               OR NOT EXISTS (SELECT 1 FROM vipaa.tasks t WHERE t.id = tp.task_id)
               OR NOT EXISTS (SELECT 1 FROM vipaa.user_profiles up WHERE up.account_id = tp.account_id)`,
    },
    {
      name: 'TASK_STEPS',
      sql: `SELECT COUNT(*)::int AS total
            FROM vipaa.task_steps ts
            WHERE NOT EXISTS (SELECT 1 FROM vipaa.tasks t WHERE t.id = ts.task_id)`,
    },
    {
      name: 'TASKS',
      sql: `SELECT COUNT(*)::int AS total
            FROM vipaa.tasks t
            WHERE NOT EXISTS (SELECT 1 FROM vipaa.task_groups g WHERE g.id = t.task_group_id)`,
    },
    {
      name: 'SUBSCRIPTIONS',
      sql: `SELECT COUNT(*)::int AS total
            FROM vipaa.subscriptions s
            WHERE NOT EXISTS (SELECT 1 FROM vipaa.task_groups g WHERE g.id = s.task_group_id)
               OR NOT EXISTS (SELECT 1 FROM vipaa.user_profiles up WHERE up.account_id = s.account_id)
               OR (
                 s.source_code_id IS NOT NULL
                 AND NOT EXISTS (
                   SELECT 1 FROM vipaa.subscription_codes sc WHERE sc.id = s.source_code_id
                 )
               )`,
    },
    {
      name: 'SUBSCRIPTION_CODES',
      sql: `SELECT COUNT(*)::int AS total
            FROM vipaa.subscription_codes sc
            WHERE NOT EXISTS (SELECT 1 FROM vipaa.task_groups g WHERE g.id = sc.task_group_id)
               OR NOT EXISTS (SELECT 1 FROM vipaa.user_profiles up WHERE up.account_id = sc.creator_account_id)`,
    },
    {
      name: 'ATTEMPT_MEDIA',
      sql: `SELECT COUNT(*)::int AS total
            FROM vipaa.attempt_media am
            WHERE am.attempt_id IS NOT NULL
              AND NOT EXISTS (SELECT 1 FROM vipaa.attempt_records ar WHERE ar.id = am.attempt_id)`,
    },
  ];

  for (const check of orphanChecks) {
    const total = await countScalar(db, check.sql);
    if (total > 0) {
      throw new Error(
        `INVARIANT_ORPHAN_${check.name}_FAILED: ${total} orphan row(s) found`,
      );
    }
  }

  const idleRows = await db.query<{ total: number | string }>(
    `SELECT COUNT(*)::int AS total
     FROM pg_stat_activity
     WHERE datname = current_database()
       AND state LIKE 'idle in transaction%'
       AND pid <> pg_backend_pid()`,
  );
  const idleCount = Number(idleRows[0]?.total ?? 0);
  if (idleCount > 0) {
    throw new Error(
      `INVARIANT_NO_IDLE_IN_TRANSACTION_FAILED: ${idleCount} idle-in-transaction connection(s) found`,
    );
  }
}

export async function createEphemeralPgContext(prefix: string): Promise<PgTestContext> {
  const adminUrl = await resolveAdminUrl();
  const dbName = buildDbName(prefix);

  const adminClient = new Client({
    connectionString: adminUrl,
    connectionTimeoutMillis: 5000,
  });
  await adminClient.connect();
  try {
    await adminClient.query(`CREATE DATABASE "${dbName}"`);
  } finally {
    await adminClient.end();
  }

  const dbUrl = buildDbUrlFromAdmin(adminUrl, dbName);

  try {
    await applyAllMigrations(dbUrl);
  } catch (error) {
    await dropDatabase(adminUrl, dbName);
    throw error;
  }

  const database = new PgTestDatabase(dbUrl);
  const db = database as unknown as PgTestDatabaseService;
  let disposePromise: Promise<void> | null = null;

  return {
    dbUrl,
    dbName,
    db,
    query: <T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]> =>
      database.query<T>(sql, params),
    reapplyMigrations: async (): Promise<void> => {
      await applyAllMigrations(dbUrl);
    },
    assertInvariantsClean: async (): Promise<void> => {
      await assertInvariantsClean(database);
    },
    dispose: (): Promise<void> => {
      if (!disposePromise) {
        disposePromise = (async () => {
          try {
            await database.close();
          } finally {
            await dropDatabase(adminUrl, dbName);
          }
        })();
      }
      return disposePromise;
    },
  };
}
