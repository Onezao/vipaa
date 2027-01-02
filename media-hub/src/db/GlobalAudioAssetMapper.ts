/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { generateShortUuid, type DatabaseService } from '@topeetop/shared-core';
import type { GlobalAudioAssetRow, TtsProviderCode } from '../types/index.js';
import { BaseMapper, type DbClient } from './BaseMapper.js';

export interface UpsertGeneratingAssetInput {
  id?: string;
  contentHash: string;
  locale: string;
  voiceCode: string;
  normalizedText: string;
  charCount: number;
}

export interface MarkAudioAssetReadyInput {
  id: string;
  revision: number;
  provider: TtsProviderCode;
  storageKey: string;
  publicUrl: string;
  audioDurationSec: number | null;
}

const GLOBAL_AUDIO_ASSET_COLUMNS = `
  id, content_hash, revision, locale, voice_code, normalized_text,
  char_count, status, provider, storage_key, public_url,
  audio_duration_sec, last_error_code, last_accessed_at,
  created_at, updated_at
`;

export class GlobalAudioAssetMapper extends BaseMapper {
  constructor(db?: DatabaseService) {
    super(db);
  }

  async findByContentHash(
    contentHash: string,
    client?: DbClient,
  ): Promise<GlobalAudioAssetRow | null> {
    return this.queryOne<GlobalAudioAssetRow>(
      `SELECT ${GLOBAL_AUDIO_ASSET_COLUMNS}
       FROM audio.global_audio_assets
       WHERE content_hash = $1`,
      [contentHash],
      client,
    );
  }

  async findReadyByContentHashes(
    hashes: string[],
    client?: DbClient,
  ): Promise<GlobalAudioAssetRow[]> {
    if (hashes.length === 0) {
      return [];
    }

    return this.queryRows<GlobalAudioAssetRow>(
      `SELECT ${GLOBAL_AUDIO_ASSET_COLUMNS}
       FROM audio.global_audio_assets
       WHERE content_hash = ANY($1::char(64)[])
         AND status = 'READY'`,
      [hashes],
      client,
    );
  }

  /**
   * Inserts a GENERATING placeholder or transitions FAILED/ARCHIVED back to GENERATING.
   * Increments revision when rebuilding an ARCHIVED asset so the new object key bypasses
   * immutable CDN and browser caches. Never overwrites READY or in-flight GENERATING rows.
   */
  async upsertGeneratingPlaceholder(
    input: UpsertGeneratingAssetInput,
    client?: DbClient,
  ): Promise<GlobalAudioAssetRow | null> {
    const id = input.id ?? generateShortUuid();
    return this.queryOne<GlobalAudioAssetRow>(
      `INSERT INTO audio.global_audio_assets (
         id, content_hash, revision, locale, voice_code, normalized_text,
         char_count, status, last_error_code, created_at, updated_at
       )
       VALUES ($1, $2, 1, $3, $4, $5, $6, 'GENERATING', NULL, NOW(), NOW())
       ON CONFLICT (content_hash) DO UPDATE SET
         status = 'GENERATING',
         revision = CASE
           WHEN audio.global_audio_assets.status = 'ARCHIVED'
             THEN audio.global_audio_assets.revision + 1
           ELSE audio.global_audio_assets.revision
         END,
         last_error_code = NULL,
         updated_at = NOW()
       WHERE audio.global_audio_assets.status IN ('FAILED', 'ARCHIVED')
       RETURNING ${GLOBAL_AUDIO_ASSET_COLUMNS}`,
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
    input: MarkAudioAssetReadyInput,
    client?: DbClient,
  ): Promise<GlobalAudioAssetRow | null> {
    return this.queryOne<GlobalAudioAssetRow>(
      `UPDATE audio.global_audio_assets
       SET status = 'READY',
           provider = $2,
           storage_key = $3,
           public_url = $4,
           audio_duration_sec = $5,
           last_error_code = NULL,
           last_accessed_at = NOW(),
           updated_at = NOW()
       WHERE id = $1
         AND status = 'GENERATING'
         AND revision = $6
       RETURNING ${GLOBAL_AUDIO_ASSET_COLUMNS}`,
      [
        input.id,
        input.provider,
        input.storageKey,
        input.publicUrl,
        input.audioDurationSec,
        input.revision,
      ],
      client,
    );
  }

  async markFailedIfGenerating(
    id: string,
    errorCode: string,
    client?: DbClient,
  ): Promise<GlobalAudioAssetRow | null> {
    return this.queryOne<GlobalAudioAssetRow>(
      `UPDATE audio.global_audio_assets
       SET status = 'FAILED',
           last_error_code = $2,
           updated_at = NOW()
       WHERE id = $1
         AND status = 'GENERATING'
       RETURNING ${GLOBAL_AUDIO_ASSET_COLUMNS}`,
      [id, errorCode],
      client,
    );
  }
}
