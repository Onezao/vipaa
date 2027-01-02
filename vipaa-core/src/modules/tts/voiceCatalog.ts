/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError } from '@topeetop/shared-core';
import type { TtsLocale } from '../../types/index.js';

export interface TtsVoiceCatalogEntry {
  voiceCode: string;
  locale: TtsLocale;
  providerModel: string;
  providerVoice: string;
  isDefault: boolean;
  enabled: boolean;
}

export const DEFAULT_TTS_PROVIDER_MODEL = 'qwen-audio-3.1-tts-flash';

export const TTS_VOICE_CATALOG: readonly TtsVoiceCatalogEntry[] = [
  {
    voiceCode: 'ZH_FEMALE_STANDARD',
    locale: 'zh-CN',
    providerModel: DEFAULT_TTS_PROVIDER_MODEL,
    providerVoice: 'longanhuan_v3.1',
    isDefault: true,
    enabled: true,
  },
  {
    voiceCode: 'ZH_MALE_STANDARD',
    locale: 'zh-CN',
    providerModel: DEFAULT_TTS_PROVIDER_MODEL,
    providerVoice: 'longcheng_v3.1',
    isDefault: false,
    enabled: false,
  },
  {
    voiceCode: 'ZH_CHILD_WARM',
    locale: 'zh-CN',
    providerModel: DEFAULT_TTS_PROVIDER_MODEL,
    providerVoice: 'longtong_v3.1',
    isDefault: false,
    enabled: false,
  },
  {
    voiceCode: 'EN_FEMALE_STANDARD',
    locale: 'en-US',
    providerModel: DEFAULT_TTS_PROVIDER_MODEL,
    providerVoice: 'bella_v3.1',
    isDefault: true,
    enabled: true,
  },
] as const;

export function listEnabledVoices(locale: TtsLocale): TtsVoiceCatalogEntry[] {
  return TTS_VOICE_CATALOG.filter((entry) => entry.locale === locale && entry.enabled);
}

export function getDefaultVoice(locale: TtsLocale): TtsVoiceCatalogEntry {
  const entry = TTS_VOICE_CATALOG.find(
    (item) => item.locale === locale && item.isDefault && item.enabled,
  );
  if (!entry) {
    throw new ApiError(
      `No enabled default TTS voice configured for locale ${locale}`,
      500,
      'TTS_DEFAULT_VOICE_MISSING',
    );
  }
  return entry;
}

export function resolveVoice(
  locale: TtsLocale,
  voiceCode?: string | null,
): TtsVoiceCatalogEntry {
  if (!voiceCode || voiceCode.trim().length === 0) {
    return getDefaultVoice(locale);
  }

  const entry = TTS_VOICE_CATALOG.find(
    (item) => item.locale === locale && item.voiceCode === voiceCode && item.enabled,
  );
  if (!entry) {
    throw new ApiError(
      `TTS voice ${voiceCode} is disabled or invalid for locale ${locale}`,
      400,
      'TTS_VOICE_DISABLED_OR_INVALID',
    );
  }
  return entry;
}
