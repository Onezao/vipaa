/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError } from '@topeetop/shared-core';
import {
  DEFAULT_DASHSCOPE_ASR_MODEL,
  DEFAULT_DASHSCOPE_BASE_URL,
  DashScopeAsrGateway,
} from '../../src/modules/grading/dashscopeAsr.adapter.js';

describe('DashScopeAsrGateway', () => {
  const secretKey = 'sk-test-secret-asr-key-12345';

  it('sends only audioUrl and language without any reference text and parses response', async () => {
    let capturedUrl = '';
    let capturedInit: RequestInit | undefined;

    const mockFetch: typeof fetch = async (input, init) => {
      capturedUrl = String(input);
      capturedInit = init;
      return new Response(
        JSON.stringify({
          output: {
            choices: [
              {
                message: {
                  content: [{ text: 'hello world' }],
                },
              },
            ],
          },
          usage: {
            seconds: 12.345,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const gateway = new DashScopeAsrGateway({
      apiKey: secretKey,
      fetchFn: mockFetch,
    });

    const result = await gateway.transcribe({
      audioUrl: 'https://cdn.example.com/audio.mp3',
      language: 'en',
    });

    expect(result.transcript).toBe('hello world');
    expect(result.usageSeconds).toBe(12.35);
    expect(result.rawModelResponse).toBeDefined();

    expect(capturedUrl).toBe(
      `${DEFAULT_DASHSCOPE_BASE_URL}/api/v1/services/aigc/multimodal-generation/generation`,
    );
    const headers = capturedInit?.headers as Record<string, string>;
    expect(headers.Authorization).toBe(`Bearer ${secretKey}`);
    expect(headers['Content-Type']).toBe('application/json');

    const sentBodyText = String(capturedInit?.body ?? '');
    expect(sentBodyText).not.toContain('reference_text');
    expect(sentBodyText).not.toContain('referenceText');
    expect(sentBodyText).not.toContain('prompt');

    const sentBody = JSON.parse(sentBodyText) as Record<string, unknown>;
    expect(sentBody.model).toBe(DEFAULT_DASHSCOPE_ASR_MODEL);
    expect(sentBody.input).toEqual({
      messages: [
        {
          role: 'user',
          content: [
            {
              type: 'input_audio',
              input_audio: { data: 'https://cdn.example.com/audio.mp3' },
            },
          ],
        },
      ],
    });
    expect(sentBody.parameters).toEqual({
      asr_options: {
        language: 'en',
        enable_itn: false,
      },
    });
  });

  it('supports string content and output.text fallback with audio_seconds/duration usage', async () => {
    const gateway1 = new DashScopeAsrGateway({
      apiKey: secretKey,
      baseUrl: 'https://custom.dashscope.local/',
      fetchFn: async () =>
        new Response(
          JSON.stringify({
            output: {
              choices: [{ message: { content: 'plain string transcript' } }],
            },
            usage: { audio_seconds: 5 },
          }),
          { status: 200 },
        ),
    });

    const result1 = await gateway1.transcribe({
      audioUrl: 'https://cdn.example.com/a.wav',
      language: 'zh',
    });
    expect(result1.transcript).toBe('plain string transcript');
    expect(result1.usageSeconds).toBe(5);

    const gateway2 = new DashScopeAsrGateway({
      apiKey: secretKey,
      fetchFn: async () =>
        new Response(
          JSON.stringify({
            output: { text: 'fallback output text' },
            usage: { duration: 8.2 },
          }),
          { status: 200 },
        ),
    });

    const result2 = await gateway2.transcribe({
      audioUrl: 'https://cdn.example.com/b.wav',
      language: 'zh',
    });
    expect(result2.transcript).toBe('fallback output text');
    expect(result2.usageSeconds).toBe(8.2);
  });

  it('throws ASR_PROVIDER_ERROR on non-2xx status without leaking apiKey', async () => {
    const gateway = new DashScopeAsrGateway({
      apiKey: secretKey,
      fetchFn: async () =>
        new Response(`unauthorized for ${secretKey}`, { status: 401 }),
    });

    try {
      await gateway.transcribe({
        audioUrl: 'https://cdn.example.com/audio.mp3',
        language: 'zh',
      });
      fail('Expected ApiError to be thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(ApiError);
      const apiError = error as ApiError;
      expect(apiError.errorCode).toBe('ASR_PROVIDER_ERROR');
      expect(apiError.message).not.toContain(secretKey);
    }
  });

  it('throws ASR_TIMEOUT when fetch aborts or times out', async () => {
    const gateway = new DashScopeAsrGateway({
      apiKey: secretKey,
      fetchFn: async () => {
        const error = new Error('The operation timed out');
        error.name = 'TimeoutError';
        throw error;
      },
    });

    await expect(
      gateway.transcribe({
        audioUrl: 'https://cdn.example.com/audio.mp3',
        language: 'zh',
      }),
    ).rejects.toMatchObject({
      errorCode: 'ASR_TIMEOUT',
    });
  });

  it('throws ASR_INVALID_RESPONSE on malformed response payload', async () => {
    const gateway = new DashScopeAsrGateway({
      apiKey: secretKey,
      fetchFn: async () =>
        new Response(JSON.stringify({ output: {} }), { status: 200 }),
    });

    await expect(
      gateway.transcribe({
        audioUrl: 'https://cdn.example.com/audio.mp3',
        language: 'zh',
      }),
    ).rejects.toMatchObject({
      errorCode: 'ASR_INVALID_RESPONSE',
    });
  });
});
