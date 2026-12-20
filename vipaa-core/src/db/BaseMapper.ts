/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { DatabaseService } from '@topeetop/shared-core';

export abstract class BaseMapper {
  protected readonly db: DatabaseService;

  constructor(db?: DatabaseService) {
    if (!db) {
      throw new Error('DATABASE_SERVICE_REQUIRED');
    }
    this.db = db;
  }
}
