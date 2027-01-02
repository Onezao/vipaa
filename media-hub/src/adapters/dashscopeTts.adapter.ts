/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { randomUUID } from 'node:crypto';
import { ApiError } from '@topeetop/shared-core';
import WebSocket, { type RawData } from 'ws';
import { concatPureMp3Buffers } from '../utils/mp3Frames.utils.js';
import type {
  TtsProviderAdapter,
  TtsProviderSynthesisInput,
  TtsProviderSynthesisOutput,
} from './types.js';

export const DEFAULT_DASHSCOPE_TTS_WS_URL =
  'wss://dashscope.aliyuncs.com/api-ws/v1/inference';
export const DEFAULT_DASHSCOPE_TTS_MODEL = 'qwen-audio-3.1-tts-flash';
export const DEFAULT_DASHSCOPE_TTS_VOICE = 'longanhuan_v3.1';
export const DEFAULT_DASHSCOPE_TTS_FORMAT = 'mp3';
export const DEFAULT_DASHSCOPE_TTS_SAMPLE_RATE = 24000;

const DEFAULT_TIMEOUT_MS = 60_000;
const DEFAULT_MAX_CHUNK_CHARS = 500;
const DEFAULT_INPUT_COST_PER_MILLION_TOKENS_FEN = 150;
const DEFAULT_OUTPUT_COST_PER_MILLION_TOKENS_FEN = 1200;
const DEFAULT_FALLBACK_COST_PER_10K_CHARS_FEN = 140;

export interface WebSocketLike {
  on(event: 'open', listener: () => void): unknown;
  on(
    event: 'message',
    listener: (data: RawData, isBinary: boolean) => void,
  ): unknown;
  on(event: 'error', listener: (error: Error) => void): unknown;
  on(
    event: 'close',
    listener: (code: number, reason: Buffer) => void,
  ): unknown;
  send(data: string): void;
  close(): void;
  terminate(): void;
}

export type WebSocketFactory = (
  url: string,
  options: { headers: Record<string, string> },
) => WebSocketLike;

export interface DashScopeTtsAdapterOptions {
  apiKey: string;
  wsUrl?: string;
  workspaceId?: string;
  model?: string;
  voice?: string;
  sampleRate?: number;
  wsFactory?: WebSocketFactory;
  timeoutMs?: number;
  maxChunkChars?: number;
  inputCostPerMillionTokensFen?: number;
  outputCostPerMillionTokensFen?: number;
  fallbackCostPer10kCharsFen?: number;
}

interface UsageAccumulator {
  inputTokens: number;
  outputTokens: number;
  characters: number;
}

interface SegmentSynthesisResult {
  audioBuffer: Buffer;
  inputTokens: number;
  outputTokens: number;
  charCount: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function rawDataToBuffer(data: RawData): Buffer {
  if (Buffer.isBuffer(data)) {
    return data;
  }
  if (Array.isArray(data)) {
    return Buffer.concat(data);
  }
  return Buffer.from(data);
}

function updateUsageFromPayload(
  payload: unknown,
  usage: UsageAccumulator,
): void {
  if (!isRecord(payload) || !isRecord(payload.usage)) {
    return;
  }

  const rawUsage = payload.usage;
  if (
    typeof rawUsage.input_tokens === 'number' &&
    Number.isFinite(rawUsage.input_tokens) &&
    rawUsage.input_tokens >= 0
  ) {
    usage.inputTokens = Math.max(usage.inputTokens, rawUsage.input_tokens);
  }
  if (
    typeof rawUsage.output_tokens === 'number' &&
    Number.isFinite(rawUsage.output_tokens) &&
    rawUsage.output_tokens >= 0
  ) {
    usage.outputTokens = Math.max(usage.outputTokens, rawUsage.output_tokens);
  }
  if (
    typeof rawUsage.characters === 'number' &&
    Number.isFinite(rawUsage.characters) &&
    rawUsage.characters >= 0
  ) {
    usage.characters = Math.max(usage.characters, rawUsage.characters);
  }
}

export function splitTextIntoTtsChunks(
  text: string,
  maxChars: number = DEFAULT_MAX_CHUNK_CHARS,
): string[] {
  const safeMaxChars = Math.max(1, Math.floor(maxChars));
  const trimmed = text.trim();
  if (trimmed.length === 0) {
    return [];
  }

  const rawSegments = trimmed
    .split(/\r?\n+/)
    .flatMap((line) => line.trim().split(/(?<=[。！？；.!?;])/))
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0);

  const chunks: string[] = [];
  let current = '';

  const flushCurrent = (): void => {
    if (current.length > 0) {
      chunks.push(current);
      current = '';
    }
  };

  for (const segment of rawSegments) {
    if (segment.length > safeMaxChars) {
      flushCurrent();
      for (let index = 0; index < segment.length; index += safeMaxChars) {
        const piece = segment.slice(index, index + safeMaxChars).trim();
        if (piece.length > 0) {
          chunks.push(piece);
        }
      }
      continue;
    }

    if (current.length === 0) {
      current = segment;
    } else if (current.length + segment.length <= safeMaxChars) {
      current = `${current}${segment}`;
    } else {
      flushCurrent();
      current = segment;
    }
  }

  flushCurrent();
  return chunks;
}

export class DashScopeTtsAdapter implements TtsProviderAdapter {
  readonly provider = 'DASHSCOPE' as const;

  private readonly apiKey: string;
  private readonly wsUrl: string;
  private readonly workspaceId?: string;
  private readonly model: string;
  private readonly voice: string;
  private readonly sampleRate: number;
  private readonly wsFactory: WebSocketFactory;
  private readonly timeoutMs: number;
  private readonly maxChunkChars: number;
  private readonly inputCostPerMillionTokensFen: number;
  private readonly outputCostPerMillionTokensFen: number;
  private readonly fallbackCostPer10kCharsFen: number;

  constructor(options: DashScopeTtsAdapterOptions) {
    const trimmedKey = options.apiKey.trim();
    if (trimmedKey.length === 0) {
      throw new ApiError(
        'DashScope TTS API key is required',
        500,
        'TTS_CONFIG_ERROR',
      );
    }

    this.apiKey = trimmedKey;
    this.wsUrl = (options.wsUrl ?? DEFAULT_DASHSCOPE_TTS_WS_URL).trim();
    const trimmedWorkspace = options.workspaceId?.trim();
    this.workspaceId =
      trimmedWorkspace && trimmedWorkspace.length > 0
        ? trimmedWorkspace
        : undefined;
    this.model = options.model ?? DEFAULT_DASHSCOPE_TTS_MODEL;
    this.voice = options.voice ?? DEFAULT_DASHSCOPE_TTS_VOICE;
    this.sampleRate = options.sampleRate ?? DEFAULT_DASHSCOPE_TTS_SAMPLE_RATE;
    this.wsFactory =
      options.wsFactory ??
      ((url, socketOptions) => new WebSocket(url, socketOptions));
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.maxChunkChars = options.maxChunkChars ?? DEFAULT_MAX_CHUNK_CHARS;
    this.inputCostPerMillionTokensFen =
      options.inputCostPerMillionTokensFen ??
      DEFAULT_INPUT_COST_PER_MILLION_TOKENS_FEN;
    this.outputCostPerMillionTokensFen =
      options.outputCostPerMillionTokensFen ??
      DEFAULT_OUTPUT_COST_PER_MILLION_TOKENS_FEN;
    this.fallbackCostPer10kCharsFen =
      options.fallbackCostPer10kCharsFen ??
      DEFAULT_FALLBACK_COST_PER_10K_CHARS_FEN;
  }

  async synthesize(
    input: TtsProviderSynthesisInput,
  ): Promise<TtsProviderSynthesisOutput> {
    const chunks = splitTextIntoTtsChunks(input.text, this.maxChunkChars);
    if (chunks.length === 0) {
      throw new ApiError('TTS input text is empty', 400, 'TTS_INVALID_INPUT');
    }

    const model = input.providerModel.trim() || this.model;
    const voice = input.providerVoice.trim() || this.voice;
    const configuredSampleRate = input.providerConfig?.sampleRate;
    const sampleRate =
      typeof configuredSampleRate === 'number' &&
      Number.isInteger(configuredSampleRate) &&
      configuredSampleRate > 0
        ? configuredSampleRate
        : this.sampleRate;

    const segmentBuffers: Buffer[] = [];
    let totalInputTokens = 0;
    let totalOutputTokens = 0;
    let totalCharCount = 0;

    for (const chunk of chunks) {
      const segment = await this.synthesizeChunk({
        text: chunk,
        model,
        voice,
        sampleRate,
      });
      segmentBuffers.push(segment.audioBuffer);
      totalInputTokens += segment.inputTokens;
      totalOutputTokens += segment.outputTokens;
      totalCharCount += segment.charCount;
    }

    const audioBuffer = concatPureMp3Buffers(segmentBuffers);
    const estimatedCostFen = this.computeEstimatedCostFen({
      inputTokens: totalInputTokens,
      outputTokens: totalOutputTokens,
      charCount: totalCharCount,
    });

    return {
      audioBuffer,
      charCount: totalCharCount,
      inputTokens: totalInputTokens,
      outputTokens: totalOutputTokens,
      estimatedCostFen,
    };
  }

  private synthesizeChunk(input: {
    text: string;
    model: string;
    voice: string;
    sampleRate: number;
  }): Promise<SegmentSynthesisResult> {
    const taskId = randomUUID();
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.apiKey}`,
    };
    if (this.workspaceId) {
      headers['X-DashScope-WorkSpace'] = this.workspaceId;
    }

    const socket = this.wsFactory(this.wsUrl, { headers });

    return new Promise<SegmentSynthesisResult>((resolve, reject) => {
      const audioChunks: Buffer[] = [];
      const usage: UsageAccumulator = {
        inputTokens: 0,
        outputTokens: 0,
        characters: 0,
      };
      let settled = false;
      let started = false;

      const clearTimer = (): void => {
        clearTimeout(timeoutHandle);
      };

      const fail = (error: ApiError, terminateSocket = false): void => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimer();
        try {
          if (terminateSocket) {
            socket.terminate();
          } else {
            socket.close();
          }
        } catch {
          // Ignore close/terminate errors during error teardown.
        }
        reject(error);
      };

      const succeed = (): void => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimer();
        try {
          socket.close();
        } catch {
          // Ignore close errors after successful synthesis.
        }

        if (audioChunks.length === 0) {
          reject(
            new ApiError(
              'DashScope TTS returned empty audio stream',
              502,
              'TTS_INVALID_RESPONSE',
            ),
          );
          return;
        }

        resolve({
          audioBuffer: Buffer.concat(audioChunks),
          inputTokens: usage.inputTokens,
          outputTokens: usage.outputTokens,
          charCount: usage.characters > 0 ? usage.characters : input.text.length,
        });
      };

      const timeoutHandle = setTimeout(() => {
        fail(
          new ApiError('DashScope TTS WebSocket request timed out', 504, 'TTS_TIMEOUT'),
          true,
        );
      }, this.timeoutMs);

      socket.on('open', () => {
        if (settled) {
          return;
        }
        try {
          socket.send(
            JSON.stringify({
              header: {
                task_id: taskId,
                streaming: 'duplex',
                action: 'run-task',
              },
              payload: {
                task_group: 'audio',
                task: 'tts',
                function: 'SpeechSynthesizer',
                model: input.model,
                parameters: {
                  voice: input.voice,
                  format: DEFAULT_DASHSCOPE_TTS_FORMAT,
                  sample_rate: input.sampleRate,
                },
                input: {},
              },
            }),
          );
        } catch {
          fail(
            new ApiError(
              'DashScope TTS WebSocket send failed',
              502,
              'TTS_PROVIDER_ERROR',
            ),
          );
        }
      });

      socket.on('message', (data: RawData, isBinary: boolean) => {
        if (settled) {
          return;
        }

        if (isBinary) {
          const chunk = rawDataToBuffer(data);
          if (chunk.length > 0) {
            audioChunks.push(chunk);
          }
          return;
        }

        let parsed: unknown;
        try {
          parsed = JSON.parse(rawDataToBuffer(data).toString('utf8'));
        } catch {
          fail(
            new ApiError(
              'DashScope TTS returned invalid JSON event',
              502,
              'TTS_INVALID_RESPONSE',
            ),
          );
          return;
        }

        if (!isRecord(parsed) || !isRecord(parsed.header)) {
          return;
        }

        const eventName = parsed.header.event;
        if (eventName === 'task-started') {
          if (started) {
            return;
          }
          started = true;

          try {
            socket.send(
              JSON.stringify({
                header: {
                  task_id: taskId,
                  streaming: 'duplex',
                  action: 'continue-task',
                },
                payload: {
                  input: {
                    text: input.text,
                  },
                },
              }),
            );

            socket.send(
              JSON.stringify({
                header: {
                  task_id: taskId,
                  streaming: 'duplex',
                  action: 'finish-task',
                },
                payload: {
                  input: {},
                },
              }),
            );
          } catch {
            fail(
              new ApiError(
                'DashScope TTS WebSocket send failed',
                502,
                'TTS_PROVIDER_ERROR',
              ),
            );
          }
          return;
        }

        if (eventName === 'result-generated') {
          updateUsageFromPayload(parsed.payload, usage);
          return;
        }

        if (eventName === 'task-finished') {
          updateUsageFromPayload(parsed.payload, usage);
          succeed();
          return;
        }

        if (eventName === 'task-failed') {
          const rawCode = parsed.header.error_code;
          const safeCode =
            typeof rawCode === 'string' && /^[A-Z0-9_.-]+$/i.test(rawCode)
              ? ` (${rawCode})`
              : '';
          fail(
            new ApiError(
              `DashScope TTS task failed${safeCode}`,
              502,
              'TTS_PROVIDER_ERROR',
            ),
          );
        }
      });

      socket.on('error', () => {
        fail(
          new ApiError(
            'DashScope TTS WebSocket error',
            502,
            'TTS_PROVIDER_ERROR',
          ),
        );
      });

      socket.on('close', () => {
        if (!settled) {
          fail(
            new ApiError(
              'DashScope TTS WebSocket closed before task finished',
              502,
              'TTS_PROVIDER_ERROR',
            ),
          );
        }
      });
    });
  }

  private computeEstimatedCostFen(input: {
    inputTokens: number;
    outputTokens: number;
    charCount: number;
  }): number {
    if (input.inputTokens > 0 || input.outputTokens > 0) {
      const rawFen =
        (input.inputTokens * this.inputCostPerMillionTokensFen +
          input.outputTokens * this.outputCostPerMillionTokensFen) /
        1_000_000;
      return Math.max(1, Math.round(rawFen));
    }

    if (input.charCount <= 0) {
      return 0;
    }

    const rawFen = (input.charCount * this.fallbackCostPer10kCharsFen) / 10_000;
    return Math.max(1, Math.round(rawFen));
  }
}
