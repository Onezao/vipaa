/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { createPinyinTokenNormalizer } from '../../src/modules/grading/pinyinNormalizer.utils.js';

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
});
