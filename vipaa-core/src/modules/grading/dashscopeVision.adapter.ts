/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError } from '@topeetop/shared-core';
import { z } from 'zod';
import { DEFAULT_DASHSCOPE_BASE_URL } from './dashscopeAsr.adapter.js';
import type {
  VisionModelGateway,
  VisionModelRequest,
  VisionModelResponse,
} from './VisionGradingCapabilityHandler.js';

export const DEFAULT_DASHSCOPE_VLM_MODEL = 'qwen3.8-flash';

const DEFAULT_TIMEOUT_MS = 60_000;
const CHAT_COMPLETIONS_PATH = '/compatible-mode/v1/chat/completions';

export interface DashScopeVisionGatewayOptions {
  apiKey: string;
  baseUrl?: string;
  model?: string;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}

const visionModelItemSchema = z.object({
  index: z.number().int().nonnegative(),
  expected: z.string(),
  recognized: z.string(),
  isCorrect: z.boolean(),
  note: z.string().optional(),
});

const visionHandwritingSchema = z.object({
  clarity: z.number().optional(),
  neatness: z.number().optional(),
  alignment: z.number().optional(),
  overallGrade: z.enum(['A', 'B', 'C', 'D']).optional(),
});

const visionModelResponseSchema = z
  .object({
    readable: z.boolean(),
    unreadableIndices: z.array(z.number().int()).optional(),
    items: z.array(visionModelItemSchema).optional(),
    handwriting: visionHandwritingSchema.optional(),
    comment: z.string().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.readable && data.items === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'items is required when readable is true',
        path: ['items'],
      });
    }
  });

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isTimeoutError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  return error.name === 'TimeoutError' || error.name === 'AbortError';
}

function stripMarkdownCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const match = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  if (match && typeof match[1] === 'string') {
    return match[1].trim();
  }
  return trimmed;
}

function extractMessageContent(payload: Record<string, unknown>): string | null {
  const choices = payload.choices;
  if (!Array.isArray(choices) || choices.length === 0) {
    return null;
  }

  const firstChoice = choices[0];
  if (!isRecord(firstChoice) || !isRecord(firstChoice.message)) {
    return null;
  }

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

  return null;
}

function buildUserInstruction(request: VisionModelRequest): string {
  return [
    'Return ONLY a strict JSON object matching this exact schema (no markdown fences, no extra prose):',
    '{"readable":boolean,"unreadableIndices"?:number[],"items":[{"index":number,"expected":string,"recognized":string,"isCorrect":boolean,"note"?:string}],"handwriting"?:{"clarity"?:number,"neatness"?:number,"alignment"?:number,"overallGrade"?:"A"|"B"|"C"|"D"},"comment"?:string}',
    `mode: ${request.mode}`,
    `locale: ${request.locale}`,
    `referencePayload: ${JSON.stringify(request.referencePayload)}`,
  ].join('\n');
}

export class DashScopeVisionGateway implements VisionModelGateway {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly model: string;
  private readonly fetchFn: typeof fetch;
  private readonly timeoutMs: number;

  constructor(options: DashScopeVisionGatewayOptions) {
    const trimmedKey = options.apiKey.trim();
    if (trimmedKey.length === 0) {
      throw new ApiError('DashScope Vision API key is required', 500, 'VLM_CONFIG_ERROR');
    }

    this.apiKey = trimmedKey;
    this.baseUrl = (options.baseUrl ?? DEFAULT_DASHSCOPE_BASE_URL).replace(/\/+$/, '');
    this.model = options.model ?? DEFAULT_DASHSCOPE_VLM_MODEL;
    this.fetchFn = options.fetchFn ?? fetch;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  async grade(request: VisionModelRequest): Promise<VisionModelResponse> {
    const url = `${this.baseUrl}${CHAT_COMPLETIONS_PATH}`;
    const userContent: Array<Record<string, unknown>> = [
      {
        type: 'text',
        text: buildUserInstruction(request),
      },
      ...request.imageUrls.map((imageUrl) => ({
        type: 'image_url',
        image_url: { url: imageUrl },
      })),
    ];

    const body = {
      model: this.model,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: request.systemPrompt },
        { role: 'user', content: userContent },
      ],
    };

    let response: Response;
    try {
      response = await this.fetchFn(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      if (isTimeoutError(error)) {
        throw new ApiError('DashScope Vision request timed out', 504, 'VLM_TIMEOUT');
      }
      throw new ApiError('DashScope Vision provider request failed', 502, 'VLM_PROVIDER_ERROR');
    }

    if (!response.ok) {
      throw new ApiError(
        `DashScope Vision request failed with status ${response.status}`,
        502,
        'VLM_PROVIDER_ERROR',
      );
    }

    let rawEnvelope: unknown;
    try {
      rawEnvelope = await response.json();
    } catch {
      throw new ApiError('DashScope Vision returned invalid JSON', 502, 'VLM_INVALID_RESPONSE');
    }

    if (!isRecord(rawEnvelope)) {
      throw new ApiError(
        'DashScope Vision returned malformed payload',
        502,
        'VLM_INVALID_RESPONSE',
      );
    }

    const messageContent = extractMessageContent(rawEnvelope);
    if (messageContent === null) {
      throw new ApiError(
        'DashScope Vision response missing message content',
        502,
        'VLM_INVALID_RESPONSE',
      );
    }

    const cleanedContent = stripMarkdownCodeFences(messageContent);
    let parsedContent: unknown;
    try {
      parsedContent = JSON.parse(cleanedContent);
    } catch {
      throw new ApiError(
        'DashScope Vision content is not valid JSON',
        502,
        'VLM_INVALID_RESPONSE',
      );
    }

    const validation = visionModelResponseSchema.safeParse(parsedContent);
    if (!validation.success) {
      throw new ApiError(
        'DashScope Vision response failed schema validation',
        502,
        'VLM_INVALID_RESPONSE',
      );
    }

    return {
      readable: validation.data.readable,
      ...(validation.data.unreadableIndices !== undefined
        ? { unreadableIndices: validation.data.unreadableIndices }
        : {}),
      items: validation.data.items ?? [],
      ...(validation.data.handwriting !== undefined
        ? { handwriting: validation.data.handwriting }
        : {}),
      ...(validation.data.comment !== undefined ? { comment: validation.data.comment } : {}),
      rawModelResponse: parsedContent as Record<string, unknown>,
    };
  }
}
