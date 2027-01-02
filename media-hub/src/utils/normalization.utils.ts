/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { createHash } from 'node:crypto';
import { ApiError } from '@topeetop/shared-core';

const SHA256_HEX_REGEX = /^[a-f0-9]{64}$/;

/**
 * Normalizes TTS text by locale before content-hash calculation:
 * - zh-*: NFKC + trim + fold consecutive whitespace (retains Chinese punctuation)
 * - en-*: trim + lowercase + fold consecutive whitespace + strip only trailing `.`, `,`, and spaces (retains `?` and `!`)
 */
export function normalizeTextByLocale(text: string, locale: string): string {
  const normalizedLocale = locale.trim().toLowerCase();
  if (!normalizedLocale) {
    throw new ApiError('Locale is required for text normalization', 400, 'INVALID_LOCALE');
  }

  if (normalizedLocale.startsWith('en')) {
    return text
      .trim()
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .replace(/[.,\s]+$/g, '');
  }

  // zh-* and default fallback: NFKC + trim + fold consecutive whitespace
  return text.normalize('NFKC').trim().replace(/\s+/g, ' ');
}

/**
 * Computes the deterministic 64-char lowercase hex content hash:
 * SHA-256("${locale}\0${voiceCode}\0${normalizedText}")
 */
export function computeAudioContentHash(
  text: string,
  locale: string,
  voiceCode: string,
): string {
  const trimmedLocale = locale.trim();
  const trimmedVoiceCode = voiceCode.trim();

  if (!trimmedLocale) {
    throw new ApiError('Locale is required for content hash', 400, 'INVALID_LOCALE');
  }
  if (!trimmedVoiceCode) {
    throw new ApiError('Voice code is required for content hash', 400, 'INVALID_VOICE_CODE');
  }

  const normalized = normalizeTextByLocale(text, trimmedLocale);
  if (!normalized) {
    throw new ApiError('Normalized TTS text cannot be empty', 400, 'EMPTY_TTS_TEXT');
  }

  return createHash('sha256')
    .update(`${trimmedLocale}\0${trimmedVoiceCode}\0${normalized}`, 'utf8')
    .digest('hex');
}

/**
 * Builds the immutable public object storage key for a shared MP3 asset:
 * audio/shared/${contentHash}_v${revision}.mp3
 */
export function buildSharedAudioStorageKey(contentHash: string, revision = 1): string {
  if (!SHA256_HEX_REGEX.test(contentHash)) {
    throw new ApiError(
      'Content hash must be a 64-character lowercase hex string',
      400,
      'INVALID_CONTENT_HASH',
    );
  }
  if (!Number.isInteger(revision) || revision < 1) {
    throw new ApiError(
      'Asset revision must be a positive integer',
      400,
      'INVALID_ASSET_REVISION',
    );
  }

  return `audio/shared/${contentHash}_v${revision}.mp3`;
}
