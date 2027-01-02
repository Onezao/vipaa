/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

export const TTS_GENERATION_JOB_KEY = 'vipaa-tts-generation';
export const TTS_GENERATION_ROUTE_PATH = '/api/v1/internal/tasks/tts';

export interface TtsSynthesisInput {
  text: string;
  locale: string;
  voice?: string;
  model?: string;
}

export interface TtsSynthesisOutput {
  audioBuffer: Buffer;
  charCount: number;
  estimatedCostFen: number;
}

export interface TtsSynthesizer {
  synthesize(input: TtsSynthesisInput): Promise<TtsSynthesisOutput>;
}

export interface TtsJobPayload {
  jobId: string;
  assetId: string;
  contentHash: string;
  text: string;
  locale: string;
  voiceCode: string;
  providerVoice: string;
  providerModel: string;
}

export interface CompleteSharedTtsJobInput {
  jobId: string;
  assetId: string;
  audioKey: string;
  audioDurationMs: number | null;
  estimatedCostFen: number;
  ttsUsedCharsDelta: number;
}

export interface FailSharedTtsJobInput {
  jobId: string;
  assetId: string;
  errorCode: string;
}

export interface TtsGenerationHandlerDependencies {
  synthesizer: TtsSynthesizer;
  uploadObject(audioKey: string, audioBuffer: Buffer): Promise<void>;
  completeSharedTtsJob(input: CompleteSharedTtsJobInput): Promise<unknown>;
  failSharedTtsJob(input: FailSharedTtsJobInput): Promise<unknown>;
}

export type TtsGenerationResult =
  | { status: 'READY'; audioKey: string }
  | { status: 'FAILED'; errorCode: string };

export type TtsGenerationHandler = (
  job: TtsJobPayload,
) => Promise<TtsGenerationResult>;

function extractErrorCode(error: unknown): string {
  if (typeof error === 'object' && error !== null) {
    if (
      'errorCode' in error &&
      typeof error.errorCode === 'string' &&
      error.errorCode.trim().length > 0
    ) {
      return error.errorCode;
    }
    if (
      'code' in error &&
      typeof error.code === 'string' &&
      error.code.trim().length > 0
    ) {
      return error.code;
    }
  }
  return 'TTS_GENERATION_FAILED';
}

export function createTtsGenerationHandler(
  deps: TtsGenerationHandlerDependencies,
): TtsGenerationHandler {
  const {
    synthesizer,
    uploadObject,
    completeSharedTtsJob,
    failSharedTtsJob,
  } = deps;

  return async (job: TtsJobPayload): Promise<TtsGenerationResult> => {
    const audioKey = `tts/shared/${job.contentHash}.mp3`;

    try {
      const synthesisResult = await synthesizer.synthesize({
        text: job.text,
        locale: job.locale,
        voice: job.providerVoice,
        model: job.providerModel,
      });

      await uploadObject(audioKey, synthesisResult.audioBuffer);

      await completeSharedTtsJob({
        jobId: job.jobId,
        assetId: job.assetId,
        audioKey,
        audioDurationMs: null,
        estimatedCostFen: synthesisResult.estimatedCostFen,
        ttsUsedCharsDelta: synthesisResult.charCount,
      });

      return {
        status: 'READY',
        audioKey,
      };
    } catch (error: unknown) {
      const errorCode = extractErrorCode(error);
      await failSharedTtsJob({
        jobId: job.jobId,
        assetId: job.assetId,
        errorCode,
      });

      return {
        status: 'FAILED',
        errorCode,
      };
    }
  };
}
