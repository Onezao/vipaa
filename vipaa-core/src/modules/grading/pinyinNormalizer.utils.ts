/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { pinyin } from 'pinyin-pro';

const CJK_CHAR_PATTERN = /[\u4e00-\u9fff]/;
const UMLAUT_U_PATTERN = /\u00fc/g;

export function createPinyinTokenNormalizer(): (token: string) => string {
  return (token: string): string => {
    const trimmed = token.trim();
    if (trimmed.length === 0) {
      return '';
    }

    if (!CJK_CHAR_PATTERN.test(trimmed)) {
      return trimmed.toLowerCase();
    }

    const syllables = pinyin(trimmed, {
      toneType: 'none',
      type: 'array',
      nonZh: 'consecutive',
    });

    return syllables.join('').trim().toLowerCase().replace(UMLAUT_U_PATTERN, 'v');
  };
}
