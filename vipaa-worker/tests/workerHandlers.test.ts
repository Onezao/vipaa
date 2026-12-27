/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { createMediaCleanupHandler } from '../src/handlers/mediaCleanupHandler.js';
import { createAccountDeletionCompensationHandler } from '../src/handlers/accountDeletionCompensationHandler.js';
import {
  createTtsGenerationHandler,
  type TtsJobPayload,
} from '../src/handlers/ttsGenerationHandler.js';

describe('vipaa-worker handlers', () => {
  describe('mediaCleanupHandler', () => {
    it('invokes both cleanupExpiredMedia and idempotencyCleanup', async () => {
      const mediaResult = { scanned: 10, deleted: 8 };
      const cleanupExpiredMedia = jest.fn(async () => mediaResult);
      const idempotencyCleanup = jest.fn(async () => 4);

      const handler = createMediaCleanupHandler({
        mediaService: { cleanupExpiredMedia },
        idempotencyCleanup,
      });

      const result = await handler(25);

      expect(cleanupExpiredMedia).toHaveBeenCalledWith(25);
      expect(idempotencyCleanup).toHaveBeenCalledWith(25);
      expect(result).toEqual({
        media: mediaResult,
        idempotencyCleaned: 4,
      });
    });

    it('uses default limit 100 and defaults idempotencyCleaned to 0 when omitted', async () => {
      const mediaResult = { scanned: 0, deleted: 0 };
      const cleanupExpiredMedia = jest.fn(async () => mediaResult);

      const handler = createMediaCleanupHandler({
        mediaService: { cleanupExpiredMedia },
      });

      const result = await handler();

      expect(cleanupExpiredMedia).toHaveBeenCalledWith(100);
      expect(result).toEqual({
        media: mediaResult,
        idempotencyCleaned: 0,
      });
    });
  });

  describe('accountDeletionCompensationHandler', () => {
    it('forwards limit and returns compensation result', async () => {
      const expected = { processed: 3, failed: 0 };
      const compensatePendingDeletions = jest.fn(async () => expected);

      const handler = createAccountDeletionCompensationHandler({
        accountLifecycleService: { compensatePendingDeletions },
      });

      const result = await handler(20);

      expect(compensatePendingDeletions).toHaveBeenCalledWith(20);
      expect(result).toEqual(expected);
    });

    it('uses default limit 50', async () => {
      const expected = { processed: 0, failed: 0 };
      const compensatePendingDeletions = jest.fn(async () => expected);

      const handler = createAccountDeletionCompensationHandler({
        accountLifecycleService: { compensatePendingDeletions },
      });

      const result = await handler();

      expect(compensatePendingDeletions).toHaveBeenCalledWith(50);
      expect(result).toEqual(expected);
    });
  });

  describe('ttsGenerationHandler', () => {
    const sampleJob: TtsJobPayload = {
      taskGroupId: 'grp123456789',
      taskId: 'tsk123456789',
      stepId: 'stp123456789',
      ttsTextHash: 'abc123def456',
      text: 'Hello world',
      voiceLocale: 'en-US',
    };
    const expectedAudioKey =
      'tts/grp123456789/tsk123456789/stp123456789_abc123def456.mp3';

    it('returns READY and records global cost on happy path', async () => {
      const audioBuffer = Buffer.from('mp3-bytes');
      const synthesize = jest.fn(async () => ({
        audioBuffer,
        charCount: 11,
        estimatedCostFen: 2,
      }));
      const uploadObject = jest.fn(async () => undefined);
      const deleteObject = jest.fn(async () => undefined);
      const completeIfHashMatches = jest.fn(async () => true);
      const markFailed = jest.fn(async () => undefined);
      const recordGlobalCost = jest.fn(async () => undefined);

      const handler = createTtsGenerationHandler({
        synthesizer: { synthesize },
        uploadObject,
        deleteObject,
        completeIfHashMatches,
        markFailed,
        recordGlobalCost,
      });

      const result = await handler(sampleJob);

      expect(result).toEqual({
        status: 'READY',
        audioKey: expectedAudioKey,
      });
      expect(synthesize).toHaveBeenCalledWith({
        text: 'Hello world',
        locale: 'en-US',
      });
      expect(uploadObject).toHaveBeenCalledWith(expectedAudioKey, audioBuffer);
      expect(completeIfHashMatches).toHaveBeenCalledWith({
        stepId: sampleJob.stepId,
        ttsTextHash: sampleJob.ttsTextHash,
        audioKey: expectedAudioKey,
      });
      expect(deleteObject).not.toHaveBeenCalled();
      expect(markFailed).not.toHaveBeenCalled();
      expect(recordGlobalCost).toHaveBeenCalledWith({
        ttsUsedCharsDelta: 11,
        estimatedCostFenDelta: 2,
      });
    });

    it('returns STALE_DISCARDED, deletes orphan object, and still records cost when CAS fails', async () => {
      const audioBuffer = Buffer.from('stale-mp3-bytes');
      const synthesize = jest.fn(async () => ({
        audioBuffer,
        charCount: 11,
        estimatedCostFen: 3,
      }));
      const uploadObject = jest.fn(async () => undefined);
      const deleteObject = jest.fn(async () => undefined);
      const completeIfHashMatches = jest.fn(async () => false);
      const markFailed = jest.fn(async () => undefined);
      const recordGlobalCost = jest.fn(async () => undefined);

      const handler = createTtsGenerationHandler({
        synthesizer: { synthesize },
        uploadObject,
        deleteObject,
        completeIfHashMatches,
        markFailed,
        recordGlobalCost,
      });

      const result = await handler(sampleJob);

      expect(result).toEqual({
        status: 'STALE_DISCARDED',
        audioKey: expectedAudioKey,
      });
      expect(deleteObject).toHaveBeenCalledWith(expectedAudioKey);
      expect(markFailed).not.toHaveBeenCalled();
      expect(recordGlobalCost).toHaveBeenCalledWith({
        ttsUsedCharsDelta: 11,
        estimatedCostFenDelta: 3,
      });
    });

    it('returns FAILED and calls markFailed without recording cost on synthesis error', async () => {
      const synthesisError = Object.assign(new Error('TTS timeout'), {
        code: 'TTS_TIMEOUT',
      });
      const synthesize = jest.fn(async () => {
        throw synthesisError;
      });
      const uploadObject = jest.fn(async () => undefined);
      const deleteObject = jest.fn(async () => undefined);
      const completeIfHashMatches = jest.fn(async () => true);
      const markFailed = jest.fn(async () => undefined);
      const recordGlobalCost = jest.fn(async () => undefined);

      const handler = createTtsGenerationHandler({
        synthesizer: { synthesize },
        uploadObject,
        deleteObject,
        completeIfHashMatches,
        markFailed,
        recordGlobalCost,
      });

      const result = await handler(sampleJob);

      expect(result).toEqual({
        status: 'FAILED',
        errorCode: 'TTS_TIMEOUT',
      });
      expect(uploadObject).not.toHaveBeenCalled();
      expect(completeIfHashMatches).not.toHaveBeenCalled();
      expect(markFailed).toHaveBeenCalledWith({
        stepId: sampleJob.stepId,
        ttsTextHash: sampleJob.ttsTextHash,
      });
      expect(recordGlobalCost).not.toHaveBeenCalled();
    });

    it('returns FAILED, calls markFailed, and records cost on upload error after synthesis', async () => {
      const synthesize = jest.fn(async () => ({
        audioBuffer: Buffer.from('mp3-bytes'),
        charCount: 11,
        estimatedCostFen: 2,
      }));
      const uploadObject = jest.fn(async () => {
        throw new Error('Object storage unavailable');
      });
      const deleteObject = jest.fn(async () => undefined);
      const completeIfHashMatches = jest.fn(async () => true);
      const markFailed = jest.fn(async () => undefined);
      const recordGlobalCost = jest.fn(async () => undefined);

      const handler = createTtsGenerationHandler({
        synthesizer: { synthesize },
        uploadObject,
        deleteObject,
        completeIfHashMatches,
        markFailed,
        recordGlobalCost,
      });

      const result = await handler(sampleJob);

      expect(result).toEqual({
        status: 'FAILED',
        errorCode: 'TTS_GENERATION_FAILED',
      });
      expect(completeIfHashMatches).not.toHaveBeenCalled();
      expect(markFailed).toHaveBeenCalledWith({
        stepId: sampleJob.stepId,
        ttsTextHash: sampleJob.ttsTextHash,
      });
      expect(recordGlobalCost).toHaveBeenCalledWith({
        ttsUsedCharsDelta: 11,
        estimatedCostFenDelta: 2,
      });
    });
  });
});
