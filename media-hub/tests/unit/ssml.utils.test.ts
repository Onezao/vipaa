/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError } from '@topeetop/shared-core';
import {
  buildEnglishGoogleSsml,
  escapeXml,
  getEnglishSsmlParams,
} from '../../src/utils/ssml.utils.js';

describe('ssml.utils', () => {
  describe('escapeXml', () => {
    it('escapes all five XML special characters', () => {
      expect(escapeXml(`Tom & Jerry <"1"> 'ok'`)).toBe(
        'Tom &amp; Jerry &lt;&quot;1&quot;&gt; &apos;ok&apos;',
      );
    });
  });

  describe('getEnglishSsmlParams', () => {
    it('uses 85% / 80ms for multi-word sentences', () => {
      expect(getEnglishSsmlParams('Good morning, everyone!')).toEqual({
        isSentence: true,
        rate: '85%',
        breakTime: '80ms',
      });
    });

    it('uses 85% / 150ms for single words ending in ch/tch/dge/sh', () => {
      for (const word of ['church', 'watch', 'bridge', 'wash', 'WATCH!']) {
        expect(getEnglishSsmlParams(word)).toEqual({
          isSentence: false,
          rate: '85%',
          breakTime: '150ms',
        });
      }
    });

    it('uses 90% / 120ms for single words ending in plosives p/t/k/d/g/b', () => {
      for (const word of ['map', 'cat', 'book', 'bird', 'dog', 'club']) {
        expect(getEnglishSsmlParams(word)).toEqual({
          isSentence: false,
          rate: '90%',
          breakTime: '120ms',
        });
      }
    });

    it('uses 90% / 80ms for other single words', () => {
      for (const word of ['apple', 'sun', 'flower', 'music']) {
        expect(getEnglishSsmlParams(word)).toEqual({
          isSentence: false,
          rate: '90%',
          breakTime: '80ms',
        });
      }
    });

    it('throws ApiError on blank input', () => {
      expect(() => getEnglishSsmlParams('   ')).toThrow(ApiError);
    });
  });

  describe('buildEnglishGoogleSsml', () => {
    it('auto-appends a period for unpunctuated single words', () => {
      expect(buildEnglishGoogleSsml('watch')).toBe(
        '<speak><break time="20ms"/><prosody rate="85%">watch.</prosody><break time="150ms"/></speak>',
      );
      expect(buildEnglishGoogleSsml('book')).toBe(
        '<speak><break time="20ms"/><prosody rate="90%">book.</prosody><break time="120ms"/></speak>',
      );
      expect(buildEnglishGoogleSsml('apple')).toBe(
        '<speak><break time="20ms"/><prosody rate="90%">apple.</prosody><break time="80ms"/></speak>',
      );
    });

    it('does not append an extra period if word already ends with punctuation', () => {
      expect(buildEnglishGoogleSsml('really?')).toBe(
        '<speak><break time="20ms"/><prosody rate="90%">really?</prosody><break time="80ms"/></speak>',
      );
      expect(buildEnglishGoogleSsml('stop.')).toBe(
        '<speak><break time="20ms"/><prosody rate="90%">stop.</prosody><break time="120ms"/></speak>',
      );
    });

    it('escapes XML characters inside sentences without appending a period', () => {
      expect(buildEnglishGoogleSsml(`Rock & Roll's <best> "hit"`)).toBe(
        '<speak><break time="20ms"/><prosody rate="85%">Rock &amp; Roll&apos;s &lt;best&gt; &quot;hit&quot;</prosody><break time="80ms"/></speak>',
      );
    });

    it('throws ApiError on empty text', () => {
      expect(() => buildEnglishGoogleSsml('')).toThrow(ApiError);
    });
  });
});
