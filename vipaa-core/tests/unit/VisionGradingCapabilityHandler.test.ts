/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError } from '@topeetop/shared-core';
import type { CapabilityEvaluationContext } from '../../src/modules/grading/CapabilityRegistry.js';
import {
  ANTI_PROMPT_INJECTION_SYSTEM_PROMPT,
  VisionBlanksCapabilityHandler,
  VisionDictationCapabilityHandler,
  recomputeVisionScore,
  type VisionModelGateway,
  type VisionModelRequest,
  type VisionModelResponse,
} from '../../src/modules/grading/VisionGradingCapabilityHandler.js';

function createContext(
  overrides: Partial<CapabilityEvaluationContext> = {},
): CapabilityEvaluationContext {
  return {
    accountId: 'acc_00000001',
    taskId: 'tsk_00000001',
    stepId: 'stp_00000001',
    capabilityKey: 'vision_dictation',
    stepPayload: { reference_text: 'apple banana cherry' },
    mediaUrls: [
      {
        mediaKey: 'med_00000001',
        mediaType: 'IMAGE',
        url: 'https://storage.example.com/photo-1.jpg',
        sortOrder: 0,
      },
    ],
    practiceMode: 'PLANNED',
    locale: 'zh-CN',
    ...overrides,
  };
}

function createGateway(
  response: VisionModelResponse,
): { gateway: VisionModelGateway; gradeMock: jest.Mock<Promise<VisionModelResponse>, [VisionModelRequest]> } {
  const gradeMock = jest.fn<Promise<VisionModelResponse>, [VisionModelRequest]>(
    async () => response,
  );
  return {
    gateway: { grade: gradeMock },
    gradeMock,
  };
}

describe('VisionGradingCapabilityHandler', () => {
  describe('recomputeVisionScore', () => {
    it('returns 0 and failed for empty items', () => {
      expect(recomputeVisionScore([])).toEqual({
        score: 0,
        passed: false,
        hasMistakes: false,
        correctCount: 0,
        totalCount: 0,
      });
    });

    it('computes rounded percentage, hasMistakes, and passed threshold at 85', () => {
      const items = [
        ...Array.from({ length: 6 }, (_, i) => ({
          index: i + 1,
          expected: 'a',
          recognized: 'a',
          isCorrect: true,
        })),
        { index: 7, expected: 'b', recognized: 'c', isCorrect: false },
      ];
      // 6 / 7 = 85.71% -> 86
      expect(recomputeVisionScore(items)).toEqual({
        score: 86,
        passed: true,
        hasMistakes: true,
        correctCount: 6,
        totalCount: 7,
      });

      const failedItems = [
        ...Array.from({ length: 5 }, (_, i) => ({
          index: i + 1,
          expected: 'a',
          recognized: 'a',
          isCorrect: true,
        })),
        { index: 6, expected: 'b', recognized: 'c', isCorrect: false },
      ];
      // 5 / 6 = 83.33% -> 83
      expect(recomputeVisionScore(failedItems)).toEqual({
        score: 83,
        passed: false,
        hasMistakes: true,
        correctCount: 5,
        totalCount: 6,
      });
    });
  });

  describe('anti-prompt-injection and gateway invocation', () => {
    it('passes ANTI_PROMPT_INJECTION_SYSTEM_PROMPT to the gateway for dictation and blanks', async () => {
      const { gateway, gradeMock } = createGateway({
        readable: true,
        items: [{ index: 1, expected: 'hello', recognized: 'hello', isCorrect: true }],
      });

      const dictationHandler = new VisionDictationCapabilityHandler({ gateway, costPerImageFen: 3 });
      expect(dictationHandler.key).toBe('vision_dictation');
      expect(dictationHandler.quotaResource).toBe('PHOTO_COUNT');

      await dictationHandler.evaluate(
        createContext({
          capabilityKey: 'vision_dictation',
          stepPayload: { reference_text: 'hello', language: 'en' },
          locale: 'en-US',
        }),
      );

      expect(gradeMock).toHaveBeenCalledWith({
        mode: 'DICTATION',
        systemPrompt: ANTI_PROMPT_INJECTION_SYSTEM_PROMPT,
        imageUrls: ['https://storage.example.com/photo-1.jpg'],
        locale: 'en-US',
        referencePayload: { reference_text: 'hello', language: 'en' },
      });

      expect(ANTI_PROMPT_INJECTION_SYSTEM_PROMPT.toLowerCase()).toContain('ignore');
      expect(ANTI_PROMPT_INJECTION_SYSTEM_PROMPT.toLowerCase()).toContain('untrusted data');

      const blanksHandler = new VisionBlanksCapabilityHandler({ gateway, costPerImageFen: 3 });
      expect(blanksHandler.key).toBe('vision_blanks');
      expect(blanksHandler.quotaResource).toBe('PHOTO_COUNT');

      await blanksHandler.evaluate(
        createContext({
          capabilityKey: 'vision_blanks',
          stepPayload: { blanks: [{ index: 1, expected_answers: ['hello'] }] },
          locale: 'zh-CN',
        }),
      );

      expect(gradeMock).toHaveBeenLastCalledWith({
        mode: 'BLANKS',
        systemPrompt: ANTI_PROMPT_INJECTION_SYSTEM_PROMPT,
        imageUrls: ['https://storage.example.com/photo-1.jpg'],
        locale: 'zh-CN',
        referencePayload: { blanks: [{ index: 1, expected_answers: ['hello'] }] },
      });
    });
  });

  describe('deterministic score recomputation overrides VLM hallucinations', () => {
    it('overrides hallucinated passed=true on dictation when recomputed score < 85', async () => {
      const { gateway } = createGateway({
        readable: true,
        items: [
          { index: 1, expected: 'word1', recognized: 'word1', isCorrect: true },
          { index: 2, expected: 'word2', recognized: 'wrong2', isCorrect: false, note: 'TYPO' },
        ],
        comment: 'Good effort',
        rawModelResponse: { score: 100, passed: true },
      });

      const handler = new VisionDictationCapabilityHandler({ gateway, costPerImageFen: 2 });
      const result = await handler.evaluate(createContext());

      expect(result.outcome).toBe('GRADED');
      if (result.outcome !== 'GRADED') throw new Error('expected GRADED');
      expect(result.score).toBe(50);
      expect(result.passed).toBe(false);
      expect(result.hasMistakes).toBe(true);
      expect(result.wrongItems).toEqual([
        { index: 2, expected: 'word2', recognized: 'wrong2', note: 'TYPO' },
      ]);
      expect(result.rawResult.comment).toBe('Good effort');
      expect(result.rawResult.score).toBe(50);
      expect(result.rawResult.passed).toBe(false);
    });

    it('overrides hallucinated passed=false on blanks when recomputed score >= 85', async () => {
      const { gateway } = createGateway({
        readable: true,
        items: [
          { index: 1, expected: 'a', recognized: 'a', isCorrect: true },
          { index: 2, expected: 'b', recognized: 'b', isCorrect: true },
          { index: 3, expected: 'c', recognized: 'c', isCorrect: true },
          { index: 4, expected: 'd', recognized: 'd', isCorrect: true },
          { index: 5, expected: 'e', recognized: 'e', isCorrect: true },
          { index: 6, expected: 'f', recognized: 'f', isCorrect: true },
          { index: 7, expected: 'g', recognized: 'g', isCorrect: true },
        ],
        rawModelResponse: { score: 20, passed: false },
      });

      const handler = new VisionBlanksCapabilityHandler({ gateway, costPerImageFen: 2 });
      const result = await handler.evaluate(
        createContext({
          capabilityKey: 'vision_blanks',
          stepPayload: { blanks: [{ index: 1, expected_answers: ['a'] }] },
        }),
      );

      expect(result.outcome).toBe('GRADED');
      if (result.outcome !== 'GRADED') throw new Error('expected GRADED');
      expect(result.score).toBe(100);
      expect(result.passed).toBe(true);
      expect(result.hasMistakes).toBe(false);
      expect(result.wrongItems).toEqual([]);
    });
  });

  describe('handwriting assessment non-blocking rule', () => {
    it('does NOT block passed=true when handwriting.overallGrade is D and score >= 85', async () => {
      const { gateway } = createGateway({
        readable: true,
        items: [{ index: 1, expected: 'sun', recognized: 'sun', isCorrect: true }],
        handwriting: {
          clarity: 40,
          neatness: 35,
          alignment: 45,
          overallGrade: 'D',
        },
        comment: 'Please write more neatly next time.',
      });

      const handler = new VisionDictationCapabilityHandler({ gateway, costPerImageFen: 2 });
      const result = await handler.evaluate(createContext());

      expect(result.outcome).toBe('GRADED');
      if (result.outcome !== 'GRADED') throw new Error('expected GRADED');
      expect(result.score).toBe(100);
      expect(result.passed).toBe(true);
      expect(result.rawResult.handwriting).toEqual({
        clarity: 40,
        neatness: 35,
        alignment: 45,
        overallGrade: 'D',
      });
    });
  });

  describe('blurry guard', () => {
    it('returns UNREADABLE_BLURRY with 1-based unreadableIndices and blurryCount', async () => {
      const { gateway } = createGateway({
        readable: false,
        unreadableIndices: [3, 1],
        items: [],
      });

      const handler = new VisionDictationCapabilityHandler({ gateway, costPerImageFen: 4 });
      const result = await handler.evaluate(
        createContext({
          mediaUrls: [
            { mediaKey: 'm1', mediaType: 'IMAGE', url: 'https://s/1.jpg', sortOrder: 0 },
            { mediaKey: 'm2', mediaType: 'IMAGE', url: 'https://s/2.jpg', sortOrder: 1 },
            { mediaKey: 'm3', mediaType: 'IMAGE', url: 'https://s/3.jpg', sortOrder: 2 },
          ],
        }),
      );

      expect(result).toEqual({
        outcome: 'UNREADABLE_BLURRY',
        unreadableIndices: [1, 3],
        blurryCount: 2,
        estimatedCostFen: 12,
        message: 'IMAGE_UNREADABLE_BLURRY',
      });
    });
  });

  describe('photo count validation and linear cost scaling', () => {
    it('throws 400 INVALID_PHOTO_COUNT for 0 or 4 images', async () => {
      const { gateway, gradeMock } = createGateway({ readable: true, items: [] });
      const handler = new VisionDictationCapabilityHandler({ gateway, costPerImageFen: 2 });

      await expect(
        handler.evaluate(createContext({ mediaUrls: [] })),
      ).rejects.toMatchObject({
        statusCode: 400,
        errorCode: 'INVALID_PHOTO_COUNT',
      });

      await expect(
        handler.evaluate(
          createContext({
            mediaUrls: [
              { mediaKey: 'm1', mediaType: 'IMAGE', url: 'https://s/1.jpg', sortOrder: 0 },
              { mediaKey: 'm2', mediaType: 'IMAGE', url: 'https://s/2.jpg', sortOrder: 1 },
              { mediaKey: 'm3', mediaType: 'IMAGE', url: 'https://s/3.jpg', sortOrder: 2 },
              { mediaKey: 'm4', mediaType: 'IMAGE', url: 'https://s/4.jpg', sortOrder: 3 },
            ],
          }),
        ),
      ).rejects.toBeInstanceOf(ApiError);

      await expect(
        handler.evaluate(
          createContext({
            mediaUrls: [
              { mediaKey: 'm1', mediaType: 'IMAGE', url: 'https://s/1.jpg', sortOrder: 0 },
              { mediaKey: 'm2', mediaType: 'IMAGE', url: 'https://s/2.jpg', sortOrder: 1 },
              { mediaKey: 'm3', mediaType: 'IMAGE', url: 'https://s/3.jpg', sortOrder: 2 },
              { mediaKey: 'm4', mediaType: 'IMAGE', url: 'https://s/4.jpg', sortOrder: 3 },
            ],
          }),
        ),
      ).rejects.toMatchObject({
        statusCode: 400,
        errorCode: 'INVALID_PHOTO_COUNT',
      });

      expect(gradeMock).not.toHaveBeenCalled();
    });

    it('scales estimatedCostFen and photoCount linearly with imageUrls.length', async () => {
      const { gateway } = createGateway({
        readable: true,
        items: [{ index: 1, expected: 'a', recognized: 'a', isCorrect: true }],
      });

      const handler = new VisionBlanksCapabilityHandler({ gateway, costPerImageFen: 5 });
      const result = await handler.evaluate(
        createContext({
          capabilityKey: 'vision_blanks',
          stepPayload: { blanks: [{ index: 1, expected_answers: ['a'] }] },
          mediaUrls: [
            { mediaKey: 'm1', mediaType: 'IMAGE', url: 'https://s/1.jpg', sortOrder: 2 },
            { mediaKey: 'm2', mediaType: 'IMAGE', url: 'https://s/2.jpg', sortOrder: 0 },
            { mediaKey: 'm3', mediaType: 'IMAGE', url: 'https://s/3.jpg', sortOrder: 1 },
          ],
        }),
      );

      expect(result.outcome).toBe('GRADED');
      if (result.outcome !== 'GRADED') throw new Error('expected GRADED');
      expect(result.photoCount).toBe(3);
      expect(result.consumptionAmount).toBe(3);
      expect(result.estimatedCostFen).toBe(15);
    });
  });

  describe('step payload validation', () => {
    it('throws 400 INVALID_STEP_PAYLOAD when required payload fields are missing', () => {
      const { gateway } = createGateway({ readable: true, items: [] });
      const dictationHandler = new VisionDictationCapabilityHandler({ gateway });
      const blanksHandler = new VisionBlanksCapabilityHandler({ gateway });

      expect(() => dictationHandler.validateStepPayload({ reference_text: '   ' })).toThrow(
        expect.objectContaining({ statusCode: 400, errorCode: 'INVALID_STEP_PAYLOAD' }),
      );
      expect(() => blanksHandler.validateStepPayload({ blanks: [] })).toThrow(
        expect.objectContaining({ statusCode: 400, errorCode: 'INVALID_STEP_PAYLOAD' }),
      );
    });
  });
});
