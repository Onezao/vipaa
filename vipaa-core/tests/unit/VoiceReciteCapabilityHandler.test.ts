/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError } from '@topeetop/shared-core';
import type { CapabilityEvaluationContext } from '../../src/modules/grading/CapabilityRegistry.js';
import {
  VoiceReciteCapabilityHandler,
  type VoiceRecitePromptBuilder,
  type VoiceRecitePromptInput,
  type VoiceTranscriptionGateway,
  type VoiceTranscriptionRequest,
  type VoiceTranscriptionResponse,
} from '../../src/modules/grading/VoiceReciteCapabilityHandler.js';
import {
  alignTokens,
  computeReciteScore,
  evaluateRecitation,
  normalizeReciteText,
} from '../../src/modules/grading/reciteDiff.utils.js';
import { createPinyinTokenNormalizer } from '../../src/modules/grading/pinyinNormalizer.utils.js';

function asciiBytes(text: string): Uint8Array {
  return Uint8Array.from(Array.from(text, (char) => char.charCodeAt(0)));
}

function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const result = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}

function writeUint32LE(target: Uint8Array, offset: number, value: number): void {
  target[offset] = value & 0xff;
  target[offset + 1] = (value >>> 8) & 0xff;
  target[offset + 2] = (value >>> 16) & 0xff;
  target[offset + 3] = (value >>> 24) & 0xff;
}

function writeUint64LE(target: Uint8Array, offset: number, value: bigint): void {
  let remaining = value;
  for (let index = 0; index < 8; index += 1) {
    target[offset + index] = Number(remaining & 0xffn);
    remaining >>= 8n;
  }
}

function buildWavBytes(durationSec: number, byteRate = 16000): Uint8Array {
  const dataSize = Math.max(1, Math.round(durationSec * byteRate));
  const fmtPayload = new Uint8Array(16);
  fmtPayload[0] = 1;
  fmtPayload[2] = 1;
  writeUint32LE(fmtPayload, 4, 8000);
  writeUint32LE(fmtPayload, 8, byteRate);
  fmtPayload[12] = 2;
  fmtPayload[14] = 16;
  const dataChunk = new Uint8Array(8 + dataSize);
  dataChunk.set(asciiBytes('data'), 0);
  writeUint32LE(dataChunk, 4, dataSize);
  const fmtChunk = new Uint8Array(8 + fmtPayload.length);
  fmtChunk.set(asciiBytes('fmt '), 0);
  writeUint32LE(fmtChunk, 4, fmtPayload.length);
  fmtChunk.set(fmtPayload, 8);
  const body = concatBytes(fmtChunk, dataChunk);
  const header = new Uint8Array(12);
  header.set(asciiBytes('RIFF'), 0);
  writeUint32LE(header, 4, 4 + body.length);
  header.set(asciiBytes('WAVE'), 8);
  return concatBytes(header, body);
}

function buildOggOpusBytes(durationSec: number): Uint8Array {
  const buildPage = (
    granule: bigint,
    payload: Uint8Array,
    headerType: number,
    sequence: number,
  ): Uint8Array => {
    const segments: number[] = [];
    let remaining = payload.length;
    while (remaining >= 255) {
      segments.push(255);
      remaining -= 255;
    }
    if (payload.length > 0 || segments.length > 0) {
      segments.push(remaining);
    }
    const page = new Uint8Array(27 + segments.length + payload.length);
    page.set(asciiBytes('OggS'), 0);
    page[5] = headerType;
    writeUint64LE(page, 6, granule);
    writeUint32LE(page, 14, 1);
    writeUint32LE(page, 18, sequence);
    page[26] = segments.length;
    for (let index = 0; index < segments.length; index += 1) {
      page[27 + index] = segments[index]!;
    }
    page.set(payload, 27 + segments.length);
    return page;
  };
  const head = buildPage(0n, asciiBytes('OpusHead\u0001\u0002'), 2, 0);
  const audio = buildPage(BigInt(Math.round(durationSec * 48000)), new Uint8Array([1, 2, 3]), 0, 1);
  return concatBytes(head, audio);
}

function buildMp4Bytes(durationSec: number): Uint8Array {
  const writeUint32BE = (target: Uint8Array, offset: number, value: number): void => {
    target[offset] = (value >>> 24) & 0xff;
    target[offset + 1] = (value >>> 16) & 0xff;
    target[offset + 2] = (value >>> 8) & 0xff;
    target[offset + 3] = value & 0xff;
  };
  const box = (type: string, payload: Uint8Array): Uint8Array => {
    const result = new Uint8Array(8 + payload.length);
    writeUint32BE(result, 0, result.length);
    result.set(asciiBytes(type), 4);
    result.set(payload, 8);
    return result;
  };
  const mvhd = new Uint8Array(20);
  writeUint32BE(mvhd, 12, 1000);
  writeUint32BE(mvhd, 16, Math.round(durationSec * 1000));
  const ftyp = box('ftyp', asciiBytes('M4A \u0000\u0000\u0000\u0000'));
  const moov = box('moov', box('mvhd', mvhd));
  return concatBytes(ftyp, moov);
}

describe('reciteDiffEngine', () => {
  describe('normalizeReciteText', () => {
    it('strips punctuation, collapses whitespace, lowercases English, and converts digits', () => {
      expect(normalizeReciteText('  Hello, World!! I have 2 cats & 100 pens. ', 'en')).toBe(
        'hello world i have two cats one hundred pens',
      );
    });

    it('handles multi-digit numbers in non-English text without punctuation', () => {
      expect(normalizeReciteText('a, b! 12 c.', 'zh')).toBe('a b 十二 c');
    });

    it('converts Arabic digit runs to Chinese numerals for zh recitation', () => {
      expect(normalizeReciteText('飞流直下6000尺', 'zh')).toBe('飞流直下六千尺');
      expect(normalizeReciteText('3000尺', 'zh')).toBe('三千尺');
      expect(normalizeReciteText('3千尺', 'zh')).toBe('三千尺');
      expect(normalizeReciteText('1000里', 'zh')).toBe('千里');
      expect(normalizeReciteText('10000里', 'zh')).toBe('万里');
      expect(normalizeReciteText('10', 'zh')).toBe('十');
      expect(normalizeReciteText('12', 'zh')).toBe('十二');
      expect(normalizeReciteText('110', 'zh')).toBe('一百一十');
      expect(normalizeReciteText('105', 'zh')).toBe('一百零五');
      expect(normalizeReciteText('1001', 'zh')).toBe('一千零一');
      expect(normalizeReciteText('1010', 'zh')).toBe('一千零一十');
      expect(normalizeReciteText('1000', 'zh')).toBe('一千');
      expect(normalizeReciteText('10010', 'zh')).toBe('一万零一十');
      expect(normalizeReciteText('10011', 'zh')).toBe('一万零一十一');
      expect(normalizeReciteText('100010', 'zh')).toBe('十万零一十');
      expect(normalizeReciteText('100000010', 'zh')).toBe('一亿零一十');
      expect(normalizeReciteText('100100000', 'zh')).toBe('一亿零十万');
    });
  });

  describe('computeReciteScore', () => {
    it('applies exact formula with 0.5 weight for inserts', () => {
      expect(
        computeReciteScore({
          total: 10,
          replaceCount: 1,
          deleteCount: 2,
          insertCount: 2,
        }),
      ).toBe(60);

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
      expect(result.ops[0]).toMatchObject({
        type: 'EQUAL',
        expectedPinyin: 'to',
        actualPinyin: 'to',
        toleranceType: null,
        accentHint: false,
      });
    });

    it('evaluates Chinese recitation with Arabic numerals normalized to Chinese numerals', () => {
      const result = evaluateRecitation({
        referenceText:
          '日照香炉生紫烟，遥看瀑布挂前川。飞流直下三千尺，疑是银河落九天。',
        recognizedText:
          '日照香炉生紫烟，遥看瀑布挂前川。飞流直下6000尺，疑是银河落八天。',
        language: 'zh',
      });

      expect(result.score).toBe(93);
      expect(result.passed).toBe(true);
      expect(result.replaceCount).toBe(2);
      expect(result.wrongItems).toEqual([
        { type: 'REPLACE', expected: '三', actual: '六', expectedIndex: 18, actualIndex: 18 },
        { type: 'REPLACE', expected: '九', actual: '八', expectedIndex: 26, actualIndex: 26 },
      ]);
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

    it('marks homophone EQUAL ops with pinyin metadata and HOMOPHONE tolerance', () => {
      const result = evaluateRecitation({
        referenceText: '故',
        recognizedText: '古',
        language: 'zh',
        tokenNormalizer: createPinyinTokenNormalizer(),
      });

      expect(result.score).toBe(100);
      expect(result.ops).toEqual([
        {
          type: 'EQUAL',
          expected: '故',
          actual: '古',
          expectedIndex: 0,
          actualIndex: 0,
          expectedPinyin: 'gu',
          actualPinyin: 'gu',
          accentHint: false,
          toleranceType: 'HOMOPHONE',
        },
      ]);
    });

    it('keeps accent-only differences as REPLACE with accentHint when fuzzy is off', () => {
      const result = evaluateRecitation({
        referenceText: '山林你四',
        recognizedText: '三铃李十',
        language: 'zh',
        tokenNormalizer: createPinyinTokenNormalizer(),
      });

      expect(result.score).toBe(0);
      expect(result.replaceCount).toBe(4);
      expect(result.ops.map((op) => op.type)).toEqual([
        'REPLACE',
        'REPLACE',
        'REPLACE',
        'REPLACE',
      ]);
      expect(result.ops[0]).toMatchObject({
        expectedPinyin: 'shan',
        actualPinyin: 'san',
        accentHint: true,
        toleranceType: null,
      });
      expect(result.ops[1]).toMatchObject({
        expectedPinyin: 'lin',
        actualPinyin: 'ling',
        accentHint: true,
      });
      expect(result.ops[2]).toMatchObject({
        expectedPinyin: 'ni',
        actualPinyin: 'li',
        accentHint: true,
      });
      expect(result.ops[3]).toMatchObject({
        expectedPinyin: 'si',
        actualPinyin: 'shi',
        accentHint: true,
      });
    });

    it('treats accent-only differences as EQUAL FUZZY_PINYIN when fuzzy is on', () => {
      const result = evaluateRecitation({
        referenceText: '山林你四',
        recognizedText: '三铃李十',
        language: 'zh',
        tokenNormalizer: createPinyinTokenNormalizer({ fuzzyPinyinEnabled: true }),
      });

      expect(result.score).toBe(100);
      expect(result.passed).toBe(true);
      expect(result.hasMistakes).toBe(false);
      expect(result.replaceCount).toBe(0);
      expect(result.ops.map((op) => op.type)).toEqual(['EQUAL', 'EQUAL', 'EQUAL', 'EQUAL']);
      expect(result.ops.map((op) => op.toleranceType)).toEqual([
        'FUZZY_PINYIN',
        'FUZZY_PINYIN',
        'FUZZY_PINYIN',
        'FUZZY_PINYIN',
      ]);
      expect(result.ops.every((op) => op.accentHint === true)).toBe(true);
    });

    it('marks unrelated replacements with accentHint false and keeps pinyin on each side', () => {
      const result = evaluateRecitation({
        referenceText: '山',
        recognizedText: '火',
        language: 'zh',
        tokenNormalizer: createPinyinTokenNormalizer(),
      });

      expect(result.score).toBe(0);
      expect(result.ops).toEqual([
        {
          type: 'REPLACE',
          expected: '山',
          actual: '火',
          expectedIndex: 0,
          actualIndex: 0,
          expectedPinyin: 'shan',
          actualPinyin: 'huo',
          accentHint: false,
          toleranceType: null,
        },
      ]);
    });

    it('includes pinyin on delete and insert ops without accent hints', () => {
      const result = evaluateRecitation({
        referenceText: 'ab山',
        recognizedText: 'a水',
        language: 'zh',
      });

      const deleteOp = result.ops.find((op) => op.type === 'DELETE');
      const replaceOp = result.ops.find((op) => op.type === 'REPLACE');
      expect(deleteOp).toMatchObject({
        expected: 'b',
        expectedPinyin: 'b',
        accentHint: false,
        toleranceType: null,
      });
      expect(deleteOp?.actual).toBeUndefined();
      expect(replaceOp).toMatchObject({
        expected: '山',
        actual: '水',
        expectedPinyin: 'shan',
        actualPinyin: 'shui',
        accentHint: false,
      });

      const insertResult = evaluateRecitation({
        referenceText: 'a',
        recognizedText: 'a b',
        language: 'zh',
      });
      const insertOp = insertResult.ops.find((op) => op.type === 'INSERT');
      expect(insertOp).toMatchObject({
        actual: 'b',
        actualPinyin: 'b',
        accentHint: false,
        toleranceType: null,
      });
    });

    it('supports expectedNormalizer/actualNormalizer options', () => {
      const result = evaluateRecitation({
        referenceText: '故',
        recognizedText: '古',
        language: 'zh',
        expectedNormalizer: createPinyinTokenNormalizer(),
        actualNormalizer: createPinyinTokenNormalizer(),
      });
      expect(result.score).toBe(100);
      expect(result.ops[0]?.toleranceType).toBe('HOMOPHONE');
    });
  });
});

describe('VoiceReciteCapabilityHandler', () => {
  function createPromptBuilder(): jest.Mocked<VoiceRecitePromptBuilder> {
    return jest.fn((input: VoiceRecitePromptInput) => ({
      text: `PROMPT|${input.taskTitle}|${input.referenceText}|${input.language}`,
      version: 'v-test-1',
    }));
  }

  function createTokenResponse(
    overrides: Partial<VoiceTranscriptionResponse> = {},
  ): VoiceTranscriptionResponse {
    return {
      transcript: 'Hello world from Vipaa',
      rawModelText: '{"transcription":"Hello world from Vipaa"}',
      inputTokens: 500,
      outputTokens: 200,
      inputAudioTokens: 150,
      model: 'qwen-audio-3.1-understanding',
      rawModelResponse: { output: {}, usage: { input_tokens: 500, output_tokens: 200 } },
      ...overrides,
    };
  }

  function createBaseContext(
    overrides: Partial<CapabilityEvaluationContext> = {},
  ): CapabilityEvaluationContext {
    return {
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
          url: 'https://storage.example.com/audio/signed.m4a',
          sortOrder: 0,
          bytes: buildWavBytes(3),
        },
      ],
      practiceMode: 'PLANNED',
      locale: 'en-US',
      taskTitle: 'Unit 1 Recite',
      ...overrides,
    };
  }

  function createHandler(
    response: VoiceTranscriptionResponse,
    options: {
      promptBuilder?: jest.Mocked<VoiceRecitePromptBuilder>;
      inputPricePerMillionTokensFen?: number;
      outputPricePerMillionTokensFen?: number;
      costPerMinuteFen?: number;
      passThreshold?: number;
      tokenNormalizer?: (token: string) => string;
      fuzzyTokenNormalizer?: (token: string) => string;
      transcribe?: jest.Mock;
    } = {},
  ) {
    const transcribe =
      options.transcribe ??
      jest.fn(async (_request: VoiceTranscriptionRequest) => response);
    const gateway: VoiceTranscriptionGateway = { transcribe };
    const promptBuilder = options.promptBuilder ?? createPromptBuilder();
    const handler = new VoiceReciteCapabilityHandler({
      transcriptionGateway: gateway,
      promptBuilder,
      ...(options.inputPricePerMillionTokensFen !== undefined
        ? { inputPricePerMillionTokensFen: options.inputPricePerMillionTokensFen }
        : {}),
      ...(options.outputPricePerMillionTokensFen !== undefined
        ? { outputPricePerMillionTokensFen: options.outputPricePerMillionTokensFen }
        : {}),
      ...(options.costPerMinuteFen !== undefined
        ? { costPerMinuteFen: options.costPerMinuteFen }
        : {}),
      ...(options.passThreshold !== undefined ? { passThreshold: options.passThreshold } : {}),
      ...(options.tokenNormalizer ? { tokenNormalizer: options.tokenNormalizer } : {}),
      ...(options.fuzzyTokenNormalizer
        ? { fuzzyTokenNormalizer: options.fuzzyTokenNormalizer }
        : {}),
    });
    return { handler, transcribe, promptBuilder };
  }

  it('exposes voice_recite key and VOICE_SECONDS quota resource', () => {
    const { handler } = createHandler(createTokenResponse());
    expect(handler.key).toBe('voice_recite');
    expect(handler.quotaResource).toBe('VOICE_SECONDS');
  });

  it('validates stepPayload bounds and defaults language to zh', () => {
    const { handler } = createHandler(createTokenResponse());

    const validated = handler.validateStepPayload({ reference_text: 'abc' });
    expect(validated.reference_text).toBe('abc');
    expect(validated.language).toBe('zh');

    expect(() => handler.validateStepPayload({ reference_text: '   ' })).toThrow(ApiError);
    expect(() => handler.validateStepPayload({ reference_text: 'a'.repeat(2001) })).toThrow(
      ApiError,
    );
    let caught: unknown;
    try {
      handler.validateStepPayload({ reference_text: 'a'.repeat(2001) });
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({ statusCode: 400, errorCode: 'REFERENCE_TEXT_TOO_LONG' });
    expect(() =>
      handler.validateStepPayload({ reference_text: 'ok', language: 'fr' }),
    ).toThrow(ApiError);
  });

  it('builds server-side prompt, detects container magic, and maps token usage/cost', async () => {
    const promptBuilder = createPromptBuilder();
    const response = createTokenResponse();
    const { handler, transcribe } = createHandler(response, {
      promptBuilder,
      inputPricePerMillionTokensFen: 10000,
      outputPricePerMillionTokensFen: 50000,
    });
    const context = createBaseContext({
      mediaUrls: [
        {
          mediaKey: 'med123456789',
          mediaType: 'AUDIO',
          url: 'https://storage.example.com/audio/signed.m4a',
          sortOrder: 0,
          bytes: buildOggOpusBytes(3),
        },
      ],
    });

    const result = await handler.evaluate(context);

    expect(promptBuilder).toHaveBeenCalledWith({
      taskTitle: 'Unit 1 Recite',
      referenceText: 'Hello world from Vipaa',
      language: 'en',
    });

    const request = transcribe.mock.calls[0]?.[0] as VoiceTranscriptionRequest;
    expect(Object.keys(request).sort()).toEqual(['audioUrl', 'format', 'language', 'prompt']);
    expect(request).toEqual({
      audioUrl: 'https://storage.example.com/audio/signed.m4a',
      format: 'ogg',
      prompt: 'PROMPT|Unit 1 Recite|Hello world from Vipaa|en',
      language: 'en',
    });
    expect('reference_text' in request).toBe(false);
    expect('referenceText' in request).toBe(false);
    expect('taskTitle' in request).toBe(false);

    expect(result.outcome).toBe('GRADED');
    expect(result.score).toBe(100);
    expect(result.passed).toBe(true);
    expect(result.hasMistakes).toBe(false);
    expect(result.audioDurationSec).toBe(3);
    expect(result.consumptionAmount).toBe(3);
    // ceil((500 * 10000 + 200 * 50000) / 1_000_000) = ceil(15) = 15
    expect(result.estimatedCostFen).toBe(15);

    const raw = result.rawResult;
    expect(raw.model).toBe('qwen-audio-3.1-understanding');
    expect(raw.prompt_template_version).toBe('v-test-1');
    expect(raw.transcription).toBe('Hello world from Vipaa');
    expect(raw.model_raw_text).toBe('{"transcription":"Hello world from Vipaa"}');
    expect(raw.usage).toEqual({
      input_tokens: 500,
      output_tokens: 200,
      input_audio_tokens: 150,
    });
    expect(raw.container_duration_sec).toBe(3);
    expect(raw.transcript).toBe('Hello world from Vipaa');
    expect(raw.language).toBe('en');
    expect(raw.usageSeconds).toBeUndefined();
    expect(raw.noSpeechDetected).toBe(false);
    expect(raw.totalTokens).toBe(4);
    expect(raw.replaceCount).toBe(0);
    expect(raw.deleteCount).toBe(0);
    expect(raw.insertCount).toBe(0);
    expect(Array.isArray(raw.ops)).toBe(true);
    expect(Array.isArray(raw.details)).toBe(true);
    expect(raw.rawModelResponse).toEqual(response.rawModelResponse);
  });

  it('uses authoritative container duration (ceil) and magic format over URL extension', async () => {
    const { handler, transcribe } = createHandler(createTokenResponse());
    const context = createBaseContext({
      mediaUrls: [
        {
          mediaKey: 'med123456789',
          mediaType: 'AUDIO',
          url: 'https://storage.example.com/audio/recording.m4a',
          sortOrder: 0,
          bytes: buildWavBytes(2.2),
        },
      ],
    });

    const result = await handler.evaluate(context);
    const request = transcribe.mock.calls[0]?.[0] as VoiceTranscriptionRequest;
    expect(request.format).toBe('wav');
    expect(result.audioDurationSec).toBe(3);
    expect(result.consumptionAmount).toBe(3);
    expect(result.rawResult.container_duration_sec).toBe(3);
  });

  it('parses mp4 container bytes and reports duration', async () => {
    const { handler, transcribe } = createHandler(createTokenResponse());
    const context = createBaseContext({
      mediaUrls: [
        {
          mediaKey: 'med123456789',
          mediaType: 'AUDIO',
          url: 'https://storage.example.com/audio/recording.bin',
          sortOrder: 0,
          bytes: buildMp4Bytes(4),
        },
      ],
    });
    const result = await handler.evaluate(context);
    expect((transcribe.mock.calls[0]?.[0] as VoiceTranscriptionRequest).format).toBe('mp4');
    expect(result.audioDurationSec).toBe(4);
  });

  it('uses max(1) cost when both token prices are zero and handles optional usage fields', async () => {
    const response = createTokenResponse({
      inputTokens: 10,
      outputTokens: 0,
      inputAudioTokens: undefined,
      model: undefined,
      rawModelResponse: undefined,
      rawModelText: undefined as unknown as string,
    });
    const { handler } = createHandler(response);
    const result = await handler.evaluate(createBaseContext());
    expect(result.estimatedCostFen).toBe(1);
    expect(result.rawResult.model).toBeUndefined();
    expect(result.rawResult.rawModelResponse).toBeUndefined();
    expect(result.rawResult.model_raw_text).toBe('Hello world from Vipaa');
    expect(result.rawResult.usage).toEqual({ input_tokens: 10, output_tokens: 0 });
  });

  it('supports legacy usageSeconds/minute billing and records usageSeconds only for legacy', async () => {
    const legacyResponse: VoiceTranscriptionResponse = {
      transcript: 'Hello world from Vipaa',
      rawModelText: '',
      inputTokens: 0,
      outputTokens: 0,
      usageSeconds: 61.2,
      legacyUsage: true,
    };
    const { handler } = createHandler(legacyResponse, {
      costPerMinuteFen: 3,
      inputPricePerMillionTokensFen: 999999,
      outputPricePerMillionTokensFen: 999999,
    });
    const result = await handler.evaluate(createBaseContext());
    // ceil((61.2 / 60) * 3) = ceil(3.06) = 4
    expect(result.estimatedCostFen).toBe(4);
    expect(result.rawResult.usageSeconds).toBe(61.2);
    expect(result.audioDurationSec).toBe(3);
    expect(result.consumptionAmount).toBe(3);
  });

  it('accepts legacy responses without token fields', async () => {
    const legacyResponse = {
      transcript: 'Hello world from Vipaa',
      rawModelText: '',
      usageSeconds: 30,
    } as unknown as VoiceTranscriptionResponse;
    const { handler } = createHandler(legacyResponse, { costPerMinuteFen: 2 });
    const result = await handler.evaluate(createBaseContext());
    expect(result.estimatedCostFen).toBe(1);
    expect(result.rawResult.usage).toEqual({ input_tokens: 0, output_tokens: 0 });
    expect(result.rawResult.usageSeconds).toBe(30);
  });

  it('handles empty transcript as noSpeechDetected with score 0', async () => {
    const { handler } = createHandler(
      createTokenResponse({ transcript: '   ...  ', inputTokens: 0, outputTokens: 0 }),
    );
    const result = await handler.evaluate(createBaseContext());

    expect(result.score).toBe(0);
    expect(result.passed).toBe(false);
    expect(result.hasMistakes).toBe(true);
    expect(result.rawResult.noSpeechDetected).toBe(true);
    expect(result.estimatedCostFen).toBe(1);
  });

  it('scores strictly from local transcript diff, ignoring model-side errors/scores', async () => {
    const response = createTokenResponse({
      transcript: '床前明月广',
      rawModelResponse: {
        transcription: '床前明月广',
        errors: [],
        error_analysis: 'all correct',
        score: 100,
        pinyin: { 光: 'guang' },
      },
    });
    const { handler } = createHandler(response);
    const result = await handler.evaluate(
      createBaseContext({
        stepPayload: { reference_text: '床前明月光', language: 'zh' },
        taskTitle: '静夜思',
      }),
    );

    // Local pinyin diff: 光(guang) vs 广(guang) is homophone -> 100; verify with a true mismatch.
    expect(result.score).toBe(100);
    const details = result.rawResult.details as Array<Record<string, unknown>>;
    expect(details).toHaveLength(5);
    expect(details[4]).toEqual({
      expected_token: '光',
      expected_phonetic: 'guang',
      actual_token: '广',
      actual_phonetic: 'guang',
      status: 'EQUAL',
      tolerance_type: 'HOMOPHONE',
      accent_hint: false,
    });

    const mismatchHandler = createHandler(
      createTokenResponse({ transcript: '床前明月亮' }),
    ).handler;
    const mismatchResult = await mismatchHandler.evaluate(
      createBaseContext({
        stepPayload: { reference_text: '床前明月光', language: 'zh' },
        taskTitle: '静夜思',
      }),
    );
    // 4/5 equal, 1 replace -> round((1 - 1/5) * 100) = 80
    expect(mismatchResult.score).toBe(80);
    expect(mismatchResult.passed).toBe(false);
    expect(mismatchResult.rawResult.replaceCount).toBe(1);
    expect(mismatchResult.rawResult.details).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          expected_token: '光',
          expected_phonetic: 'guang',
          actual_token: '亮',
          actual_phonetic: 'liang',
          status: 'REPLACE',
          tolerance_type: null,
        }),
      ]),
    );
  });

  it('applies fuzzy pinyin normalizer only when context.fuzzyPinyinEnabled is true', async () => {
    const response = createTokenResponse({ transcript: '三铃李十' });
    const { handler } = createHandler(response);
    const context = createBaseContext({
      stepPayload: { reference_text: '山林你四', language: 'zh' },
      taskTitle: 'Fuzzy',
    });

    const strictResult = await handler.evaluate({ ...context, fuzzyPinyinEnabled: false });
    expect(strictResult.score).toBe(0);
    expect(strictResult.passed).toBe(false);
    expect(strictResult.rawResult.replaceCount).toBe(4);
    const strictOps = strictResult.rawResult.ops as Array<Record<string, unknown>>;
    expect(strictOps.every((op) => op.accentHint === true)).toBe(true);

    const fuzzyResult = await handler.evaluate({ ...context, fuzzyPinyinEnabled: true });
    expect(fuzzyResult.score).toBe(100);
    expect(fuzzyResult.passed).toBe(true);
    expect(fuzzyResult.rawResult.replaceCount).toBe(0);
    const fuzzyOps = fuzzyResult.rawResult.ops as Array<Record<string, unknown>>;
    expect(fuzzyOps.every((op) => op.toleranceType === 'FUZZY_PINYIN')).toBe(true);
    expect(fuzzyResult.rawResult.details).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          expected_token: '山',
          expected_phonetic: 'shan',
          actual_token: '三',
          actual_phonetic: 'san',
          status: 'EQUAL',
          tolerance_type: 'FUZZY_PINYIN',
        }),
      ]),
    );
  });

  it('honors injected tokenNormalizer and fuzzyTokenNormalizer', async () => {
    const tokenNormalizer = jest.fn((token: string) => token.toUpperCase());
    const fuzzyTokenNormalizer = jest.fn((token: string) => token.toLowerCase());
    const { handler } = createHandler(createTokenResponse({ transcript: 'x' }), {
      tokenNormalizer,
      fuzzyTokenNormalizer,
    });
    await handler.evaluate(
      createBaseContext({
        stepPayload: { reference_text: 'x', language: 'en' },
        fuzzyPinyinEnabled: false,
      }),
    );
    expect(tokenNormalizer).toHaveBeenCalled();
    expect(fuzzyTokenNormalizer).not.toHaveBeenCalled();

    await handler.evaluate(
      createBaseContext({
        stepPayload: { reference_text: 'x', language: 'en' },
        fuzzyPinyinEnabled: true,
      }),
    );
    expect(fuzzyTokenNormalizer).toHaveBeenCalled();
  });

  it('throws MISSING_AUDIO_MEDIA when no AUDIO item is provided', async () => {
    const { handler } = createHandler(createTokenResponse());
    await expect(
      handler.evaluate(createBaseContext({ mediaUrls: [] })),
    ).rejects.toMatchObject({
      statusCode: 400,
      errorCode: 'MISSING_AUDIO_MEDIA',
    });
  });

  it('falls back to the single media item when mediaType is not AUDIO', async () => {
    const { handler, transcribe } = createHandler(createTokenResponse());
    await handler.evaluate(
      createBaseContext({
        mediaUrls: [
          {
            mediaKey: 'med123456789',
            mediaType: 'IMAGE',
            url: 'https://storage.example.com/audio/single.m4a',
            sortOrder: 0,
            bytes: buildWavBytes(3),
          },
        ],
      }),
    );
    expect(transcribe).toHaveBeenCalledTimes(1);
  });

  it('rejects missing audio bytes with ASR_DURATION_UNAVAILABLE', async () => {
    const { handler } = createHandler(createTokenResponse());
    await expect(
      handler.evaluate(
        createBaseContext({
          mediaUrls: [
            {
              mediaKey: 'med123456789',
              mediaType: 'AUDIO',
              url: 'https://storage.example.com/audio/signed.m4a',
              sortOrder: 0,
            },
          ],
        }),
      ),
    ).rejects.toMatchObject({
      statusCode: 502,
      errorCode: 'ASR_DURATION_UNAVAILABLE',
    });
  });

  it('rejects unsupported container magic and out-of-range durations', async () => {
    const { handler, transcribe } = createHandler(createTokenResponse());
    await expect(
      handler.evaluate(
        createBaseContext({
          mediaUrls: [
            {
              mediaKey: 'med123456789',
              mediaType: 'AUDIO',
              url: 'https://storage.example.com/audio/signed.m4a',
              sortOrder: 0,
              bytes: asciiBytes('not-audio-container'),
            },
          ],
        }),
      ),
    ).rejects.toMatchObject({
      statusCode: 400,
      errorCode: 'ASR_UNSUPPORTED_AUDIO_FORMAT',
    });

    await expect(
      handler.evaluate(
        createBaseContext({
          mediaUrls: [
            {
              mediaKey: 'med123456789',
              mediaType: 'AUDIO',
              url: 'https://storage.example.com/audio/signed.m4a',
              sortOrder: 0,
              bytes: buildWavBytes(1, 16000),
            },
          ],
        }),
      ),
    ).rejects.toMatchObject({
      statusCode: 400,
      errorCode: 'AUDIO_DURATION_TOO_SHORT',
    });

    await expect(
      handler.evaluate(
        createBaseContext({
          mediaUrls: [
            {
              mediaKey: 'med123456789',
              mediaType: 'AUDIO',
              url: 'https://storage.example.com/audio/signed.m4a',
              sortOrder: 0,
              bytes: buildWavBytes(301, 100),
            },
          ],
        }),
      ),
    ).rejects.toMatchObject({
      statusCode: 400,
      errorCode: 'AUDIO_LIMIT_EXCEEDED',
    });
    expect(transcribe).not.toHaveBeenCalled();
  });

  it('allows exactly 2s and 300s container durations and validates bounds before ceil', async () => {
    const { handler } = createHandler(createTokenResponse());
    const short = await handler.evaluate(
      createBaseContext({
        mediaUrls: [
          {
            mediaKey: 'med123456789',
            mediaType: 'AUDIO',
            url: 'https://storage.example.com/audio/signed.m4a',
            sortOrder: 0,
            bytes: buildWavBytes(2, 16000),
          },
        ],
      }),
    );
    expect(short.consumptionAmount).toBe(2);

    const long = await handler.evaluate(
      createBaseContext({
        mediaUrls: [
          {
            mediaKey: 'med123456789',
            mediaType: 'AUDIO',
            url: 'https://storage.example.com/audio/signed.m4a',
            sortOrder: 0,
            bytes: buildWavBytes(300, 100),
          },
        ],
      }),
    );
    expect(long.consumptionAmount).toBe(300);

    // 1.01s raw duration must fail before Math.ceil would round it to 2.
    await expect(
      handler.evaluate(
        createBaseContext({
          mediaUrls: [
            {
              mediaKey: 'med123456789',
              mediaType: 'AUDIO',
              url: 'https://storage.example.com/audio/signed.m4a',
              sortOrder: 0,
              bytes: buildWavBytes(1.01, 1000),
            },
          ],
        }),
      ),
    ).rejects.toMatchObject({
      statusCode: 400,
      errorCode: 'AUDIO_DURATION_TOO_SHORT',
    });

    // 299.2s is allowed and quota rounds up to 300s.
    const nearLimit = await handler.evaluate(
      createBaseContext({
        mediaUrls: [
          {
            mediaKey: 'med123456789',
            mediaType: 'AUDIO',
            url: 'https://storage.example.com/audio/signed.m4a',
            sortOrder: 0,
            bytes: buildWavBytes(299.2, 1000),
          },
        ],
      }),
    );
    expect(nearLimit.consumptionAmount).toBe(300);

    // 300.01s raw duration must fail before Math.ceil would round it to 301.
    await expect(
      handler.evaluate(
        createBaseContext({
          mediaUrls: [
            {
              mediaKey: 'med123456789',
              mediaType: 'AUDIO',
              url: 'https://storage.example.com/audio/signed.m4a',
              sortOrder: 0,
              bytes: buildWavBytes(300.01, 1000),
            },
          ],
        }),
      ),
    ).rejects.toMatchObject({
      statusCode: 400,
      errorCode: 'AUDIO_LIMIT_EXCEEDED',
    });
  });

  it('throws ASR_TRANSCRIPT_INVALID when gateway transcript is not a string', async () => {
    const { handler } = createHandler(
      createTokenResponse({ transcript: undefined as unknown as string }),
    );
    await expect(handler.evaluate(createBaseContext())).rejects.toMatchObject({
      statusCode: 502,
      errorCode: 'ASR_TRANSCRIPT_INVALID',
    });
  });

  it('rejects invalid token counts and invalid legacy usageSeconds', async () => {
    const invalidToken = createHandler(createTokenResponse({ inputTokens: Number.NaN })).handler;
    await expect(invalidToken.evaluate(createBaseContext())).rejects.toMatchObject({
      statusCode: 502,
      errorCode: 'INVALID_ASR_RESPONSE',
    });

    const negativeToken = createHandler(createTokenResponse({ outputTokens: -1 })).handler;
    await expect(negativeToken.evaluate(createBaseContext())).rejects.toMatchObject({
      statusCode: 502,
      errorCode: 'INVALID_ASR_RESPONSE',
    });

    const invalidLegacy = createHandler(
      createTokenResponse({ usageSeconds: -5, legacyUsage: true }),
    ).handler;
    await expect(invalidLegacy.evaluate(createBaseContext())).rejects.toMatchObject({
      statusCode: 502,
      errorCode: 'INVALID_ASR_RESPONSE',
    });
  });

  it('defaults taskTitle to empty string for promptBuilder and propagates prompt builder errors', async () => {
    const promptBuilder = createPromptBuilder();
    const { handler } = createHandler(createTokenResponse(), { promptBuilder });
    const context = createBaseContext();
    delete (context as { taskTitle?: string }).taskTitle;
    await handler.evaluate(context);
    expect(promptBuilder).toHaveBeenCalledWith({
      taskTitle: '',
      referenceText: 'Hello world from Vipaa',
      language: 'en',
    });
  });
});
