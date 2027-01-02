/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError } from '@topeetop/shared-core';
import type { TtsProviderCode } from '../types/index.js';

export interface TtsProviderSynthesisInput {
  text: string;
  locale: string;
  voiceCode: string;
  providerModel: string;
  providerVoice: string;
  providerConfig?: Record<string, unknown>;
}

export interface TtsProviderSynthesisOutput {
  audioBuffer: Buffer;
  charCount: number;
  inputTokens?: number;
  outputTokens?: number;
  estimatedCostFen: number;
}

export interface TtsProviderAdapter {
  readonly provider: TtsProviderCode;
  synthesize(input: TtsProviderSynthesisInput): Promise<TtsProviderSynthesisOutput>;
}

export interface AudioStorageUploadInput {
  storageKey: string;
  body: Buffer;
  contentType?: string;
  cacheControl?: string;
}

export interface AudioStorageUploadResult {
  storageKey: string;
  publicUrl: string;
}

export interface AudioStorageUploader {
  upload(input: AudioStorageUploadInput): Promise<AudioStorageUploadResult>;
}

export interface MediaTaskEnqueueInput {
  jobId: string;
  contentHash: string;
  locale: string;
  voiceCode: string;
  text: string;
}

export interface MediaTaskEnqueueResult {
  taskId?: string;
}

export interface MediaTaskEnqueuer {
  enqueueTtsJob(input: MediaTaskEnqueueInput): Promise<MediaTaskEnqueueResult | void>;
}

export interface SecretResolver {
  resolveSecret(secretRef: string): Promise<string | null> | string | null;
}

export interface HttpRequestInit {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  redirect?: 'follow' | 'error' | 'manual';
}

export interface HttpResponseLike {
  status: number;
  ok: boolean;
  text(): Promise<string>;
  json(): Promise<unknown>;
}

export type HttpFetcher = (
  url: string,
  init: HttpRequestInit,
) => Promise<HttpResponseLike>;

export function createMapSecretResolver(secrets: Record<string, string>): SecretResolver {
  const entries = new Map<string, string>();
  for (const [key, value] of Object.entries(secrets)) {
    const trimmedKey = key.trim();
    const trimmedValue = value.trim();
    if (trimmedKey.length > 0 && trimmedValue.length > 0) {
      entries.set(trimmedKey, trimmedValue);
    }
  }

  return {
    resolveSecret(secretRef: string): string | null {
      const trimmed = secretRef.trim();
      if (!trimmed) {
        return null;
      }
      return entries.get(trimmed) ?? null;
    },
  };
}

export async function defaultHttpFetcher(
  url: string,
  init: HttpRequestInit,
): Promise<HttpResponseLike> {
  const timeoutMs = init.timeoutMs ?? 30_000;
  const controller = new AbortController();
  const timeoutHandle = setTimeout(() => {
    controller.abort();
  }, timeoutMs);

  try {
    const response = await fetch(url, {
      method: init.method,
      headers: init.headers,
      body: init.body,
      ...(init.redirect ? { redirect: init.redirect } : {}),
      signal: controller.signal,
    });

    return {
      status: response.status,
      ok: response.ok,
      text: () => response.text(),
      json: () => response.json(),
    };
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      throw new ApiError('Upstream HTTP request timed out', 504, 'HTTP_REQUEST_TIMEOUT');
    }
    throw new ApiError('Upstream HTTP request failed', 502, 'HTTP_REQUEST_FAILED');
  } finally {
    clearTimeout(timeoutHandle);
  }
}
