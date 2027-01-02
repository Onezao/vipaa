/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { DatabaseService } from '@topeetop/shared-core';
import type { VoiceRouteRow } from '../types/index.js';
import { BaseMapper, type DbClient } from './BaseMapper.js';

const VOICE_ROUTE_COLUMNS = `
  voice_code, locale, is_default, enabled, is_experimental,
  primary_provider, provider_model, provider_voice,
  fallback_provider, provider_config, created_at, updated_at
`;

export class VoiceRouteMapper extends BaseMapper {
  constructor(db?: DatabaseService) {
    super(db);
  }

  async listEnabledNonExperimentalByLocale(
    locale?: string,
    client?: DbClient,
  ): Promise<VoiceRouteRow[]> {
    if (locale) {
      return this.queryRows<VoiceRouteRow>(
        `SELECT ${VOICE_ROUTE_COLUMNS}
         FROM audio.voice_routes
         WHERE locale = $1
           AND enabled = TRUE
           AND is_experimental = FALSE
         ORDER BY is_default DESC, voice_code ASC`,
        [locale],
        client,
      );
    }

    return this.queryRows<VoiceRouteRow>(
      `SELECT ${VOICE_ROUTE_COLUMNS}
       FROM audio.voice_routes
       WHERE enabled = TRUE
         AND is_experimental = FALSE
       ORDER BY locale ASC, is_default DESC, voice_code ASC`,
      [],
      client,
    );
  }

  async findByVoiceCode(
    voiceCode: string,
    client?: DbClient,
  ): Promise<VoiceRouteRow | null> {
    return this.queryOne<VoiceRouteRow>(
      `SELECT ${VOICE_ROUTE_COLUMNS}
       FROM audio.voice_routes
       WHERE voice_code = $1`,
      [voiceCode],
      client,
    );
  }
}
