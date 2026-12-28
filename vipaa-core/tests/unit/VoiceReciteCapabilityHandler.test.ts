/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError } from '@topeetop/shared-core';
import type { CapabilityEvaluationContext } from '../../src/modules/grading/CapabilityRegistry.js';
import {
  VoiceReciteCapabilityHandler,
  type AsrGateway,
  type AsrTranscriptionRequest,
} from '../../src/modules/grading/VoiceReciteCapabilityHandler.js';
import {
  alignTokens,
  computeReciteScore,
  evaluateRecitation,
  normalizeReciteText,
} from '../../src/modules/grading/reciteDiff.utils.js';

describe('reciteDiffEngine', () => {
  describe('normalizeReciteText', () => {
    it('strips punctuation, collapses whitespace, lowercases English, and converts digits', () => {
      expect(normalizeReciteText('  Hello, World!! I have 2 cats & 100 pens. ', 'en')).toBe(
        'hello world i have two cats one hundred pens',
      );
    });

    it('handles multi-digit numbers in non-English text without punctuation', () => {
      expect(normalizeReciteText('a, b! 12 c.', 'zh')).toBe('a b twelve c');
    });
  });

  describe('computeReciteScore', () => {
    it('applies exact formula with 0.5 weight for inserts', () => {
      // (1 - (1 + 2 + 0.5 * 2) / 10) * 100 = 60
      expect(
        computeReciteScore({
          total: 10,
          replaceCount: 1,
          deleteCount: 2,
          insertCount: 2,
        }),
      ).toBe(60);

      // (1 - (0 + 0 + 0.5 * 1) / 4) * 100 = 87.5 -> 88
      expect(
        computeReciteScore({
          total: 4,
          replaceCount: 0,
          deleteCount: 0,
          insertCount: 1,
        }),
      ).toBe(88);
    });

    it('clamps score to [0, 100] and returns 0 when total <= 0', () => {
      expect(
        computeReciteScore({
          total: 5,
          replaceCount: 4,
          deleteCount: 3,
          insertCount: 2,
        }),
      ).toBe(0);

      expect(
        computeReciteScore({
          total: 5,
          replaceCount: 0,
          deleteCount: 0,
          insertCount: 0,
        }),
      ).toBe(100);

      expect(
        computeReciteScore({
          total: 0,
          replaceCount: 0,
          deleteCount: 0,
          insertCount: 0,
        }),
      ).toBe(0);
    });
  });

  describe('alignTokens', () => {
    it('returns all EQUAL when sequences match', () => {
      const result = alignTokens(['a', 'b', 'c'], ['a', 'b', 'c']);
      expect(result.replaceCount).toBe(0);
      expect(result.deleteCount).toBe(0);
      expect(result.insertCount).toBe(0);
      expect(result.ops.map((op) => op.type)).toEqual(['EQUAL', 'EQUAL', 'EQUAL']);
    });

    it('detects REPLACE, DELETE, INSERT, and mixed diffs', () => {
      const replace = alignTokens(['a', 'b', 'c'], ['a', 'x', 'c']);
      expect(replace.replaceCount).toBe(1);
      expect(replace.ops.map((op) => op.type)).toEqual(['EQUAL', 'REPLACE', 'EQUAL']);

      const del = alignTokens(['a', 'b', 'c'], ['a', 'c']);
      expect(del.deleteCount).toBe(1);
      expect(del.ops.map((op) => op.type)).toEqual(['EQUAL', 'DELETE', 'EQUAL']);

      const ins = alignTokens(['a', 'c'], ['a', 'b', 'c']);
      expect(ins.insertCount).toBe(1);
      expect(ins.ops.map((op) => op.type)).toEqual(['EQUAL', 'INSERT', 'EQUAL']);

      const mixed = alignTokens(
        ['a', 'b', 'c', 'd', 'e', 'f'],
        ['a', 'x', 'c', 'y', 'd', 'e'],
      );
      expect(mixed.replaceCount).toBe(1);
      expect(mixed.insertCount).toBe(1);
      expect(mixed.deleteCount).toBe(1);
    });
  });

  describe('evaluateRecitation', () => {
    it('evaluates English recitation with default pass threshold 85', () => {
      const result = evaluateRecitation({
        referenceText: 'To be or not to be, that is the question.',
        recognizedText: 'to be or not to be that is the question',
        language: 'en',
      });

      expect(result.score).toBe(100);
      expect(result.passed).toBe(true);
      expect(result.hasMistakes).toBe(false);
      expect(result.totalTokens).toBe(10);
      expect(result.wrongItems).toEqual([]);
    });

    it('supports custom tokenNormalizer while preserving original tokens in wrongItems', () => {
      const result = evaluateRecitation({
        referenceText: 'abcde',
        recognizedText: 'abXd',
        language: 'zh',
        tokenNormalizer: (token) => token.toLowerCase(),
      });

      expect(result.replaceCount).toBe(1);
      expect(result.deleteCount).toBe(1);
      expect(result.insertCount).toBe(0);
      expect(result.score).toBe(60);
      expect(result.passed).toBe(false);
      expect(result.hasMistakes).toBe(true);
      expect(result.wrongItems).toEqual([
        { type: 'REPLACE', expected: 'c', actual: 'X', expectedIndex: 2, actualIndex: 2 },
        { type: 'DELETE', expected: 'e', expectedIndex: 4 },
      ]);
    });
  });
});

describe('VoiceReciteCapabilityHandler', () => {
  const baseContext: CapabilityEvaluationContext = {
    accountId: 'acc123456789',
    taskId: 'tsk123456789',
    stepId: 'stp123456789',
    capabilityKey: 'voice_recite',
    stepPayload: {
      reference_text: 'Hello world from Vipaa',
      language: 'en',
      client_duration_sec: 1,
    },
    mediaUrls: [
      {
        mediaKey: 'med123456789',
        mediaType: 'AUDIO',
        url: 'https://storage.example.com/audio/signed.webm',
        sortOrder: 0,
      },
    ],
    practiceMode: 'PLANNED',
    locale: 'en-US',
  };

  it('exposes voice_recite key and VOICE_SECONDS quota resource', () => {
    const gateway: AsrGateway = { transcribe: jest.fn() };
    const handler = new VoiceReciteCapabilityHandler({ asrGateway: gateway });

    expect(handler.key).toBe('voice_recite');
    expect(handler.quotaResource).toBe('VOICE_SECONDS');
  });

  it('validates stepPayload bounds and defaults language to zh', () => {
    const gateway: AsrGateway = { transcribe: jest.fn() };
    const handler = new VoiceReciteCapabilityHandler({ asrGateway: gateway });

    const validated = handler.validateStepPayload({ reference_text: 'abc' });
    expect(validated.reference_text).toBe('abc');
    expect(validated.language).toBe('zh');

    expect(() => handler.validateStepPayload({ reference_text: '   ' })).toThrow(ApiError);
    expect(() => handler.validateStepPayload({ reference_text: 'a'.repeat(2001) })).toThrow(
      ApiError,
    );
    expect(() =>
      handler.validateStepPayload({ reference_text: 'ok', language: 'fr' }),
    ).toThrow(ApiError);
  });

  it('sends ONLY audioUrl and language to ASR gateway and uses authoritative usageSeconds', async () => {
    let capturedRequest: AsrTranscriptionRequest | undefined;
    const gateway: AsrGateway = {
      transcribe: jest.fn(async (request: AsrTranscriptionRequest) => {
        capturedRequest = request;
        return {
          transcript: 'Hello world from Vipaa',
          usageSeconds: 61.2,
          rawModelResponse: { model: 'qwen-audio-3.0-asr-flash' },
        };
      }),
    };

    const handler = new VoiceReciteCapabilityHandler({
      asrGateway: gateway,
      costPerMinuteFen: 3,
    });

    const result = await handler.evaluate(baseContext);

    expect(capturedRequest).toEqual({
      audioUrl: 'https://storage.example.com/audio/signed.webm',
      language: 'en',
    });
    expect(Object.keys(capturedRequest ?? {}).sort()).toEqual(['audioUrl', 'language']);
    expect('reference_text' in (capturedRequest ?? {})).toBe(false);
    expect('referenceText' in (capturedRequest ?? {})).toBe(false);

    expect(result.outcome).toBe('GRADED');
    expect(result.score).toBe(100);
    expect(result.passed).toBe(true);
    expect(result.hasMistakes).toBe(false);
    expect(result.audioDurationSec).toBe(62);
    expect(result.consumptionAmount).toBe(62);
    // ceil((61.2 / 60) * 3) = ceil(3.06) = 4
    expect(result.estimatedCostFen).toBe(4);
    expect(result.rawResult.noSpeechDetected).toBe(false);
  });

  it('handles empty ASR transcript as score 0 with noSpeechDetected', async () => {
    const gateway: AsrGateway = {
      transcribe: jest.fn(async () => ({
        transcript: '   ...  ',
        usageSeconds: 5,
      })),
    };
    const handler = new VoiceReciteCapabilityHandler({ asrGateway: gateway });

    const result = await handler.evaluate(baseContext);

    expect(result.score).toBe(0);
    expect(result.passed).toBe(false);
    expect(result.hasMistakes).toBe(true);
    expect(result.rawResult.noSpeechDetected).toBe(true);
    expect(result.audioDurationSec).toBe(5);
    expect(result.estimatedCostFen).toBe(1);
  });

  it('throws MISSING_AUDIO_MEDIA when no AUDIO item is provided', async () => {
    const gateway: AsrGateway = { transcribe: jest.fn() };
    const handler = new VoiceReciteCapabilityHandler({ asrGateway: gateway });

    await expect(
      handler.evaluate({
        ...baseContext,
        mediaUrls: [],
      }),
    ).rejects.toMatchObject({
      statusCode: 400,
      errorCode: 'MISSING_AUDIO_MEDIA',
    });
  });
});
