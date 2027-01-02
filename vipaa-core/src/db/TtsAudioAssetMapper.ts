/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { generateShortUuid, type DatabaseService } from '@topeetop/shared-core';
import type { TtsAudioAssetRow, TtsLocale } from '../types/index.js';
import { BaseMapper, type DbClient } from './BaseMapper.js';

export interface UpsertGeneratingPlaceholderInput {
  id?: string;
  contentHash: string;
  locale: TtsLocale;
  voiceCode: string;
  normalizedText: string;
  charCount: number;
}

const TTS_AUDIO_ASSET_COLUMNS = `
  id, content_hash, locale, voice_code, normalized_text, char_count,
  status, audio_key, audio_duration_ms, last_error_code, last_accessed_at,
  created_at, updated_at
`;

export class TtsAudioAssetMapper extends BaseMapper {
  constructor(db?: DatabaseService) {
    super(db);
  }

  async findById(id: string, client?: DbClient): Promise<TtsAudioAssetRow | null> {
    return this.queryOne<TtsAudioAssetRow>(
      `SELECT ${TTS_AUDIO_ASSET_COLUMNS}
       FROM vipaa.tts_audio_assets
       WHERE id = $1`,
      [id],
      client,
    );
  }

  async findByIds(ids: string[], client?: DbClient): Promise<TtsAudioAssetRow[]> {
    if (ids.length === 0) {
      return [];
    }

    return this.queryRows<TtsAudioAssetRow>(
      `SELECT ${TTS_AUDIO_ASSET_COLUMNS}
       FROM vipaa.tts_audio_assets
       WHERE id = ANY($1::varchar[])`,
      [ids],
      client,
    );
  }

  async findByContentHash(
    contentHash: string,
    client?: DbClient,
  ): Promise<TtsAudioAssetRow | null> {
    return this.queryOne<TtsAudioAssetRow>(
      `SELECT ${TTS_AUDIO_ASSET_COLUMNS}
       FROM vipaa.tts_audio_assets
       WHERE content_hash = $1`,
      [contentHash],
      client,
    );
  }

  async findReadyByContentHashes(
    contentHashes: string[],
    client?: DbClient,
  ): Promise<TtsAudioAssetRow[]> {
    if (contentHashes.length === 0) {
      return [];
    }

    return this.queryRows<TtsAudioAssetRow>(
      `SELECT ${TTS_AUDIO_ASSET_COLUMNS}
       FROM vipaa.tts_audio_assets
       WHERE content_hash = ANY($1::char(64)[])
         AND status = 'READY'`,
      [contentHashes],
      client,
    );
  }

  /**
   * Inserts a GENERATING placeholder or transitions FAILED/ARCHIVED back to GENERATING.
   * Returns null when the existing row is READY or already GENERATING so READY is never overwritten.
   */
  async upsertGeneratingPlaceholder(
    input: UpsertGeneratingPlaceholderInput,
    client?: DbClient,
  ): Promise<TtsAudioAssetRow | null> {
    const id = input.id ?? generateShortUuid();
    return this.queryOne<TtsAudioAssetRow>(
      `INSERT INTO vipaa.tts_audio_assets (
         id, content_hash, locale, voice_code, normalized_text, char_count,
         status, last_error_code, created_at, updated_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, 'GENERATING', NULL, NOW(), NOW())
       ON CONFLICT (content_hash) DO UPDATE SET
         status = 'GENERATING',
         last_error_code = NULL,
         updated_at = NOW()
       WHERE vipaa.tts_audio_assets.status IN ('FAILED', 'ARCHIVED')
       RETURNING ${TTS_AUDIO_ASSET_COLUMNS}`,
      [
        id,
        input.contentHash,
        input.locale,
        input.voiceCode,
        input.normalizedText,
        input.charCount,
      ],
      client,
    );
  }

  async markReady(
    id: string,
    audioKey: string,
    audioDurationMs: number | null,
    client?: DbClient,
  ): Promise<TtsAudioAssetRow | null> {
    return this.queryOne<TtsAudioAssetRow>(
      `UPDATE vipaa.tts_audio_assets
       SET status = 'READY',
           audio_key = $2,
           audio_duration_ms = $3,
           last_error_code = NULL,
           last_accessed_at = NOW(),
           updated_at = NOW()
       WHERE id = $1
       RETURNING ${TTS_AUDIO_ASSET_COLUMNS}`,
      [id, audioKey, audioDurationMs],
      client,
    );
  }

  async markFailedIfGenerating(
    id: string,
    errorCode: string,
    client?: DbClient,
  ): Promise<TtsAudioAssetRow | null> {
    return this.queryOne<TtsAudioAssetRow>(
      `UPDATE vipaa.tts_audio_assets
       SET status = 'FAILED',
           last_error_code = $2,
           updated_at = NOW()
       WHERE id = $1
         AND status = 'GENERATING'
       RETURNING ${TTS_AUDIO_ASSET_COLUMNS}`,
      [id, errorCode],
      client,
    );
  }
}
