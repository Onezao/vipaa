/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { STUB_AI_URL } from './env';
import { requestJson, type ApiResponse } from './api';

export interface CapturedHttpRequest {
  method: string;
  path: string;
  body: unknown;
}

export interface CapturedS3Request {
  method: string;
  path: string;
  bucket?: string;
  key?: string;
  bytes?: number;
}

export interface CapturedTtsSession {
  taskId: string;
  actions: string[];
  texts: string[];
  mode: string;
}

export interface StubRequests {
  asr: CapturedHttpRequest[];
  vision: CapturedHttpRequest[];
  s3: CapturedS3Request[];
  tts: CapturedTtsSession[];
}

export type StubTtsMode = 'ok' | 'fail';

export interface StubAsrNextInput {
  transcript?: string;
  /** Legacy plain-ASR usage; accepted for backwards compatibility. */
  usageSeconds?: number;
  inputTokens?: number;
  outputTokens?: number;
  inputAudioTokens?: number;
  /** Extra top-level fields merged into the model JSON payload (trace only). */
  extraFields?: Record<string, unknown>;
  /** Override the raw model content text verbatim (e.g. invalid/fenced JSON). */
  rawText?: string;
  /** Simulate an upstream HTTP error status (400-599); request still captured. */
  upstreamStatus?: number;
}

export type StubVisionNextPayload = Record<string, unknown>;

export interface StubTtsNextInput {
  mode?: StubTtsMode;
  audioBytes?: number;
  errorCode?: string;
}

async function postControl(path: string, body: unknown): Promise<void> {
  const response: ApiResponse<unknown> = await requestJson<unknown>(
    'POST',
    `${STUB_AI_URL}${path}`,
    { body },
  );
  if (response.status !== 200) {
    throw new Error(
      `Stub control ${path} failed (status ${response.status}): ${JSON.stringify(response.body)}`,
    );
  }
}

export async function resetStub(): Promise<void> {
  await postControl('/__e2e/control/reset', {});
}

export async function setAsrNext(input: StubAsrNextInput): Promise<void> {
  await postControl('/__e2e/control/asr', input);
}

export async function setVisionNext(payload: StubVisionNextPayload): Promise<void> {
  await postControl('/__e2e/control/vision', payload);
}

export async function setTtsNext(input: StubTtsNextInput): Promise<void> {
  await postControl('/__e2e/control/tts', input);
}

export async function getStubRequests(): Promise<StubRequests> {
  const response = await requestJson<StubRequests>(
    'GET',
    `${STUB_AI_URL}/__e2e/requests`,
  );
  if (response.status !== 200) {
    throw new Error(
      `Stub requests query failed (status ${response.status}): ${JSON.stringify(response.body)}`,
    );
  }
  return response.body;
}
