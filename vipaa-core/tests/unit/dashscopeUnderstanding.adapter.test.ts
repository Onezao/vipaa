/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError } from '@topeetop/shared-core';
import {
  DEFAULT_DASHSCOPE_UNDERSTANDING_MODEL,
  DashScopeUnderstandingGateway,
} from '../../src/modules/grading/dashscopeUnderstanding.adapter.js';

const SECRET_KEY = 'sk-test-secret-understanding-key-12345';

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function buildUpstreamResponse(options: {
  text: string;
  usage?: Record<string, unknown>;
  extra?: Record<string, unknown>;
}): Record<string, unknown> {
  return {
    output: {
      choices: [
        {
          message: {
            content: [{ text: options.text }],
          },
        },
      ],
    },
    ...(options.usage !== undefined ? { usage: options.usage } : {}),
    request_id: 'req-understanding-1',
    ...(options.extra ?? {}),
  };
}

async function captureThrown(
  promise: Promise<unknown>,
): Promise<unknown> {
  try {
    await promise;
    return undefined;
  } catch (error) {
    return error;
  }
}

describe('DashScopeUnderstandingGateway', () => {
  it('defaults to the qwen-audio-3.1-understanding model', () => {
    expect(DEFAULT_DASHSCOPE_UNDERSTANDING_MODEL).toBe('qwen-audio-3.1-understanding');
  });

  it('throws ASR_CONFIG_ERROR when apiKey is blank', () => {
    let caught: unknown;
    try {
      new DashScopeUnderstandingGateway({ apiKey: '   ' });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ApiError);
    expect(caught).toMatchObject({ statusCode: 500, errorCode: 'ASR_CONFIG_ERROR' });
  });

  it('sends exact multimodal-generation request contract and parses fenced JSON', async () => {
    let capturedUrl = '';
    let capturedInit: RequestInit | undefined;
    const modelText =
      '```json\n{"transcription":"床前明月光，疑是地上霜。","errors":[{"expected":"光","actual":"广"}],"pinyin":{"床":"chuang"},"score":12}\n```';
    const upstream = buildUpstreamResponse({
      text: modelText,
      usage: {
        input_tokens: 420,
        output_tokens: 88,
        input_tokens_details: { audio_tokens: 175 },
      },
    });

    const mockFetch: typeof fetch = async (input, init) => {
      capturedUrl = String(input);
      capturedInit = init;
      return jsonResponse(upstream);
    };

    const gateway = new DashScopeUnderstandingGateway({
      apiKey: SECRET_KEY,
      fetchFn: mockFetch,
    });

    const result = await gateway.transcribe({
      audioUrl: 'https://bucket.example.com/recite/a.ogg?X-Amz-Signature=secret',
      format: 'ogg',
      prompt: 'PROMPT WITH REFERENCE',
      language: 'zh',
    });

    expect(capturedUrl).toBe(
      'https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation',
    );
    expect(capturedInit?.method).toBe('POST');
    const headers = capturedInit?.headers as Record<string, string>;
    expect(headers.Authorization).toBe(`Bearer ${SECRET_KEY}`);
    expect(headers['Content-Type']).toBe('application/json');
    expect(headers['X-DashScope-SSE']).toBe('disable');
    expect(capturedInit?.signal).toBeInstanceOf(AbortSignal);

    const sentBody = JSON.parse(String(capturedInit?.body ?? '')) as Record<string, unknown>;
    expect(Object.keys(sentBody).sort()).toEqual(['input', 'model']);
    expect(sentBody.model).toBe(DEFAULT_DASHSCOPE_UNDERSTANDING_MODEL);
    expect('instruction' in sentBody).toBe(false);
    expect('parameters' in sentBody).toBe(false);

    const input = sentBody.input as {
      messages: Array<{ role: string; content: unknown[] }>;
    };
    expect(input.messages).toHaveLength(1);
    expect(input.messages[0]?.role).toBe('user');
    expect(input.messages[0]?.content).toEqual([
      { type: 'text', text: 'PROMPT WITH REFERENCE' },
      {
        type: 'input_audio',
        input_audio: {
          data: 'https://bucket.example.com/recite/a.ogg?X-Amz-Signature=secret',
          format: 'ogg',
        },
      },
    ]);

    expect(result.transcript).toBe('床前明月光，疑是地上霜。');
    expect(result.rawModelText).toBe(modelText);
    expect(result.inputTokens).toBe(420);
    expect(result.outputTokens).toBe(88);
    expect(result.inputAudioTokens).toBe(175);
    expect(result.model).toBe(DEFAULT_DASHSCOPE_UNDERSTANDING_MODEL);
    expect(result.rawModelResponse).toEqual(upstream);
    // Extra passthrough fields are preserved for trace but never used as transcript.
    expect(result.rawModelText).toContain('"errors"');
    expect(result.rawModelText).toContain('"score":12');
  });

  it('honors custom baseUrl (trimming trailing slash) and model', async () => {
    let capturedUrl = '';
    let capturedBody: Record<string, unknown> = {};
    const gateway = new DashScopeUnderstandingGateway({
      apiKey: SECRET_KEY,
      baseUrl: 'https://custom.dashscope.example.com/',
      model: 'qwen-audio-custom',
      fetchFn: async (input, init) => {
        capturedUrl = String(input);
        capturedBody = JSON.parse(String(init?.body ?? '')) as Record<string, unknown>;
        return jsonResponse(
          buildUpstreamResponse({
            text: '{"transcription":"ok"}',
            usage: { input_tokens: 1, output_tokens: 2 },
          }),
        );
      },
    });

    const result = await gateway.transcribe({
      audioUrl: 'https://example.com/a.mp3',
      format: 'mp3',
      prompt: 'p',
      language: 'en',
    });

    expect(capturedUrl).toBe(
      'https://custom.dashscope.example.com/api/v1/services/aigc/multimodal-generation/generation',
    );
    expect(capturedBody.model).toBe('qwen-audio-custom');
    expect(result.model).toBe('qwen-audio-custom');
    expect(result.transcript).toBe('ok');
  });

  it('parses plain code fences and surrounding whitespace', async () => {
    const gateway = new DashScopeUnderstandingGateway({
      apiKey: SECRET_KEY,
      fetchFn: async () =>
        jsonResponse(
          buildUpstreamResponse({
            text: '\n  ```\n  {"transcription":"plain fence"}  \n```  \n',
          }),
        ),
    });

    const result = await gateway.transcribe({
      audioUrl: 'https://example.com/a.wav',
      format: 'wav',
      prompt: 'p',
      language: 'zh',
    });
    expect(result.transcript).toBe('plain fence');
    expect(result.inputTokens).toBe(0);
    expect(result.outputTokens).toBe(0);
    expect(result.inputAudioTokens).toBeUndefined();
  });

  it('maps token usage safely and ignores invalid or non-finite numbers', async () => {
    const gateway = new DashScopeUnderstandingGateway({
      apiKey: SECRET_KEY,
      fetchFn: async () =>
        jsonResponse(
          buildUpstreamResponse({
            text: '{"transcription":"usage"}',
            usage: {
              input_tokens: -5,
              output_tokens: 'oops',
              input_tokens_details: { audio_tokens: Number.POSITIVE_INFINITY },
            },
          }),
        ),
    });

    const result = await gateway.transcribe({
      audioUrl: 'https://example.com/a.ogg',
      format: 'ogg',
      prompt: 'p',
      language: 'zh',
    });
    expect(result.inputTokens).toBe(0);
    expect(result.outputTokens).toBe(0);
    expect(result.inputAudioTokens).toBeUndefined();
  });

  it('throws ASR_TRANSCRIPT_INVALID for missing content, invalid JSON, and schema violations', async () => {
    const cases: Array<() => Response> = [
      () => jsonResponse(buildUpstreamResponse({ text: 'not json at all' })),
      () => jsonResponse(buildUpstreamResponse({ text: '{"text":"missing"}' })),
      () => jsonResponse(buildUpstreamResponse({ text: '{"transcription":123}' })),
      () =>
        jsonResponse({
          output: { choices: [{ message: { content: [{ text: 42 }] } }] },
        }),
      () => jsonResponse({ output: { choices: [] } }),
      () => jsonResponse({}),
      () => new Response('<html>bad gateway</html>', { status: 200 }),
      () =>
        new Response(JSON.stringify({ output: { choices: [{ message: { content: [] } }] } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
    ];

    for (const makeResponse of cases) {
      const gateway = new DashScopeUnderstandingGateway({
        apiKey: SECRET_KEY,
        fetchFn: async () => makeResponse(),
      });
      const error = await captureThrown(
        gateway.transcribe({
          audioUrl: 'https://example.com/a.m4a',
          format: 'mp4',
          prompt: 'p',
          language: 'zh',
        }),
      );
      expect(error).toBeInstanceOf(ApiError);
      expect(error).toMatchObject({
        statusCode: 502,
        errorCode: 'ASR_TRANSCRIPT_INVALID',
      });
    }
  });

  it('retries once and succeeds after a timeout or 429', async () => {
    const successPayload = buildUpstreamResponse({
      text: '{"transcription":"retried ok"}',
      usage: { input_tokens: 10, output_tokens: 5 },
    });

    let timeoutAttempts = 0;
    const timeoutThenSuccess = new DashScopeUnderstandingGateway({
      apiKey: SECRET_KEY,
      timeoutMs: 10,
      retryDelayMs: 0,
      fetchFn: async (_input, init) => {
        timeoutAttempts += 1;
        if (timeoutAttempts === 1) {
          return new Promise<Response>((_resolve, reject) => {
            const signal = init?.signal;
            if (signal) {
              signal.addEventListener('abort', () => {
                const abortError = new Error('aborted');
                abortError.name = 'AbortError';
                reject(abortError);
              });
            }
          });
        }
        return jsonResponse(successPayload);
      },
    });
    const timeoutResult = await timeoutThenSuccess.transcribe({
      audioUrl: 'https://example.com/a.m4a',
      format: 'mp4',
      prompt: 'p',
      language: 'zh',
    });
    expect(timeoutAttempts).toBe(2);
    expect(timeoutResult.transcript).toBe('retried ok');

    let rateLimitedAttempts = 0;
    const cancelMock = jest.fn(async () => undefined);
    const gateway429ThenSuccess = new DashScopeUnderstandingGateway({
      apiKey: SECRET_KEY,
      retryDelayMs: 0,
      fetchFn: async () => {
        rateLimitedAttempts += 1;
        if (rateLimitedAttempts === 1) {
          return {
            ok: false,
            status: 429,
            body: { cancel: cancelMock },
            json: async () => ({}),
          } as unknown as Response;
        }
        return jsonResponse(successPayload);
      },
    });
    const rateLimitedResult = await gateway429ThenSuccess.transcribe({
      audioUrl: 'https://example.com/a.m4a',
      format: 'mp4',
      prompt: 'p',
      language: 'zh',
    });
    expect(rateLimitedAttempts).toBe(2);
    expect(cancelMock).toHaveBeenCalledTimes(1);
    expect(rateLimitedResult.transcript).toBe('retried ok');

    let serverErrorAttempts = 0;
    const gateway503ThenSuccess = new DashScopeUnderstandingGateway({
      apiKey: SECRET_KEY,
      retryDelayMs: 0,
      fetchFn: async () => {
        serverErrorAttempts += 1;
        if (serverErrorAttempts === 1) {
          return new Response('upstream failure', { status: 503 });
        }
        return jsonResponse(successPayload);
      },
    });
    const serverErrorResult = await gateway503ThenSuccess.transcribe({
      audioUrl: 'https://example.com/a.m4a',
      format: 'mp4',
      prompt: 'p',
      language: 'zh',
    });
    expect(serverErrorAttempts).toBe(2);
    expect(serverErrorResult.transcript).toBe('retried ok');
  });

  it('maps exhausted 5xx responses to ASR_UPSTREAM_ERROR after one retry', async () => {
    for (const status of [500, 502, 503]) {
      const fetchFn = jest.fn(
        async () => new Response('upstream failure', { status }),
      );
      const gateway = new DashScopeUnderstandingGateway({
        apiKey: SECRET_KEY,
        retryDelayMs: 0,
        fetchFn: fetchFn as unknown as typeof fetch,
      });
      const error = await captureThrown(
        gateway.transcribe({
          audioUrl: 'https://example.com/a.m4a',
          format: 'mp4',
          prompt: 'p',
          language: 'zh',
        }),
      );
      expect(error).toBeInstanceOf(ApiError);
      expect(error).toMatchObject({
        statusCode: 502,
        errorCode: 'ASR_UPSTREAM_ERROR',
      });
      expect(fetchFn).toHaveBeenCalledTimes(2);
    }
  });

  it('maps exhausted 429 responses to ASR_UPSTREAM_TIMEOUT after one retry', async () => {
    const fetchFn = jest.fn(async () => new Response('rate limited', { status: 429 }));
    const gateway = new DashScopeUnderstandingGateway({
      apiKey: SECRET_KEY,
      retryDelayMs: 0,
      fetchFn: fetchFn as unknown as typeof fetch,
    });
    const error = await captureThrown(
      gateway.transcribe({
        audioUrl: 'https://example.com/a.m4a',
        format: 'mp4',
        prompt: 'p',
        language: 'zh',
      }),
    );
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      statusCode: 504,
      errorCode: 'ASR_UPSTREAM_TIMEOUT',
    });
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('does not retry non-429 4xx responses', async () => {
    for (const status of [400, 401, 403, 404]) {
      const fetchFn = jest.fn(async () => new Response('bad request', { status }));
      const gateway = new DashScopeUnderstandingGateway({
        apiKey: SECRET_KEY,
        retryDelayMs: 0,
        fetchFn: fetchFn as unknown as typeof fetch,
      });
      const error = await captureThrown(
        gateway.transcribe({
          audioUrl: 'https://example.com/a.m4a',
          format: 'mp4',
          prompt: 'p',
          language: 'zh',
        }),
      );
      expect(error).toBeInstanceOf(ApiError);
      expect(error).toMatchObject({
        statusCode: 502,
        errorCode: 'ASR_UPSTREAM_ERROR',
      });
      expect(fetchFn).toHaveBeenCalledTimes(1);
    }
  });

  it('maps network failures to ASR_UPSTREAM_ERROR after one retry', async () => {
    const fetchFn = jest.fn(async () => {
      throw new TypeError('fetch failed');
    });
    const gateway = new DashScopeUnderstandingGateway({
      apiKey: SECRET_KEY,
      retryDelayMs: 0,
      fetchFn: fetchFn as unknown as typeof fetch,
    });
    const error = await captureThrown(
      gateway.transcribe({
        audioUrl: 'https://example.com/a.m4a',
        format: 'mp4',
        prompt: 'p',
        language: 'zh',
      }),
    );
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      statusCode: 502,
      errorCode: 'ASR_UPSTREAM_ERROR',
    });
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('maps exhausted abort/timeout to 504 ASR_UPSTREAM_TIMEOUT after one retry', async () => {
    const fetchFn = jest.fn(
      async (_input: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          const signal = init?.signal;
          if (signal) {
            signal.addEventListener('abort', () => {
              const abortError = new Error('aborted');
              abortError.name = 'AbortError';
              reject(abortError);
            });
          }
        }),
    );
    const gateway = new DashScopeUnderstandingGateway({
      apiKey: SECRET_KEY,
      timeoutMs: 10,
      retryDelayMs: 0,
      fetchFn,
    });
    const error = await captureThrown(
      gateway.transcribe({
        audioUrl: 'https://example.com/a.m4a',
        format: 'mp4',
        prompt: 'p',
        language: 'zh',
      }),
    );
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      statusCode: 504,
      errorCode: 'ASR_UPSTREAM_TIMEOUT',
    });
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('does not log audio URLs, prompts, or API keys', async () => {
    const spies = [
      jest.spyOn(console, 'log').mockImplementation(() => undefined),
      jest.spyOn(console, 'warn').mockImplementation(() => undefined),
      jest.spyOn(console, 'error').mockImplementation(() => undefined),
      jest.spyOn(console, 'info').mockImplementation(() => undefined),
    ];
    try {
      const gateway = new DashScopeUnderstandingGateway({
        apiKey: SECRET_KEY,
        fetchFn: async () =>
          jsonResponse(
            buildUpstreamResponse({
              text: '{"transcription":"ok"}',
              usage: { input_tokens: 1, output_tokens: 1 },
            }),
          ),
      });
      const audioUrl = 'https://private-bucket.example.com/recite/secret.m4a?token=topsecret';
      await gateway.transcribe({
        audioUrl,
        format: 'mp4',
        prompt: 'confidential prompt text',
        language: 'zh',
      });
      for (const spy of spies) {
        const logged = spy.mock.calls.flat().map((entry) => String(entry)).join(' ');
        expect(logged).not.toContain(audioUrl);
        expect(logged).not.toContain('topsecret');
        expect(logged).not.toContain(SECRET_KEY);
        expect(logged).not.toContain('confidential prompt text');
      }
    } finally {
      for (const spy of spies) {
        spy.mockRestore();
      }
    }
  });
});
