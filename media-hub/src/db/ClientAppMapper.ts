/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { DatabaseService } from '@topeetop/shared-core';
import type { ClientAppRow } from '../types/index.js';
import { BaseMapper, type DbClient } from './BaseMapper.js';

const CLIENT_APP_COLUMNS = `
  id, app_code, env, key_hash,
  callback_secret_current_ref, callback_secret_previous_ref,
  allowed_callback_hosts, daily_budget_fen, status,
  created_at, updated_at
`;

export class ClientAppMapper extends BaseMapper {
  constructor(db?: DatabaseService) {
    super(db);
  }

  async findByKeyHash(
    keyHash: string,
    client?: DbClient,
  ): Promise<ClientAppRow | null> {
    return this.queryOne<ClientAppRow>(
      `SELECT ${CLIENT_APP_COLUMNS}
       FROM audio.client_apps
       WHERE key_hash = $1`,
      [keyHash],
      client,
    );
  }

  async findActiveByKeyHash(
    keyHash: string,
    client?: DbClient,
  ): Promise<ClientAppRow | null> {
    return this.queryOne<ClientAppRow>(
      `SELECT ${CLIENT_APP_COLUMNS}
       FROM audio.client_apps
       WHERE key_hash = $1
         AND status = 'ACTIVE'`,
      [keyHash],
      client,
    );
  }

  async findByAppCode(
    appCode: string,
    client?: DbClient,
  ): Promise<ClientAppRow | null> {
    return this.queryOne<ClientAppRow>(
      `SELECT ${CLIENT_APP_COLUMNS}
       FROM audio.client_apps
       WHERE app_code = $1`,
      [appCode],
      client,
    );
  }
}
