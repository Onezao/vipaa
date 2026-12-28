/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

export const TTS_GENERATION_JOB_KEY = 'vipaa-tts-generation';
export const TTS_GENERATION_ROUTE_PATH = '/api/v1/internal/tasks/tts';

export interface TtsSynthesisInput {
  text: string;
  locale: string;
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
  taskGroupId: string;
  taskId: string;
  stepId: string;
  ttsTextHash: string;
  text: string;
  voiceLocale: string;
}

export interface CompleteTtsIfHashMatchesInput {
  stepId: string;
  ttsTextHash: string;
  audioKey: string;
}

export interface MarkTtsFailedInput {
  stepId: string;
  ttsTextHash: string;
}

export interface RecordGlobalTtsCostInput {
  ttsUsedCharsDelta: number;
  estimatedCostFenDelta: number;
}

export interface TtsGenerationHandlerDependencies {
  synthesizer: TtsSynthesizer;
  uploadObject(audioKey: string, audioBuffer: Buffer): Promise<void>;
  deleteObject(audioKey: string): Promise<void>;
  completeIfHashMatches(input: CompleteTtsIfHashMatchesInput): Promise<boolean>;
  markFailed(input: MarkTtsFailedInput): Promise<void>;
  recordGlobalCost(input: RecordGlobalTtsCostInput): Promise<void>;
}

export type TtsGenerationResult =
  | { status: 'READY'; audioKey: string }
  | { status: 'STALE_DISCARDED'; audioKey: string }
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
    deleteObject,
    completeIfHashMatches,
    markFailed,
    recordGlobalCost,
  } = deps;

  return async (job: TtsJobPayload): Promise<TtsGenerationResult> => {
    const audioKey = `tts/${job.taskGroupId}/${job.taskId}/${job.stepId}_${job.ttsTextHash}.mp3`;
    let synthesisResult: TtsSynthesisOutput | undefined;

    try {
      synthesisResult = await synthesizer.synthesize({
        text: job.text,
        locale: job.voiceLocale,
      });

      await uploadObject(audioKey, synthesisResult.audioBuffer);

      const applied = await completeIfHashMatches({
        stepId: job.stepId,
        ttsTextHash: job.ttsTextHash,
        audioKey,
      });

      if (!applied) {
        await deleteObject(audioKey);
        return {
          status: 'STALE_DISCARDED',
          audioKey,
        };
      }

      return {
        status: 'READY',
        audioKey,
      };
    } catch (error: unknown) {
      await markFailed({
        stepId: job.stepId,
        ttsTextHash: job.ttsTextHash,
      });

      return {
        status: 'FAILED',
        errorCode: extractErrorCode(error),
      };
    } finally {
      if (synthesisResult) {
        await recordGlobalCost({
          ttsUsedCharsDelta: synthesisResult.charCount,
          estimatedCostFenDelta: synthesisResult.estimatedCostFen,
        });
      }
    }
  };
}
