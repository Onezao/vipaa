/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { i18n, resolveErrorMessage } from '@/i18n';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function collectLeafKeys(value: unknown, prefix = ''): string[] {
  if (!isRecord(value)) {
    return prefix ? [prefix] : [];
  }
  const keys = Object.keys(value);
  if (keys.length === 0) {
    return prefix ? [prefix] : [];
  }
  return keys.flatMap((key) => collectLeafKeys(value[key], prefix ? `${prefix}.${key}` : key));
}

const NEW_GRADING_ERROR_CODES = [
  'MEDIA_KEY_INVALID',
  'REFERENCE_TEXT_TOO_LONG',
  'ASR_TRANSCRIPT_INVALID',
  'ASR_DURATION_UNAVAILABLE',
  'ASR_UPSTREAM_TIMEOUT',
  'ASR_UPSTREAM_ERROR',
  'ASR_UNSUPPORTED_AUDIO_FORMAT',
  'AUDIO_DURATION_TOO_SHORT',
  'AUDIO_LIMIT_EXCEEDED',
] as const;

describe('i18n parity', () => {
  it('keeps zh-CN and en-US key sets identical', () => {
    const zhKeys = collectLeafKeys(i18n.global.getLocaleMessage('zh-CN')).sort();
    const enKeys = collectLeafKeys(i18n.global.getLocaleMessage('en-US')).sort();
    expect(zhKeys).toEqual(enKeys);
  });

  it('localizes new grading error codes in both locales', () => {
    const originalLocale = i18n.global.locale.value;
    try {
      for (const locale of ['zh-CN', 'en-US'] as const) {
        i18n.global.locale.value = locale;
        const unknownMessage = resolveErrorMessage('UNKNOWN');
        for (const code of NEW_GRADING_ERROR_CODES) {
          const message = resolveErrorMessage(code);
          expect(message.length).toBeGreaterThan(0);
          expect(message).not.toBe(unknownMessage);
        }
      }
    } finally {
      i18n.global.locale.value = originalLocale;
    }
  });
});
