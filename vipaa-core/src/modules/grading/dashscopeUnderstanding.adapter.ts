/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError } from '@topeetop/shared-core';
import { z } from 'zod';
import { DEFAULT_DASHSCOPE_BASE_URL } from './dashscopeAsr.adapter.js';
import type {
  VoiceTranscriptionGateway,
  VoiceTranscriptionRequest,
  VoiceTranscriptionResponse,
} from './VoiceReciteCapabilityHandler.js';

export const DEFAULT_DASHSCOPE_UNDERSTANDING_MODEL = 'qwen-audio-3.1-understanding';

const DEFAULT_TIMEOUT_MS = 20_000;
const DEFAULT_RETRY_DELAY_MS = 400;
const MAX_ATTEMPTS = 2;
const GENERATION_PATH = '/api/v1/services/aigc/multimodal-generation/generation';

export interface DashScopeUnderstandingGatewayOptions {
  apiKey: string;
  baseUrl?: string;
  model?: string;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
  retryDelayMs?: number;
}

const understandingResponseSchema = z
  .object({
    transcription: z.string(),
  })
  .passthrough();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isAbortLikeError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  return error.name === 'TimeoutError' || error.name === 'AbortError';
}

function extractContentText(payload: Record<string, unknown>): string | null {
  const output = payload.output;
  if (!isRecord(output)) {
    return null;
  }
  const choices = output.choices;
  if (!Array.isArray(choices) || choices.length === 0) {
    return null;
  }
  const firstChoice = choices[0];
  if (!isRecord(firstChoice) || !isRecord(firstChoice.message)) {
    return null;
  }
  const content = firstChoice.message.content;
  if (!Array.isArray(content) || content.length === 0) {
    return null;
  }
  const firstPart = content[0];
  if (!isRecord(firstPart) || typeof firstPart.text !== 'string') {
    return null;
  }
  return firstPart.text;
}

function stripMarkdownCodeFences(raw: string): string {
  let cleaned = raw.trim();
  if (cleaned.startsWith('```')) {
    cleaned = cleaned.slice(3).replace(/^[A-Za-z0-9_-]*\s*/, '');
  }
  if (cleaned.endsWith('```')) {
    cleaned = cleaned.slice(0, -3);
  }
  return cleaned.trim();
}

function readFiniteNonNegative(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    return value;
  }
  return undefined;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function discardResponseBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {
    // Best-effort cleanup only.
  }
}

type RetryFailureKind = 'TIMEOUT' | 'UPSTREAM';

export class DashScopeUnderstandingGateway implements VoiceTranscriptionGateway {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly model: string;
  private readonly fetchFn: typeof fetch;
  private readonly timeoutMs: number;
  private readonly retryDelayMs: number;

  constructor(options: DashScopeUnderstandingGatewayOptions) {
    const trimmedKey = options.apiKey.trim();
    if (trimmedKey.length === 0) {
      throw new ApiError(
        'DashScope understanding API key is required',
        500,
        'ASR_CONFIG_ERROR',
      );
    }

    this.apiKey = trimmedKey;
    this.baseUrl = (options.baseUrl ?? DEFAULT_DASHSCOPE_BASE_URL).replace(/\/+$/, '');
    this.model = options.model ?? DEFAULT_DASHSCOPE_UNDERSTANDING_MODEL;
    this.fetchFn = options.fetchFn ?? fetch;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.retryDelayMs =
      typeof options.retryDelayMs === 'number' &&
      Number.isFinite(options.retryDelayMs) &&
      options.retryDelayMs >= 0
        ? options.retryDelayMs
        : DEFAULT_RETRY_DELAY_MS;
  }

  async transcribe(request: VoiceTranscriptionRequest): Promise<VoiceTranscriptionResponse> {
    const url = `${this.baseUrl}${GENERATION_PATH}`;
    const body = {
      model: this.model,
      input: {
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: request.prompt },
              {
                type: 'input_audio',
                input_audio: { data: request.audioUrl, format: request.format },
              },
            ],
          },
        ],
      },
    };

    let rawJson: unknown = undefined;
    let succeeded = false;
    let finalFailure: RetryFailureKind = 'UPSTREAM';

    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
      if (attempt > 0 && this.retryDelayMs > 0) {
        await sleep(this.retryDelayMs);
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);
      let retryFailure: RetryFailureKind | null = null;

      try {
        let response: Response | undefined;
        try {
          response = await this.fetchFn(url, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${this.apiKey}`,
              'Content-Type': 'application/json',
              'X-DashScope-SSE': 'disable',
            },
            body: JSON.stringify(body),
            signal: controller.signal,
          });
        } catch (error) {
          retryFailure =
            controller.signal.aborted || isAbortLikeError(error) ? 'TIMEOUT' : 'UPSTREAM';
        }

        if (retryFailure === null && response !== undefined) {
          if (!response.ok) {
            const status = response.status;
            await discardResponseBody(response);
            if (status === 429) {
              retryFailure = 'TIMEOUT';
            } else if (status >= 500) {
              retryFailure = 'UPSTREAM';
            } else {
              throw new ApiError(
                `DashScope understanding request failed with status ${status}`,
                502,
                'ASR_UPSTREAM_ERROR',
              );
            }
          } else {
            try {
              rawJson = await response.json();
              succeeded = true;
            } catch {
              if (controller.signal.aborted) {
                retryFailure = 'TIMEOUT';
              } else {
                throw new ApiError(
                  'Transcription payload invalid',
                  502,
                  'ASR_TRANSCRIPT_INVALID',
                );
              }
            }
          }
        }
      } finally {
        clearTimeout(timer);
      }

      if (succeeded) {
        break;
      }
      if (retryFailure !== null) {
        finalFailure = retryFailure;
      }
    }

    if (!succeeded) {
      if (finalFailure === 'TIMEOUT') {
        throw new ApiError(
          'DashScope understanding request timed out',
          504,
          'ASR_UPSTREAM_TIMEOUT',
        );
      }
      throw new ApiError(
        'DashScope understanding provider request failed',
        502,
        'ASR_UPSTREAM_ERROR',
      );
    }

    if (!isRecord(rawJson)) {
      throw new ApiError('Transcription payload invalid', 502, 'ASR_TRANSCRIPT_INVALID');
    }

    const rawModelText = extractContentText(rawJson);
    if (rawModelText === null) {
      throw new ApiError('Transcription payload invalid', 502, 'ASR_TRANSCRIPT_INVALID');
    }

    const strippedText = stripMarkdownCodeFences(rawModelText);
    let parsedPayload: unknown;
    try {
      parsedPayload = JSON.parse(strippedText);
    } catch {
      throw new ApiError('Transcription payload invalid', 502, 'ASR_TRANSCRIPT_INVALID');
    }

    const validation = understandingResponseSchema.safeParse(parsedPayload);
    if (!validation.success) {
      throw new ApiError('Transcription payload invalid', 502, 'ASR_TRANSCRIPT_INVALID');
    }

    const usage = isRecord(rawJson.usage) ? rawJson.usage : undefined;
    const inputTokens = readFiniteNonNegative(usage?.input_tokens) ?? 0;
    const outputTokens = readFiniteNonNegative(usage?.output_tokens) ?? 0;
    const inputTokenDetails =
      usage && isRecord(usage.input_tokens_details) ? usage.input_tokens_details : undefined;
    const inputAudioTokens = readFiniteNonNegative(inputTokenDetails?.audio_tokens);

    return {
      transcript: validation.data.transcription,
      rawModelText,
      inputTokens,
      outputTokens,
      ...(inputAudioTokens !== undefined ? { inputAudioTokens } : {}),
      rawModelResponse: rawJson,
      model: this.model,
    };
  }
}
