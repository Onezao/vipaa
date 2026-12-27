/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { SystemConfigRow } from '../types/schema.js';
import { BaseMapper, type DbClient } from './BaseMapper.js';

const SYSTEM_CONFIG_COLUMNS = `
  config_key, config_value, updated_by, updated_at
`;

export class SystemConfigMapper extends BaseMapper {
  async findByKey(
    configKey: string,
    client?: DbClient,
  ): Promise<SystemConfigRow | null> {
    return this.queryOne<SystemConfigRow>(
      `SELECT ${SYSTEM_CONFIG_COLUMNS}
       FROM vipaa.system_configs
       WHERE config_key = $1`,
      [configKey],
      client,
    );
  }

  async listAll(client?: DbClient): Promise<SystemConfigRow[]> {
    return this.queryRows<SystemConfigRow>(
      `SELECT ${SYSTEM_CONFIG_COLUMNS}
       FROM vipaa.system_configs
       ORDER BY config_key ASC`,
      [],
      client,
    );
  }

  async upsertConfig(
    configKey: string,
    configValue: unknown,
    updatedBy: string | null,
    client?: DbClient,
  ): Promise<SystemConfigRow> {
    const row = await this.queryOne<SystemConfigRow>(
      `INSERT INTO vipaa.system_configs (
         config_key, config_value, updated_by, updated_at
       )
       VALUES ($1, $2::jsonb, $3, NOW())
       ON CONFLICT (config_key) DO UPDATE SET
         config_value = EXCLUDED.config_value,
         updated_by = EXCLUDED.updated_by,
         updated_at = NOW()
       RETURNING ${SYSTEM_CONFIG_COLUMNS}`,
      [configKey, JSON.stringify(configValue), updatedBy],
      client,
    );
    if (!row) {
      throw new Error('SYSTEM_CONFIG_UPSERT_FAILED');
    }
    return row;
  }
}
