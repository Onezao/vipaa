/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { pinyin } from 'pinyin-pro';

const CJK_CHAR_PATTERN = /[\u4e00-\u9fff]/;
const UMLAUT_U_PATTERN = /\u00fc/g;

export interface PinyinTokenNormalizerOptions {
  fuzzyPinyinEnabled?: boolean;
}

function normalizeRawPinyin(pinyinText: string): string {
  return pinyinText.trim().toLowerCase().replace(UMLAUT_U_PATTERN, 'v');
}

function applyFuzzyRules(value: string): string {
  return value
    .replace(/zh/g, 'z')
    .replace(/ch/g, 'c')
    .replace(/sh/g, 's')
    .replace(/ing/g, 'in')
    .replace(/eng/g, 'en')
    .replace(/ang/g, 'an');
}

function applyFuzzySyllable(syllable: string): string {
  return applyFuzzyRules(normalizeRawPinyin(syllable)).replace(/^l/, 'n');
}

export function applyFuzzyPinyin(pinyinText: string): string {
  // In pinyin every "l" is a syllable-initial consonant, so replacing all
  // occurrences stays consistent with per-syllable normalization even when
  // multiple syllables are concatenated without separators.
  return applyFuzzyRules(normalizeRawPinyin(pinyinText)).replace(/l/g, 'n');
}

export function getTokenPinyin(token: string): string {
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
  return normalizeRawPinyin(syllables.join(''));
}

export function isAccentOnlyPinyinPair(a: string, b: string): boolean {
  const left = normalizeRawPinyin(a);
  const right = normalizeRawPinyin(b);
  if (left.length === 0 || right.length === 0 || left === right) {
    return false;
  }
  const fuzzyLeft = applyFuzzyPinyin(left);
  const fuzzyRight = applyFuzzyPinyin(right);
  return fuzzyLeft.length > 0 && fuzzyLeft === fuzzyRight;
}

export function createPinyinTokenNormalizer(
  options?: PinyinTokenNormalizerOptions,
): (token: string) => string {
  const fuzzyPinyinEnabled = options?.fuzzyPinyinEnabled === true;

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

    const normalizedSyllables = syllables.map((syllable) => {
      const normalized = normalizeRawPinyin(syllable);
      return fuzzyPinyinEnabled ? applyFuzzySyllable(normalized) : normalized;
    });

    return normalizedSyllables.join('').trim();
  };
}
