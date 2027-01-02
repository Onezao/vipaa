/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { createHash } from 'node:crypto';
import { ApiError } from '@topeetop/shared-core';
import {
  buildSharedAudioStorageKey,
  computeAudioContentHash,
  normalizeTextByLocale,
} from '../../src/utils/normalization.utils.js';

describe('normalization.utils', () => {
  describe('normalizeTextByLocale', () => {
    it('normalizes zh-CN with NFKC, trims, folds whitespace, and preserves punctuation', () => {
      const input = '  《静夜思》：床前明月光，\t\n疑是地上霜。  １２３！  ';
      expect(normalizeTextByLocale(input, 'zh-CN')).toBe('《静夜思》:床前明月光, 疑是地上霜。 123!');
    });

    it('normalizes en-* with trim, lowercase, whitespace folding, and strips only trailing dots/commas', () => {
      expect(normalizeTextByLocale('  Hello,   World...  ', 'en-US')).toBe('hello, world');
      expect(normalizeTextByLocale('  Apple., , ', 'en-GB')).toBe('apple');
    });

    it('strictly preserves trailing ? and ! intonation markers for English text', () => {
      expect(normalizeTextByLocale('  How are   you?  ', 'en-US')).toBe('how are you?');
      expect(normalizeTextByLocale('  Watch out!! ', 'en-US')).toBe('watch out!!');
      expect(normalizeTextByLocale('Really?!', 'en-US')).toBe('really?!');
    });

    it('throws ApiError when locale is empty', () => {
      expect(() => normalizeTextByLocale('hello', '   ')).toThrow(ApiError);
    });
  });

  describe('computeAudioContentHash', () => {
    it('computes SHA-256("${locale}\\0${voiceCode}\\0${normalized}") as 64-char lowercase hex', () => {
      const hash = computeAudioContentHash('  Hello, World. ', 'en-US', 'EN_FEMALE_STANDARD');
      const expected = createHash('sha256')
        .update('en-US\0EN_FEMALE_STANDARD\0hello, world', 'utf8')
        .digest('hex');

      expect(hash).toBe(expected);
      expect(hash).toMatch(/^[a-f0-9]{64}$/);
    });

    it('produces identical hashes for equivalent English inputs and distinct hashes for ? vs .', () => {
      const h1 = computeAudioContentHash('Hello World.', 'en-US', 'EN_FEMALE_STANDARD');
      const h2 = computeAudioContentHash('  hello   world,,,  ', 'en-US', 'EN_FEMALE_STANDARD');
      const hQuestion = computeAudioContentHash('Hello World?', 'en-US', 'EN_FEMALE_STANDARD');

      expect(h1).toBe(h2);
      expect(hQuestion).not.toBe(h1);
    });

    it('produces distinct hashes across voice codes and locales', () => {
      const hashA = computeAudioContentHash('test', 'en-US', 'EN_FEMALE_STANDARD');
      const hashB = computeAudioContentHash('test', 'en-US', 'EN_MALE_STANDARD');
      const hashC = computeAudioContentHash('test', 'en-GB', 'EN_FEMALE_STANDARD');

      expect(hashA).not.toBe(hashB);
      expect(hashA).not.toBe(hashC);
    });

    it('throws ApiError when normalized text is empty', () => {
      expect(() => computeAudioContentHash('  ...  ', 'en-US', 'EN_FEMALE_STANDARD')).toThrow(
        ApiError,
      );
      expect(() => computeAudioContentHash('   ', 'zh-CN', 'ZH_FEMALE_STANDARD')).toThrow(
        ApiError,
      );
    });
  });

  describe('buildSharedAudioStorageKey', () => {
    it('builds immutable revisioned storage key audio/shared/{hash}_v{revision}.mp3', () => {
      const hash = computeAudioContentHash('床前明月光', 'zh-CN', 'ZH_FEMALE_STANDARD');
      expect(buildSharedAudioStorageKey(hash)).toBe(`audio/shared/${hash}_v1.mp3`);
      expect(buildSharedAudioStorageKey(hash, 3)).toBe(`audio/shared/${hash}_v3.mp3`);
    });

    it('rejects malformed content hash or invalid revision', () => {
      expect(() => buildSharedAudioStorageKey('not-a-hash', 1)).toThrow(ApiError);
      const validHash = 'a'.repeat(64);
      expect(() => buildSharedAudioStorageKey(validHash, 0)).toThrow(ApiError);
      expect(() => buildSharedAudioStorageKey(validHash, -1)).toThrow(ApiError);
      expect(() => buildSharedAudioStorageKey(validHash, 1.5)).toThrow(ApiError);
    });
  });
});
