/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError } from '@topeetop/shared-core';
import { z } from 'zod';
import type {
  CapabilityEvaluationContext,
  CapabilityHandler,
  StandardGradedResult,
} from './CapabilityRegistry.js';
import {
  inspectAudioContainer,
  type AudioContainerFormat,
} from './audioContainer.utils.js';
import { createPinyinTokenNormalizer } from './pinyinNormalizer.utils.js';
import {
  evaluateRecitation,
  normalizeReciteText,
  type ReciteLanguage,
} from './reciteDiff.utils.js';

export type { ReciteLanguage };

// Legacy plain-ASR contract kept for DashScopeAsrGateway (PLAIN_ASR fallback).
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

export interface VoiceTranscriptionRequest {
  audioUrl: string;
  format: AudioContainerFormat;
  prompt: string;
  language: ReciteLanguage;
}

export interface VoiceTranscriptionResponse {
  transcript: string;
  rawModelText: string;
  inputTokens: number;
  outputTokens: number;
  inputAudioTokens?: number;
  rawModelResponse?: Record<string, unknown>;
  model?: string;
  usageSeconds?: number;
  legacyUsage?: boolean;
}

export interface VoiceTranscriptionGateway {
  transcribe(request: VoiceTranscriptionRequest): Promise<VoiceTranscriptionResponse>;
}

export interface VoiceRecitePromptInput {
  taskTitle: string;
  referenceText: string;
  language: ReciteLanguage;
}

export interface VoiceRecitePrompt {
  text: string;
  version: string;
}

export type VoiceRecitePromptBuilder = (input: VoiceRecitePromptInput) => VoiceRecitePrompt;

export interface VoiceReciteCapabilityHandlerOptions {
  transcriptionGateway: VoiceTranscriptionGateway;
  promptBuilder: VoiceRecitePromptBuilder;
  passThreshold?: number;
  inputPricePerMillionTokensFen?: number;
  outputPricePerMillionTokensFen?: number;
  costPerMinuteFen?: number;
  tokenNormalizer?: (token: string) => string;
  fuzzyTokenNormalizer?: (token: string) => string;
}

const DEFAULT_COST_PER_MINUTE_FEN = 1;
const DEFAULT_INPUT_PRICE_PER_MILLION_TOKENS_FEN = 0;
const DEFAULT_OUTPUT_PRICE_PER_MILLION_TOKENS_FEN = 0;
const MAX_REFERENCE_TEXT_LENGTH = 2000;
const MIN_AUDIO_DURATION_SEC = 2;
const MAX_AUDIO_DURATION_SEC = 300;

const voiceReciteStepPayloadSchema = z.object({
  reference_text: z.string().trim().min(1).max(MAX_REFERENCE_TEXT_LENGTH),
  language: z.enum(['zh', 'en']).optional().default('zh'),
});

function isValidTokenCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function sanitizeNonNegativePrice(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : fallback;
}

export class VoiceReciteCapabilityHandler implements CapabilityHandler {
  readonly key = 'voice_recite' as const;
  readonly quotaResource = 'VOICE_SECONDS' as const;

  private readonly transcriptionGateway: VoiceTranscriptionGateway;
  private readonly promptBuilder: VoiceRecitePromptBuilder;
  private readonly passThreshold?: number;
  private readonly inputPricePerMillionTokensFen: number;
  private readonly outputPricePerMillionTokensFen: number;
  private readonly costPerMinuteFen: number;
  private readonly tokenNormalizer: (token: string) => string;
  private readonly fuzzyTokenNormalizer: (token: string) => string;

  constructor(options: VoiceReciteCapabilityHandlerOptions) {
    this.transcriptionGateway = options.transcriptionGateway;
    this.promptBuilder = options.promptBuilder;
    this.passThreshold = options.passThreshold;
    this.inputPricePerMillionTokensFen = sanitizeNonNegativePrice(
      options.inputPricePerMillionTokensFen,
      DEFAULT_INPUT_PRICE_PER_MILLION_TOKENS_FEN,
    );
    this.outputPricePerMillionTokensFen = sanitizeNonNegativePrice(
      options.outputPricePerMillionTokensFen,
      DEFAULT_OUTPUT_PRICE_PER_MILLION_TOKENS_FEN,
    );
    this.costPerMinuteFen =
      options.costPerMinuteFen ?? DEFAULT_COST_PER_MINUTE_FEN;
    this.tokenNormalizer =
      options.tokenNormalizer ?? createPinyinTokenNormalizer();
    this.fuzzyTokenNormalizer =
      options.fuzzyTokenNormalizer ??
      createPinyinTokenNormalizer({ fuzzyPinyinEnabled: true });
  }

  validateStepPayload(payload: Record<string, unknown>): Record<string, unknown> {
    const rawReferenceText = payload.reference_text;
    if (
      typeof rawReferenceText === 'string' &&
      rawReferenceText.trim().length > MAX_REFERENCE_TEXT_LENGTH
    ) {
      throw new ApiError(
        'Reference text exceeds maximum length',
        400,
        'REFERENCE_TEXT_TOO_LONG',
      );
    }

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

    if (referenceText.length > MAX_REFERENCE_TEXT_LENGTH) {
      throw new ApiError(
        'Reference text exceeds maximum length',
        400,
        'REFERENCE_TEXT_TOO_LONG',
      );
    }

    const audioCandidates = [...context.mediaUrls]
      .filter((item) => item.mediaType === 'AUDIO')
      .sort((a, b) => a.sortOrder - b.sortOrder);
    const audioMedia =
      audioCandidates[0] ?? (context.mediaUrls.length === 1 ? context.mediaUrls[0] : undefined);

    if (!audioMedia) {
      throw new ApiError(
        'Missing audio media item for voice_recite evaluation',
        400,
        'MISSING_AUDIO_MEDIA',
      );
    }

    if (!(audioMedia.bytes instanceof Uint8Array)) {
      throw new ApiError(
        'Audio bytes unavailable for duration inspection',
        502,
        'ASR_DURATION_UNAVAILABLE',
      );
    }

    const container = inspectAudioContainer(audioMedia.bytes);
    const rawDurationSec = container.durationSec;
    if (!Number.isFinite(rawDurationSec) || rawDurationSec < MIN_AUDIO_DURATION_SEC) {
      throw new ApiError(
        'Audio duration is too short',
        400,
        'AUDIO_DURATION_TOO_SHORT',
      );
    }
    if (!Number.isFinite(rawDurationSec) || rawDurationSec > MAX_AUDIO_DURATION_SEC) {
      throw new ApiError('Audio duration exceeds limit', 400, 'AUDIO_LIMIT_EXCEEDED');
    }
    const containerDurationSec = Math.ceil(rawDurationSec);

    const prompt = this.promptBuilder({
      taskTitle: context.taskTitle ?? '',
      referenceText,
      language,
    });

    const transcription = await this.transcriptionGateway.transcribe({
      audioUrl: audioMedia.url,
      format: container.format,
      prompt: prompt.text,
      language,
    });

    if (typeof transcription?.transcript !== 'string') {
      throw new ApiError('Transcription payload invalid', 502, 'ASR_TRANSCRIPT_INVALID');
    }

    const usageSecondsValue = transcription.usageSeconds;
    const legacyMode = usageSecondsValue !== undefined || transcription.legacyUsage === true;
    let usageSeconds: number | undefined;
    if (legacyMode) {
      if (!isValidTokenCount(usageSecondsValue)) {
        throw new ApiError(
          'ASR gateway returned invalid usageSeconds',
          502,
          'INVALID_ASR_RESPONSE',
        );
      }
      usageSeconds = usageSecondsValue;
    }

    const inputTokensRaw = transcription.inputTokens;
    const outputTokensRaw = transcription.outputTokens;
    if (legacyMode) {
      if (
        (inputTokensRaw !== undefined && !isValidTokenCount(inputTokensRaw)) ||
        (outputTokensRaw !== undefined && !isValidTokenCount(outputTokensRaw))
      ) {
        throw new ApiError(
          'ASR gateway returned invalid token usage',
          502,
          'INVALID_ASR_RESPONSE',
        );
      }
    } else if (!isValidTokenCount(inputTokensRaw) || !isValidTokenCount(outputTokensRaw)) {
      throw new ApiError(
        'ASR gateway returned invalid token usage',
        502,
        'INVALID_ASR_RESPONSE',
      );
    }
    const inputTokens = isValidTokenCount(inputTokensRaw) ? inputTokensRaw : 0;
    const outputTokens = isValidTokenCount(outputTokensRaw) ? outputTokensRaw : 0;

    let inputAudioTokens: number | undefined;
    if (transcription.inputAudioTokens !== undefined) {
      if (!isValidTokenCount(transcription.inputAudioTokens)) {
        throw new ApiError(
          'ASR gateway returned invalid audio token usage',
          502,
          'INVALID_ASR_RESPONSE',
        );
      }
      inputAudioTokens = transcription.inputAudioTokens;
    }

    const estimatedCostFen =
      legacyMode && usageSeconds !== undefined
        ? Math.max(1, Math.ceil((usageSeconds / 60) * this.costPerMinuteFen))
        : Math.max(
            1,
            Math.ceil(
              (inputTokens * this.inputPricePerMillionTokensFen +
                outputTokens * this.outputPricePerMillionTokensFen) /
                1_000_000,
            ),
          );

    const transcript = transcription.transcript;
    const rawModelText =
      typeof transcription.rawModelText === 'string'
        ? transcription.rawModelText
        : transcription.transcript;
    const model =
      typeof transcription.model === 'string' && transcription.model.trim().length > 0
        ? transcription.model
        : undefined;

    const normalizer =
      context.fuzzyPinyinEnabled === true ? this.fuzzyTokenNormalizer : this.tokenNormalizer;

    const normalizedTranscript = normalizeReciteText(transcript, language);
    const noSpeechDetected = normalizedTranscript.length === 0;

    const evaluation = evaluateRecitation({
      referenceText,
      recognizedText: transcript,
      language,
      passThreshold: this.passThreshold,
      tokenNormalizer: normalizer,
    });

    const details = evaluation.ops.map((op) => ({
      expected_token: op.expected ?? null,
      expected_phonetic: op.expectedPinyin ?? null,
      actual_token: op.actual ?? null,
      actual_phonetic: op.actualPinyin ?? null,
      status: op.type,
      tolerance_type: op.toleranceType ?? null,
      accent_hint: op.accentHint === true,
    }));

    const usage: Record<string, unknown> = {
      input_tokens: inputTokens,
      output_tokens: outputTokens,
      ...(inputAudioTokens !== undefined ? { input_audio_tokens: inputAudioTokens } : {}),
    };

    const rawResult: Record<string, unknown> = {
      ...(model !== undefined ? { model } : {}),
      prompt_template_version: prompt.version,
      transcription: transcript,
      model_raw_text: rawModelText,
      usage,
      container_duration_sec: containerDurationSec,
      transcript,
      language,
      ...(usageSeconds !== undefined ? { usageSeconds } : {}),
      noSpeechDetected,
      totalTokens: evaluation.totalTokens,
      replaceCount: evaluation.replaceCount,
      deleteCount: evaluation.deleteCount,
      insertCount: evaluation.insertCount,
      ops: evaluation.ops,
      details,
      ...(transcription.rawModelResponse !== undefined
        ? { rawModelResponse: transcription.rawModelResponse }
        : {}),
    };

    return {
      outcome: 'GRADED',
      score: evaluation.score,
      passed: evaluation.passed,
      hasMistakes: evaluation.hasMistakes,
      rawResult,
      consumptionAmount: containerDurationSec,
      audioDurationSec: containerDurationSec,
      estimatedCostFen,
      wrongItems: evaluation.wrongItems,
    };
  }
}
