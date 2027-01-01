/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError } from '@topeetop/shared-core';
import type {
  AsrGateway,
  AsrTranscriptionRequest,
  AsrTranscriptionResponse,
} from './VoiceReciteCapabilityHandler.js';

export const DEFAULT_DASHSCOPE_BASE_URL = 'https://dashscope.aliyuncs.com';
export const DEFAULT_DASHSCOPE_ASR_MODEL = 'fun-asr-flash-2026-06-15';

const DEFAULT_TIMEOUT_MS = 60_000;
const ASR_PATH = '/api/v1/services/aigc/multimodal-generation/generation';

const SUPPORTED_AUDIO_FORMATS = new Set<string>([
  'm4a',
  'mp4',
  'mp3',
  'mpeg',
  'wav',
  'ogg',
  'aac',
  'amr',
  'flac',
  'opus',
  'webm',
  'wma',
  'mkv',
  'mov',
  'avi',
  'flv',
  'wmv',
]);

export interface DashScopeAsrGatewayOptions {
  apiKey: string;
  baseUrl?: string;
  model?: string;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isTimeoutError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  return error.name === 'TimeoutError' || error.name === 'AbortError';
}

function extractAudioFormat(audioUrl: string): string {
  let pathname: string;
  try {
    pathname = new URL(audioUrl).pathname;
  } catch {
    pathname = audioUrl.replace(/[?#].*$/, '');
  }

  const match = /\.([a-zA-Z0-9]+)$/.exec(pathname);
  const extension = match?.[1]?.toLowerCase() ?? '';
  if (!SUPPORTED_AUDIO_FORMATS.has(extension)) {
    throw new ApiError(
      'Unsupported audio format in DashScope ASR audio URL',
      400,
      'ASR_UNSUPPORTED_AUDIO_FORMAT',
    );
  }

  return extension;
}

function normalizeLanguageHint(language: string): string {
  const trimmed = language.trim().toLowerCase();
  if (trimmed.length === 0) {
    return '';
  }
  const [primary] = trimmed.split(/[-_]/);
  return primary ?? '';
}

function extractTranscript(payload: Record<string, unknown>): string | null {
  const output = payload.output;
  if (!isRecord(output)) {
    return null;
  }

  const choices = output.choices;
  if (Array.isArray(choices) && choices.length > 0) {
    const firstChoice = choices[0];
    if (isRecord(firstChoice) && isRecord(firstChoice.message)) {
      const content = firstChoice.message.content;
      if (typeof content === 'string') {
        return content;
      }
      if (Array.isArray(content)) {
        const parts: string[] = [];
        let foundText = false;
        for (const item of content) {
          if (isRecord(item) && typeof item.text === 'string') {
            parts.push(item.text);
            foundText = true;
          }
        }
        if (foundText) {
          return parts.join('');
        }
      }
    }
  }

  if (typeof output.text === 'string') {
    return output.text;
  }

  return null;
}

function extractUsageSeconds(payload: Record<string, unknown>): number {
  const usage = payload.usage;
  if (!isRecord(usage)) {
    return 0;
  }

  const candidates = [usage.seconds, usage.audio_seconds, usage.duration];
  for (const candidate of candidates) {
    if (typeof candidate === 'number' && Number.isFinite(candidate) && candidate >= 0) {
      return Math.round(candidate * 100) / 100;
    }
  }

  return 0;
}

export class DashScopeAsrGateway implements AsrGateway {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly model: string;
  private readonly fetchFn: typeof fetch;
  private readonly timeoutMs: number;

  constructor(options: DashScopeAsrGatewayOptions) {
    const trimmedKey = options.apiKey.trim();
    if (trimmedKey.length === 0) {
      throw new ApiError('DashScope ASR API key is required', 500, 'ASR_CONFIG_ERROR');
    }

    this.apiKey = trimmedKey;
    this.baseUrl = (options.baseUrl ?? DEFAULT_DASHSCOPE_BASE_URL).replace(/\/+$/, '');
    this.model = options.model ?? DEFAULT_DASHSCOPE_ASR_MODEL;
    this.fetchFn = options.fetchFn ?? fetch;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  async transcribe(request: AsrTranscriptionRequest): Promise<AsrTranscriptionResponse> {
    const url = `${this.baseUrl}${ASR_PATH}`;
    const format = extractAudioFormat(request.audioUrl);
    const languageHint = normalizeLanguageHint(request.language);
    // Anti-hallucination red line: send ONLY audio URL and language; never pass reference text.
    const body = {
      model: this.model,
      input: {
        messages: [
          {
            role: 'user',
            content: [{ type: 'input_audio', input_audio: { data: request.audioUrl } }],
          },
        ],
      },
      parameters: {
        format,
        ...(languageHint.length > 0 ? { language_hints: [languageHint] } : {}),
      },
    };

    let response: Response;
    try {
      response = await this.fetchFn(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
          'X-DashScope-SSE': 'disable',
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      if (isTimeoutError(error)) {
        throw new ApiError('DashScope ASR request timed out', 504, 'ASR_TIMEOUT');
      }
      throw new ApiError('DashScope ASR provider request failed', 502, 'ASR_PROVIDER_ERROR');
    }

    if (!response.ok) {
      throw new ApiError(
        `DashScope ASR request failed with status ${response.status}`,
        502,
        'ASR_PROVIDER_ERROR',
      );
    }

    let rawJson: unknown;
    try {
      rawJson = await response.json();
    } catch {
      throw new ApiError('DashScope ASR returned invalid JSON', 502, 'ASR_INVALID_RESPONSE');
    }

    if (!isRecord(rawJson)) {
      throw new ApiError('DashScope ASR returned malformed payload', 502, 'ASR_INVALID_RESPONSE');
    }

    const transcript = extractTranscript(rawJson);
    if (transcript === null) {
      throw new ApiError('DashScope ASR response missing transcript', 502, 'ASR_INVALID_RESPONSE');
    }

    const usageSeconds = extractUsageSeconds(rawJson);

    return {
      transcript,
      usageSeconds,
      rawModelResponse: rawJson,
    };
  }
}
