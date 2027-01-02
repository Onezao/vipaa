/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import {
  defaultHttpFetcher,
  type HttpFetcher,
  type SecretResolver,
} from '../adapters/types.js';
import type { WebhookEventType, WebhookPayload } from '../types/index.js';
import { signWebhookPayload } from '../utils/signature.utils.js';

export const DEFAULT_WEBHOOK_MAX_ATTEMPTS = 3;
export const DEFAULT_WEBHOOK_TIMEOUT_MS = 10_000;
export const DEFAULT_WEBHOOK_BACKOFF_DELAYS_MS: readonly number[] = [
  1_000,
  4_000,
  12_000,
];

export interface WebhookDispatcherServiceOptions {
  secretResolver: SecretResolver;
  httpFetcher?: HttpFetcher;
  maxAttempts?: number;
  backoffDelaysMs?: readonly number[];
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
  nowSec?: () => number;
}

export interface DispatchWebhookInput {
  callbackUrl: string;
  secretRef: string;
  event: WebhookEventType;
  jobId: string;
  payload: WebhookPayload;
}

export interface WebhookDispatchResult {
  delivered: boolean;
  attempts: number;
  lastStatusCode?: number;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export class WebhookDispatcherService {
  private readonly secretResolver: SecretResolver;
  private readonly httpFetcher: HttpFetcher;
  private readonly maxAttempts: number;
  private readonly backoffDelaysMs: readonly number[];
  private readonly timeoutMs: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly nowSec: () => number;

  constructor(options: WebhookDispatcherServiceOptions) {
    this.secretResolver = options.secretResolver;
    this.httpFetcher = options.httpFetcher ?? defaultHttpFetcher;
    this.maxAttempts = Math.max(
      1,
      Math.floor(options.maxAttempts ?? DEFAULT_WEBHOOK_MAX_ATTEMPTS),
    );
    this.backoffDelaysMs =
      options.backoffDelaysMs && options.backoffDelaysMs.length > 0
        ? options.backoffDelaysMs
        : DEFAULT_WEBHOOK_BACKOFF_DELAYS_MS;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_WEBHOOK_TIMEOUT_MS;
    this.sleep = options.sleep ?? defaultSleep;
    this.nowSec = options.nowSec ?? (() => Math.floor(Date.now() / 1000));
  }

  async dispatch(input: DispatchWebhookInput): Promise<WebhookDispatchResult> {
    const secret = await this.secretResolver.resolveSecret(input.secretRef);
    if (!secret || secret.trim().length === 0) {
      return {
        delivered: false,
        attempts: 0,
      };
    }

    const rawBody = JSON.stringify(input.payload);
    let lastStatusCode: number | undefined;

    for (let attempt = 1; attempt <= this.maxAttempts; attempt += 1) {
      if (attempt > 1) {
        const delayIndex = Math.min(
          attempt - 2,
          this.backoffDelaysMs.length - 1,
        );
        const delayMs = this.backoffDelaysMs[delayIndex] ?? 0;
        if (delayMs > 0) {
          await this.sleep(delayMs);
        }
      }

      const timestampSec = this.nowSec();
      const signature = signWebhookPayload(secret, timestampSec, rawBody);

      try {
        const response = await this.httpFetcher(input.callbackUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-MediaHub-Event': input.event,
            'X-MediaHub-Job-Id': input.jobId,
            'X-MediaHub-Timestamp': String(timestampSec),
            'X-MediaHub-Signature': signature,
          },
          body: rawBody,
          timeoutMs: this.timeoutMs,
          redirect: 'error',
        });

        lastStatusCode = response.status;
        if (response.status >= 200 && response.status < 300) {
          return {
            delivered: true,
            attempts: attempt,
            lastStatusCode: response.status,
          };
        }
      } catch {
        // Network error or timeout: retry until maxAttempts is exhausted.
      }
    }

    return {
      delivered: false,
      attempts: this.maxAttempts,
      ...(lastStatusCode !== undefined ? { lastStatusCode } : {}),
    };
  }
}
