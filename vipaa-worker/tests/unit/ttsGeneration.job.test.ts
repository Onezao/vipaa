/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import {
  createTtsGenerationHandler,
  type TtsJobPayload,
} from '../../src/jobs/ttsGeneration.job.js';

describe('ttsGeneration.job', () => {
  const sampleJob: TtsJobPayload = {
    jobId: 'job123456789',
    assetId: 'ast123456789',
    contentHash: 'abc123def456',
    text: 'Hello world',
    locale: 'en-US',
    voiceCode: 'EN_FEMALE_STANDARD',
    providerVoice: 'bella_v3.1',
    providerModel: 'qwen-audio-3.1-tts-flash',
  };
  const expectedAudioKey = 'tts/shared/abc123def456.mp3';

  it('uploads to shared path, passes voice/model overrides, and calls completeSharedTtsJob', async () => {
    const audioBuffer = Buffer.from('mp3-bytes');
    const synthesize = jest.fn(async () => ({
      audioBuffer,
      charCount: 11,
      estimatedCostFen: 2,
    }));
    const uploadObject = jest.fn(async () => undefined);
    const completeSharedTtsJob = jest.fn(async () => undefined);
    const failSharedTtsJob = jest.fn(async () => undefined);

    const handler = createTtsGenerationHandler({
      synthesizer: { synthesize },
      uploadObject,
      completeSharedTtsJob,
      failSharedTtsJob,
    });

    const result = await handler(sampleJob);

    expect(result).toEqual({
      status: 'READY',
      audioKey: expectedAudioKey,
    });
    expect(synthesize).toHaveBeenCalledWith({
      text: 'Hello world',
      locale: 'en-US',
      voice: 'bella_v3.1',
      model: 'qwen-audio-3.1-tts-flash',
    });
    expect(uploadObject).toHaveBeenCalledWith(expectedAudioKey, audioBuffer);
    expect(completeSharedTtsJob).toHaveBeenCalledWith({
      jobId: sampleJob.jobId,
      assetId: sampleJob.assetId,
      audioKey: expectedAudioKey,
      audioDurationMs: null,
      estimatedCostFen: 2,
      ttsUsedCharsDelta: 11,
    });
    expect(failSharedTtsJob).not.toHaveBeenCalled();
  });

  it('returns FAILED and calls failSharedTtsJob on synthesis error', async () => {
    const synthesisError = Object.assign(new Error('TTS timeout'), {
      code: 'TTS_TIMEOUT',
    });
    const synthesize = jest.fn(async () => {
      throw synthesisError;
    });
    const uploadObject = jest.fn(async () => undefined);
    const completeSharedTtsJob = jest.fn(async () => undefined);
    const failSharedTtsJob = jest.fn(async () => undefined);

    const handler = createTtsGenerationHandler({
      synthesizer: { synthesize },
      uploadObject,
      completeSharedTtsJob,
      failSharedTtsJob,
    });

    const result = await handler(sampleJob);

    expect(result).toEqual({
      status: 'FAILED',
      errorCode: 'TTS_TIMEOUT',
    });
    expect(uploadObject).not.toHaveBeenCalled();
    expect(completeSharedTtsJob).not.toHaveBeenCalled();
    expect(failSharedTtsJob).toHaveBeenCalledWith({
      jobId: sampleJob.jobId,
      assetId: sampleJob.assetId,
      errorCode: 'TTS_TIMEOUT',
    });
  });

  it('returns FAILED and preserves ApiError.errorCode before code', async () => {
    const apiError = Object.assign(new Error('Provider error'), {
      errorCode: 'TTS_PROVIDER_ERROR',
      code: 'IGNORED_CODE',
    });
    const failSharedTtsJob = jest.fn(async () => undefined);
    const handler = createTtsGenerationHandler({
      synthesizer: {
        synthesize: jest.fn(async () => {
          throw apiError;
        }),
      },
      uploadObject: jest.fn(async () => undefined),
      completeSharedTtsJob: jest.fn(async () => undefined),
      failSharedTtsJob,
    });

    const result = await handler(sampleJob);

    expect(result).toEqual({
      status: 'FAILED',
      errorCode: 'TTS_PROVIDER_ERROR',
    });
    expect(failSharedTtsJob).toHaveBeenCalledWith({
      jobId: sampleJob.jobId,
      assetId: sampleJob.assetId,
      errorCode: 'TTS_PROVIDER_ERROR',
    });
  });

  it('returns FAILED and calls failSharedTtsJob on upload error after synthesis', async () => {
    const synthesize = jest.fn(async () => ({
      audioBuffer: Buffer.from('mp3-bytes'),
      charCount: 11,
      estimatedCostFen: 2,
    }));
    const uploadObject = jest.fn(async () => {
      throw new Error('Object storage unavailable');
    });
    const completeSharedTtsJob = jest.fn(async () => undefined);
    const failSharedTtsJob = jest.fn(async () => undefined);

    const handler = createTtsGenerationHandler({
      synthesizer: { synthesize },
      uploadObject,
      completeSharedTtsJob,
      failSharedTtsJob,
    });

    const result = await handler(sampleJob);

    expect(result).toEqual({
      status: 'FAILED',
      errorCode: 'TTS_GENERATION_FAILED',
    });
    expect(completeSharedTtsJob).not.toHaveBeenCalled();
    expect(failSharedTtsJob).toHaveBeenCalledWith({
      jobId: sampleJob.jobId,
      assetId: sampleJob.assetId,
      errorCode: 'TTS_GENERATION_FAILED',
    });
  });
});
