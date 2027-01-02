/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import {
  createMapSecretResolver,
  type HttpFetcher,
  type HttpRequestInit,
} from '../../src/adapters/types.js';
import { WebhookDispatcherService } from '../../src/services/WebhookDispatcherService.js';
import type { WebhookCompletedPayload } from '../../src/types/index.js';
import { verifyWebhookSignature } from '../../src/utils/signature.utils.js';

describe('WebhookDispatcherService', () => {
  const payload: WebhookCompletedPayload = {
    job_id: 'job123456789',
    business_ref: 'vipaa:step:abc123',
    status: 'SUCCEEDED',
    asset_id: 'ast987654321',
    content_hash: 'a'.repeat(64),
    audio_url: `https://img.topee.top/audio/shared/${'a'.repeat(64)}_v1.mp3`,
    usage: {
      provider: 'DASHSCOPE',
      is_cache_hit: false,
      audio_duration_sec: 4.8,
      input_char_count: 16,
      input_tokens: 30,
      output_tokens: 140,
    },
    completed_at: '2027-01-02T16:00:00.000Z',
  };

  it('sends signed X-MediaHub-* headers verifiable by verifyWebhookSignature on first attempt', async () => {
    const calls: { url: string; init: HttpRequestInit }[] = [];
    const httpFetcher: HttpFetcher = async (url, init) => {
      calls.push({ url, init });
      return {
        status: 200,
        ok: true,
        text: async () => 'ok',
        json: async () => ({ ok: true }),
      };
    };

    const sleepSpy = jest.fn().mockResolvedValue(undefined);
    const dispatcher = new WebhookDispatcherService({
      secretResolver: createMapSecretResolver({ vipaa_prod_v2: 'super-secret-hmac-key' }),
      httpFetcher,
      sleep: sleepSpy,
      nowSec: () => 1798900000,
    });

    const result = await dispatcher.dispatch({
      callbackUrl: 'https://api.vipaa.topee.top/callbacks/media-hub',
      secretRef: 'vipaa_prod_v2',
      event: 'tts.job.completed',
      jobId: 'job123456789',
      payload,
    });

    expect(result).toEqual({ delivered: true, attempts: 1, lastStatusCode: 200 });
    expect(sleepSpy).not.toHaveBeenCalled();
    expect(calls).toHaveLength(1);

    const headers = calls[0]?.init.headers ?? {};
    expect(calls[0]?.init.redirect).toBe('error');
    expect(headers['X-MediaHub-Event']).toBe('tts.job.completed');
    expect(headers['X-MediaHub-Job-Id']).toBe('job123456789');
    expect(headers['X-MediaHub-Timestamp']).toBe('1798900000');
    expect(
      verifyWebhookSignature({
        secrets: ['super-secret-hmac-key'],
        timestampSec: Number(headers['X-MediaHub-Timestamp']),
        rawBody: calls[0]?.init.body ?? '',
        signatureHeader: headers['X-MediaHub-Signature'] ?? '',
        nowSec: 1798900005,
      }),
    ).toBe(true);
  });

  it('rejects 3xx redirect responses and always enforces redirect=error to block SSRF redirects', async () => {
    const calls: HttpRequestInit[] = [];
    const httpFetcher: HttpFetcher = async (_url, init) => {
      calls.push(init);
      return {
        status: 302,
        ok: false,
        text: async () => 'Found',
        json: async () => ({}),
      };
    };

    const dispatcher = new WebhookDispatcherService({
      secretResolver: createMapSecretResolver({ vipaa_prod_v2: 'secret-key' }),
      httpFetcher,
      sleep: jest.fn().mockResolvedValue(undefined),
      nowSec: () => 1798900000,
    });

    const result = await dispatcher.dispatch({
      callbackUrl: 'https://api.vipaa.topee.top/callbacks/media-hub',
      secretRef: 'vipaa_prod_v2',
      event: 'tts.job.completed',
      jobId: 'job123456789',
      payload,
    });

    expect(result).toEqual({ delivered: false, attempts: 3, lastStatusCode: 302 });
    expect(calls).toHaveLength(3);
    expect(calls.every((init) => init.redirect === 'error')).toBe(true);
  });

  it('retries up to 3 attempts with exponential backoff delays (1s / 4s) and handles transient failure then success', async () => {
    let attempt = 0;
    const httpFetcher: HttpFetcher = async () => {
      attempt += 1;
      if (attempt === 1) {
        throw new Error('ECONNRESET');
      }
      if (attempt === 2) {
        return {
          status: 502,
          ok: false,
          text: async () => 'bad gateway',
          json: async () => ({}),
        };
      }
      return {
        status: 204,
        ok: true,
        text: async () => '',
        json: async () => ({}),
      };
    };

    const sleepSpy = jest.fn().mockResolvedValue(undefined);
    const dispatcher = new WebhookDispatcherService({
      secretResolver: createMapSecretResolver({ vipaa_prod_v2: 'secret-key' }),
      httpFetcher,
      sleep: sleepSpy,
      nowSec: () => 1798900000,
    });

    const result = await dispatcher.dispatch({
      callbackUrl: 'https://api.vipaa.topee.top/callbacks/media-hub',
      secretRef: 'vipaa_prod_v2',
      event: 'tts.job.completed',
      jobId: 'job123456789',
      payload,
    });

    expect(result).toEqual({ delivered: true, attempts: 3, lastStatusCode: 204 });
    expect(sleepSpy.mock.calls).toEqual([[1_000], [4_000]]);
  });

  it('returns delivered=false after exhausting 3 attempts and returns attempts=0 when secret is missing', async () => {
    const httpFetcher: HttpFetcher = jest.fn().mockResolvedValue({
      status: 500,
      ok: false,
      text: async () => 'err',
      json: async () => ({}),
    });
    const sleepSpy = jest.fn().mockResolvedValue(undefined);

    const dispatcher = new WebhookDispatcherService({
      secretResolver: createMapSecretResolver({ vipaa_prod_v2: 'secret-key' }),
      httpFetcher,
      sleep: sleepSpy,
      nowSec: () => 1798900000,
    });

    const failedResult = await dispatcher.dispatch({
      callbackUrl: 'https://api.vipaa.topee.top/callbacks/media-hub',
      secretRef: 'vipaa_prod_v2',
      event: 'tts.job.completed',
      jobId: 'job123456789',
      payload,
    });
    expect(failedResult).toEqual({ delivered: false, attempts: 3, lastStatusCode: 500 });
    expect(sleepSpy.mock.calls).toEqual([[1_000], [4_000]]);

    const missingSecretResult = await dispatcher.dispatch({
      callbackUrl: 'https://api.vipaa.topee.top/callbacks/media-hub',
      secretRef: 'unknown_ref',
      event: 'tts.job.completed',
      jobId: 'job123456789',
      payload,
    });
    expect(missingSecretResult).toEqual({ delivered: false, attempts: 0 });
  });
});
