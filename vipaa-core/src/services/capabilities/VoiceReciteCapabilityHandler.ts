/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError } from '@topeetop/shared-core';
import { z } from 'zod';
import type {
  CapabilityEvaluationContext,
  CapabilityHandler,
  StandardGradedResult,
} from '../CapabilityRegistry.js';
import {
  evaluateRecitation,
  normalizeReciteText,
  type ReciteLanguage,
} from './reciteDiffEngine.js';

export interface AsrTranscriptionRequest {
  audioUrl: string;
  language: ReciteLanguage;
}

export interface AsrTranscriptionResponse {
  transcript: string;
  usageSeconds: number;
  rawModelResponse?: Record<string, unknown>;
}

export interface AsrGateway {
  transcribe(request: AsrTranscriptionRequest): Promise<AsrTranscriptionResponse>;
}

export interface VoiceReciteCapabilityHandlerOptions {
  asrGateway: AsrGateway;
  costPerMinuteFen?: number;
  passThreshold?: number;
  tokenNormalizer?: (token: string) => string;
}

const DEFAULT_COST_PER_MINUTE_FEN = 1;

const voiceReciteStepPayloadSchema = z.object({
  reference_text: z.string().trim().min(1).max(2000),
  language: z.enum(['zh', 'en']).optional().default('zh'),
});

export class VoiceReciteCapabilityHandler implements CapabilityHandler {
  readonly key = 'voice_recite' as const;
  readonly quotaResource = 'VOICE_SECONDS' as const;

  private readonly asrGateway: AsrGateway;
  private readonly costPerMinuteFen: number;
  private readonly passThreshold?: number;
  private readonly tokenNormalizer?: (token: string) => string;

  constructor(options: VoiceReciteCapabilityHandlerOptions) {
    this.asrGateway = options.asrGateway;
    this.costPerMinuteFen = options.costPerMinuteFen ?? DEFAULT_COST_PER_MINUTE_FEN;
    this.passThreshold = options.passThreshold;
    this.tokenNormalizer = options.tokenNormalizer;
  }

  validateStepPayload(payload: Record<string, unknown>): Record<string, unknown> {
    const parsed = voiceReciteStepPayloadSchema.safeParse(payload);
    if (!parsed.success) {
      const detail = parsed.error.issues
        .map((issue) => `${issue.path.join('.') || 'payload'}: ${issue.message}`)
        .join('; ');
      throw new ApiError(
        `Invalid voice_recite step payload: ${detail}`,
        400,
        'INVALID_STEP_PAYLOAD',
      );
    }

    return {
      ...payload,
      reference_text: parsed.data.reference_text,
      language: parsed.data.language,
    };
  }

  async evaluate(context: CapabilityEvaluationContext): Promise<StandardGradedResult> {
    const validatedPayload = this.validateStepPayload(context.stepPayload);
    const referenceText = validatedPayload.reference_text as string;
    const language = validatedPayload.language as ReciteLanguage;

    const audioMedia = [...context.mediaUrls]
      .filter((item) => item.mediaType === 'AUDIO')
      .sort((a, b) => a.sortOrder - b.sortOrder)[0];

    if (!audioMedia) {
      throw new ApiError(
        'Missing audio media item for voice_recite evaluation',
        400,
        'MISSING_AUDIO_MEDIA',
      );
    }

    // Anti-hallucination red line: ONLY pass audioUrl and language; never pass reference_text.
    const asrRequest: AsrTranscriptionRequest = {
      audioUrl: audioMedia.url,
      language,
    };
    const asrResponse = await this.asrGateway.transcribe(asrRequest);

    if (
      typeof asrResponse.usageSeconds !== 'number' ||
      !Number.isFinite(asrResponse.usageSeconds) ||
      asrResponse.usageSeconds < 0
    ) {
      throw new ApiError(
        'ASR gateway returned invalid usageSeconds',
        502,
        'INVALID_ASR_RESPONSE',
      );
    }

    const audioDurationSec = Math.ceil(asrResponse.usageSeconds);
    const estimatedCostFen = Math.max(
      1,
      Math.ceil((asrResponse.usageSeconds / 60) * this.costPerMinuteFen),
    );

    const normalizedTranscript = normalizeReciteText(asrResponse.transcript, language);
    const noSpeechDetected = normalizedTranscript.length === 0;

    const evaluation = evaluateRecitation({
      referenceText,
      recognizedText: asrResponse.transcript,
      language,
      passThreshold: this.passThreshold,
      tokenNormalizer: this.tokenNormalizer,
    });

    return {
      outcome: 'GRADED',
      score: evaluation.score,
      passed: evaluation.passed,
      hasMistakes: evaluation.hasMistakes,
      rawResult: {
        transcript: asrResponse.transcript,
        usageSeconds: asrResponse.usageSeconds,
        language,
        noSpeechDetected,
        totalTokens: evaluation.totalTokens,
        replaceCount: evaluation.replaceCount,
        deleteCount: evaluation.deleteCount,
        insertCount: evaluation.insertCount,
        ops: evaluation.ops,
        ...(asrResponse.rawModelResponse ? { rawModelResponse: asrResponse.rawModelResponse } : {}),
      },
      consumptionAmount: audioDurationSec,
      audioDurationSec,
      estimatedCostFen,
      wrongItems: evaluation.wrongItems,
    };
  }
}
