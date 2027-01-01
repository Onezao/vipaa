/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import {
  applyFuzzyPinyin,
  createPinyinTokenNormalizer,
  getTokenPinyin,
  isAccentOnlyPinyinPair,
} from '../../src/modules/grading/pinyinNormalizer.utils.js';

describe('createPinyinTokenNormalizer', () => {
  const normalize = createPinyinTokenNormalizer();

  it('normalizes single and multi-character CJK words to lowercase toneless pinyin', () => {
    expect(normalize('床')).toBe('chuang');
    expect(normalize('你好')).toBe('nihao');
    expect(normalize('春眠不觉晓')).toBe('chunmianbujuexiao');
  });

  it('normalizes umlaut u consistently to v', () => {
    expect(normalize('女')).toBe('nv');
    expect(normalize('绿')).toBe('lv');
  });

  it('passes through English words and numbers trimmed and lowercased', () => {
    expect(normalize('Hello')).toBe('hello');
    expect(normalize('  World  ')).toBe('world');
    expect(normalize(' 12345 ')).toBe('12345');
  });

  it('handles mixed CJK/ASCII and whitespace edge cases', () => {
    expect(normalize('')).toBe('');
    expect(normalize('   ')).toBe('');
    expect(normalize('  你好  ')).toBe('nihao');
    expect(normalize('第1题')).toBe('di1ti');
  });

  it('keeps fuzzy normalization disabled by default', () => {
    expect(normalize('山')).toBe('shan');
    expect(normalize('三')).toBe('san');
    expect(normalize('林')).toBe('lin');
    expect(normalize('铃')).toBe('ling');
    expect(normalize('你')).toBe('ni');
    expect(normalize('李')).toBe('li');
    expect(normalize('十')).toBe('shi');
    expect(normalize('四')).toBe('si');
    expect(normalize('十四')).toBe('shisi');
  });
});

describe('createPinyinTokenNormalizer with fuzzyPinyinEnabled', () => {
  const fuzzyNormalize = createPinyinTokenNormalizer({ fuzzyPinyinEnabled: true });

  it('normalizes retroflex initials zh/ch/sh to z/c/s', () => {
    expect(fuzzyNormalize('十')).toBe('si');
    expect(fuzzyNormalize('四')).toBe('si');
    expect(fuzzyNormalize('知')).toBe('zi');
    expect(fuzzyNormalize('吃')).toBe('ci');
    expect(fuzzyNormalize('十四')).toBe('sisi');
  });

  it('normalizes nasal endings ing/eng/ang to in/en/an', () => {
    expect(fuzzyNormalize('林')).toBe('nin');
    expect(fuzzyNormalize('铃')).toBe('nin');
    expect(fuzzyNormalize('山')).toBe('san');
    expect(fuzzyNormalize('三')).toBe('san');
    expect(fuzzyNormalize('灯')).toBe('den');
    expect(fuzzyNormalize('等')).toBe('den');
  });

  it('normalizes initial l to n per syllable', () => {
    expect(fuzzyNormalize('李')).toBe('ni');
    expect(fuzzyNormalize('你')).toBe('ni');
    expect(fuzzyNormalize('林')).toBe('nin');
    expect(fuzzyNormalize('绿色')).toBe('nvse');
  });

  it('leaves non-CJK tokens lowercased without fuzzy rewriting', () => {
    expect(fuzzyNormalize('Hello')).toBe('hello');
    expect(fuzzyNormalize('sing')).toBe('sing');
    expect(fuzzyNormalize('   ')).toBe('');
  });
});

describe('fuzzy pinyin helpers', () => {
  it('applyFuzzyPinyin applies rules in order', () => {
    expect(applyFuzzyPinyin('zhang')).toBe('zan');
    expect(applyFuzzyPinyin('chang')).toBe('can');
    expect(applyFuzzyPinyin('shang')).toBe('san');
    expect(applyFuzzyPinyin('ying')).toBe('yin');
    expect(applyFuzzyPinyin('cheng')).toBe('cen');
    expect(applyFuzzyPinyin('ling')).toBe('nin');
    expect(applyFuzzyPinyin('lin')).toBe('nin');
    expect(applyFuzzyPinyin('li')).toBe('ni');
    expect(applyFuzzyPinyin('')).toBe('');
    // Multi-syllable concatenated pinyin: every "l" is syllable-initial.
    expect(applyFuzzyPinyin('kuaile')).toBe('kuaine');
    expect(applyFuzzyPinyin('liling')).toBe('ninin');
    expect(applyFuzzyPinyin('ni lin')).toBe('ni nin');
  });

  it('getTokenPinyin returns raw toneless pinyin for CJK and lowercased token otherwise', () => {
    expect(getTokenPinyin('床')).toBe('chuang');
    expect(getTokenPinyin('女')).toBe('nv');
    expect(getTokenPinyin('Hello')).toBe('hello');
    expect(getTokenPinyin('')).toBe('');
  });

  it('isAccentOnlyPinyinPair detects nasal/retroflex/l-n differences only', () => {
    expect(isAccentOnlyPinyinPair('shan', 'san')).toBe(true);
    expect(isAccentOnlyPinyinPair('lin', 'ling')).toBe(true);
    expect(isAccentOnlyPinyinPair('ni', 'li')).toBe(true);
    expect(isAccentOnlyPinyinPair('si', 'shi')).toBe(true);
    expect(isAccentOnlyPinyinPair('shan', 'shan')).toBe(false);
    expect(isAccentOnlyPinyinPair('shan', 'gu')).toBe(false);
    expect(isAccentOnlyPinyinPair('si', 'shan')).toBe(false);
    expect(isAccentOnlyPinyinPair('kuaile', 'kuaine')).toBe(true);
    expect(isAccentOnlyPinyinPair('nilin', 'liling')).toBe(true);
    expect(isAccentOnlyPinyinPair('', '')).toBe(false);
  });
});
