/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { randomUUID } from 'node:crypto';
import { ApiError } from '@topeetop/shared-core';
import WebSocket, { type RawData } from 'ws';
import type {
  TtsSynthesisInput,
  TtsSynthesisOutput,
  TtsSynthesizer,
} from '../jobs/ttsGeneration.job.js';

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

export interface DashScopeTtsSynthesizerOptions {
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

export class DashScopeTtsSynthesizer implements TtsSynthesizer {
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

  constructor(options: DashScopeTtsSynthesizerOptions) {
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

  async synthesize(input: TtsSynthesisInput): Promise<TtsSynthesisOutput> {
    const chunks = splitTextIntoTtsChunks(input.text, this.maxChunkChars);
    if (chunks.length === 0) {
      throw new ApiError('TTS input text is empty', 400, 'TTS_INVALID_INPUT');
    }

    const model = input.model?.trim() || this.model;
    const voice = input.voice?.trim() || this.voice;
    const chunkCharCount = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
    const taskId = randomUUID();
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.apiKey}`,
    };
    if (this.workspaceId) {
      headers['X-DashScope-WorkSpace'] = this.workspaceId;
    }

    const socket = this.wsFactory(this.wsUrl, { headers });

    return new Promise<TtsSynthesisOutput>((resolve, reject) => {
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

        const charCount =
          usage.characters > 0 ? usage.characters : chunkCharCount;
        const estimatedCostFen = this.computeEstimatedCostFen({
          inputTokens: usage.inputTokens,
          outputTokens: usage.outputTokens,
          charCount,
        });

        resolve({
          audioBuffer: Buffer.concat(audioChunks),
          charCount,
          estimatedCostFen,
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
                model,
                parameters: {
                  voice,
                  format: DEFAULT_DASHSCOPE_TTS_FORMAT,
                  sample_rate: this.sampleRate,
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
            for (const chunk of chunks) {
              socket.send(
                JSON.stringify({
                  header: {
                    task_id: taskId,
                    streaming: 'duplex',
                    action: 'continue-task',
                  },
                  payload: {
                    input: {
                      text: chunk,
                    },
                  },
                }),
              );
            }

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
