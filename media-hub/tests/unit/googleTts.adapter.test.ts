/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { createVerify, generateKeyPairSync } from 'node:crypto';
import { ApiError } from '@topeetop/shared-core';
import {
  DEFAULT_GOOGLE_OAUTH_TOKEN_URL,
  DEFAULT_GOOGLE_TTS_SYNTHESIZE_URL,
  GoogleTtsAdapter,
} from '../../src/adapters/googleTts.adapter.js';
import type { HttpFetcher, HttpRequestInit } from '../../src/adapters/types.js';

function createValidMp3Sample(): Buffer {
  const frame = Buffer.alloc(192, 0xaa);
  frame[0] = 0xff;
  frame[1] = 0xf3;
  frame[2] = (8 << 4) | (1 << 2);
  frame[3] = 3 << 6;
  return frame;
}

describe('GoogleTtsAdapter', () => {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

  it('synthesizes English audio via API key using empirical SSML, MP3 24kHz, and strictly omits token counts', async () => {
    const sampleMp3 = createValidMp3Sample();
    const calls: { url: string; init: HttpRequestInit }[] = [];

    const httpFetcher: HttpFetcher = async (url, init) => {
      calls.push({ url, init });
      return {
        status: 200,
        ok: true,
        text: async () => '',
        json: async () => ({ audioContent: sampleMp3.toString('base64') }),
      };
    };

    const adapter = new GoogleTtsAdapter({
      apiKey: 'AIzaTestKey123',
      httpFetcher,
    });

    const result = await adapter.synthesize({
      text: 'watch',
      locale: 'en-US',
      voiceCode: 'EN_FEMALE_STANDARD',
      providerModel: 'google-tts-v1beta1',
      providerVoice: 'en-US-Neural2-C',
    });

    expect(adapter.provider).toBe('GOOGLE');
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(DEFAULT_GOOGLE_TTS_SYNTHESIZE_URL);
    expect(calls[0]?.init.headers?.['X-Goog-Api-Key']).toBe('AIzaTestKey123');

    const sentBody = JSON.parse(calls[0]?.init.body ?? '{}') as {
      input: { ssml: string };
      voice: { languageCode: string; name: string };
      audioConfig: { audioEncoding: string; sampleRateHertz: number };
    };
    expect(sentBody.input.ssml).toBe(
      '<speak><break time="20ms"/><prosody rate="85%">watch.</prosody><break time="150ms"/></speak>',
    );
    expect(sentBody.voice).toEqual({
      languageCode: 'en-US',
      name: 'en-US-Neural2-C',
    });
    expect(sentBody.audioConfig).toEqual({
      audioEncoding: 'MP3',
      sampleRateHertz: 24000,
    });

    expect(result.audioBuffer.equals(sampleMp3)).toBe(true);
    expect(result.charCount).toBe(5);
    expect(result.estimatedCostFen).toBeGreaterThanOrEqual(1);
    // CRITICAL: Google TTS must omit inputTokens and outputTokens
    expect('inputTokens' in result).toBe(false);
    expect('outputTokens' in result).toBe(false);
    expect(result.inputTokens).toBeUndefined();
    expect(result.outputTokens).toBeUndefined();
  });

  it('self-signs RS256 JWT for GCP service account, caches OAuth2 token until 60s before expiry, then refreshes', async () => {
    const sampleMp3 = createValidMp3Sample();
    let nowMs = 1_800_000_000_000;
    let tokenFetchCount = 0;
    const seenAssertions: string[] = [];
    const seenAuthHeaders: string[] = [];

    const httpFetcher: HttpFetcher = async (url, init) => {
      if (url === DEFAULT_GOOGLE_OAUTH_TOKEN_URL) {
        tokenFetchCount += 1;
        const params = new URLSearchParams(init.body ?? '');
        const assertion = params.get('assertion') ?? '';
        seenAssertions.push(assertion);
        return {
          status: 200,
          ok: true,
          text: async () => '',
          json: async () => ({
            access_token: `ya29.token-${tokenFetchCount}`,
            expires_in: 3600,
            token_type: 'Bearer',
          }),
        };
      }

      seenAuthHeaders.push(init.headers?.Authorization ?? '');
      return {
        status: 200,
        ok: true,
        text: async () => '',
        json: async () => ({ audioContent: sampleMp3.toString('base64') }),
      };
    };

    const saJsonBase64 = Buffer.from(
      JSON.stringify({
        client_email: 'media-hub@topee-prod.iam.gserviceaccount.com',
        private_key: privateKey,
      }),
      'utf8',
    ).toString('base64');

    const adapter = new GoogleTtsAdapter({
      serviceAccountJson: saJsonBase64,
      httpFetcher,
      nowMs: () => nowMs,
    });

    const input = {
      text: 'Hello world!',
      locale: 'en-US',
      voiceCode: 'EN_FEMALE_STANDARD',
      providerModel: 'google-tts-v1beta1',
      providerVoice: 'en-US-Neural2-C',
    };

    // Call 1: fetches OAuth2 token
    await adapter.synthesize(input);
    expect(tokenFetchCount).toBe(1);
    expect(seenAuthHeaders[0]).toBe('Bearer ya29.token-1');

    // Verify RS256 signature on self-signed JWT using matching RSA public key
    const jwtParts = (seenAssertions[0] ?? '').split('.');
    expect(jwtParts).toHaveLength(3);
    const verifier = createVerify('RSA-SHA256');
    verifier.update(`${jwtParts[0]}.${jwtParts[1]}`, 'utf8');
    verifier.end();
    expect(verifier.verify(publicKey, Buffer.from(jwtParts[2]!, 'base64url'))).toBe(true);

    // Call 2: 3539s later (still 1s before the 60s safety refresh window) -> uses cached token
    nowMs += 3539 * 1000;
    await adapter.synthesize(input);
    expect(tokenFetchCount).toBe(1);
    expect(seenAuthHeaders[1]).toBe('Bearer ya29.token-1');

    // Call 3: 1s later (exactly at expires_in - 60s = 3540s) -> refreshes token
    nowMs += 1000;
    await adapter.synthesize(input);
    expect(tokenFetchCount).toBe(2);
    expect(seenAuthHeaders[2]).toBe('Bearer ya29.token-2');
  });

  it('rejects missing credentials and upstream HTTP errors with ApiError', async () => {
    expect(() => new GoogleTtsAdapter({})).toThrow(ApiError);

    const adapter = new GoogleTtsAdapter({
      apiKey: 'AIzaTestKey',
      httpFetcher: async () => ({
        status: 503,
        ok: false,
        text: async () => 'unavailable',
        json: async () => ({}),
      }),
    });

    await expect(
      adapter.synthesize({
        text: 'apple',
        locale: 'en-US',
        voiceCode: 'EN_FEMALE_STANDARD',
        providerModel: 'google-tts-v1beta1',
        providerVoice: 'en-US-Neural2-C',
      }),
    ).rejects.toMatchObject({
      statusCode: 502,
      errorCode: 'TTS_PROVIDER_ERROR',
    });
  });
});
