/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { DatabaseService } from '@topeetop/shared-core';

export interface DbClient {
  query: (
    text: string,
    params?: unknown[],
  ) => Promise<{ rows: Record<string, unknown>[]; rowCount?: number | null }>;
}

export abstract class BaseMapper {
  protected readonly db: DatabaseService;

  constructor(db?: DatabaseService) {
    if (!db) {
      throw new Error('DATABASE_SERVICE_REQUIRED');
    }
    this.db = db;
  }

  protected async queryRows<T>(
    sql: string,
    params: unknown[] = [],
    client?: DbClient,
  ): Promise<T[]> {
    if (client) {
      const result = await client.query(sql, params);
      return result.rows as T[];
    }
    return this.db.executeQuery(sql, params) as Promise<T[]>;
  }

  protected async queryOne<T>(
    sql: string,
    params: unknown[] = [],
    client?: DbClient,
  ): Promise<T | null> {
    const rows = await this.queryRows<T>(sql, params, client);
    return rows[0] ?? null;
  }

  protected async execute(
    sql: string,
    params: unknown[] = [],
    client?: DbClient,
  ): Promise<number> {
    if (client) {
      const result = await client.query(sql, params);
      return result.rowCount ?? result.rows.length;
    }
    const rows = await this.db.executeQuery(sql, params);
    return rows.length;
  }
}
