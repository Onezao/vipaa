/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { generateShortUuid, type DatabaseService } from '@topeetop/shared-core';
import type { ComplianceAuditLogRow } from '../types/schema.js';
import { BaseMapper, type DbClient } from './BaseMapper.js';

export interface InsertComplianceAuditLogInput {
  id?: string;
  accountId: string;
  actorId?: string | null;
  eventType: string;
  payload?: Record<string, unknown>;
}

export class ComplianceAuditLogMapper extends BaseMapper {
  constructor(db?: DatabaseService) {
    super(db);
  }

  async insert(
    input: InsertComplianceAuditLogInput,
    client?: DbClient,
  ): Promise<ComplianceAuditLogRow> {
    const id = input.id ?? generateShortUuid();
    const row = await this.queryOne<ComplianceAuditLogRow>(
      `INSERT INTO vipaa.compliance_audit_logs (
         id,
         account_id,
         actor_id,
         event_type,
         payload
       )
       VALUES ($1, $2, $3, $4, $5::jsonb)
       RETURNING *`,
      [
        id,
        input.accountId,
        input.actorId ?? null,
        input.eventType,
        JSON.stringify(input.payload ?? {}),
      ],
      client,
    );
    if (!row) {
      throw new Error('COMPLIANCE_AUDIT_LOG_INSERT_FAILED');
    }
    return row;
  }

  async listByAccountId(
    accountId: string,
    limit = 100,
    offset = 0,
    client?: DbClient,
  ): Promise<ComplianceAuditLogRow[]> {
    return this.queryRows<ComplianceAuditLogRow>(
      `SELECT *
       FROM vipaa.compliance_audit_logs
       WHERE account_id = $1
       ORDER BY created_at DESC, id DESC
       LIMIT $2 OFFSET $3`,
      [accountId, limit, offset],
      client,
    );
  }
}
