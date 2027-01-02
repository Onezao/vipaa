/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { createHash } from 'node:crypto';
import type { CanonicalTtsStatus, TtsLocale, TtsStatus } from '../../types/index.js';

export function normalizeTtsText(rawText: string): string {
  return rawText.normalize('NFKC').trim().replace(/\s+/g, ' ');
}

/**
 * Computes SHA-256 content fingerprint from locale, voiceCode, and normalized text.
 * Polyphone overrides are intentionally excluded in Phase 1.
 */
export function computeTtsContentHash(
  rawText: string,
  locale: TtsLocale,
  voiceCode: string,
): string {
  const normalized = normalizeTtsText(rawText);
  return createHash('sha256')
    .update(`${locale}\0${voiceCode}\0${normalized}`, 'utf8')
    .digest('hex');
}

export function buildSharedTtsAudioKey(contentHash: string): string {
  return `tts/shared/${contentHash}.mp3`;
}

export function normalizeTtsStatus(status: TtsStatus): CanonicalTtsStatus {
  if (status === 'PENDING') {
    return 'GENERATING';
  }
  if (status === 'DRAFT_ON_DEMAND' || status === 'DEFERRED_TOMORROW') {
    return 'NONE';
  }
  return status;
}
