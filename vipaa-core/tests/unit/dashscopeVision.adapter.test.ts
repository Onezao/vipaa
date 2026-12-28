/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError } from '@topeetop/shared-core';
import {
  DEFAULT_DASHSCOPE_VLM_MODEL,
  DashScopeVisionGateway,
} from '../../src/modules/grading/dashscopeVision.adapter.js';
import { DEFAULT_DASHSCOPE_BASE_URL } from '../../src/modules/grading/dashscopeAsr.adapter.js';

describe('DashScopeVisionGateway', () => {
  const secretKey = 'sk-test-secret-vlm-key-67890';

  const sampleRequest = {
    mode: 'DICTATION' as const,
    systemPrompt: 'You are a strict grading assistant.',
    imageUrls: ['https://cdn.example.com/page1.jpg'],
    locale: 'zh-CN' as const,
    referencePayload: { reference_text: 'apple, banana' },
  };

  it('parses strict JSON response and sends OpenAI-compatible payload', async () => {
    let capturedUrl = '';
    let capturedInit: RequestInit | undefined;

    const modelPayload = {
      readable: true,
      items: [
        {
          index: 0,
          expected: 'apple',
          recognized: 'apple',
          isCorrect: true,
        },
        {
          index: 1,
          expected: 'banana',
          recognized: 'banan',
          isCorrect: false,
          note: 'missing trailing letter',
        },
      ],
      handwriting: {
        clarity: 8,
        neatness: 9,
        alignment: 7,
        overallGrade: 'B' as const,
      },
      comment: 'Good effort.',
    };

    const gateway = new DashScopeVisionGateway({
      apiKey: secretKey,
      fetchFn: async (input, init) => {
        capturedUrl = String(input);
        capturedInit = init;
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify(modelPayload),
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
    });

    const result = await gateway.grade(sampleRequest);

    expect(result.readable).toBe(true);
    expect(result.items).toHaveLength(2);
    expect(result.handwriting?.overallGrade).toBe('B');
    expect(result.comment).toBe('Good effort.');
    expect(result.rawModelResponse).toEqual(modelPayload);

    expect(capturedUrl).toBe(
      `${DEFAULT_DASHSCOPE_BASE_URL}/compatible-mode/v1/chat/completions`,
    );
    const headers = capturedInit?.headers as Record<string, string>;
    expect(headers.Authorization).toBe(`Bearer ${secretKey}`);

    const sentBody = JSON.parse(String(capturedInit?.body ?? '')) as Record<string, unknown>;
    expect(sentBody.model).toBe(DEFAULT_DASHSCOPE_VLM_MODEL);
    expect(sentBody.response_format).toEqual({ type: 'json_object' });
  });

  it('strips markdown code fences before parsing JSON', async () => {
    const gateway = new DashScopeVisionGateway({
      apiKey: secretKey,
      fetchFn: async () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content:
                    '```json\n{"readable":true,"items":[{"index":0,"expected":"cat","recognized":"cat","isCorrect":true}]}\n```',
                },
              },
            ],
          }),
          { status: 200 },
        ),
    });

    const result = await gateway.grade(sampleRequest);
    expect(result.readable).toBe(true);
    expect(result.items[0]?.recognized).toBe('cat');
  });

  it('handles unreadable blurry image responses', async () => {
    const gateway = new DashScopeVisionGateway({
      apiKey: secretKey,
      fetchFn: async () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    readable: false,
                    unreadableIndices: [0],
                    items: [],
                  }),
                },
              },
            ],
          }),
          { status: 200 },
        ),
    });

    const result = await gateway.grade(sampleRequest);
    expect(result.readable).toBe(false);
    expect(result.unreadableIndices).toEqual([0]);
    expect(result.items).toEqual([]);
  });

  it('handles unreadable responses when items is omitted', async () => {
    const modelPayload = {
      readable: false,
      unreadableIndices: [2],
    };

    const gateway = new DashScopeVisionGateway({
      apiKey: secretKey,
      fetchFn: async () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify(modelPayload),
                },
              },
            ],
          }),
          { status: 200 },
        ),
    });

    const result = await gateway.grade(sampleRequest);
    expect(result.readable).toBe(false);
    expect(result.unreadableIndices).toEqual([2]);
    expect(result.items).toEqual([]);
    expect(result.rawModelResponse).toEqual(modelPayload);
  });

  it('throws VLM_INVALID_RESPONSE (502) when readable is true and items is omitted', async () => {
    const gateway = new DashScopeVisionGateway({
      apiKey: secretKey,
      fetchFn: async () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({ readable: true }),
                },
              },
            ],
          }),
          { status: 200 },
        ),
    });

    await expect(gateway.grade(sampleRequest)).rejects.toMatchObject({
      statusCode: 502,
      errorCode: 'VLM_INVALID_RESPONSE',
    });
  });

  it('throws VLM_PROVIDER_ERROR on non-2xx status without leaking apiKey', async () => {
    const gateway = new DashScopeVisionGateway({
      apiKey: secretKey,
      fetchFn: async () => new Response(`bad key ${secretKey}`, { status: 403 }),
    });

    try {
      await gateway.grade(sampleRequest);
      fail('Expected ApiError to be thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(ApiError);
      const apiError = error as ApiError;
      expect(apiError.errorCode).toBe('VLM_PROVIDER_ERROR');
      expect(apiError.message).not.toContain(secretKey);
    }
  });

  it('throws VLM_INVALID_RESPONSE on invalid JSON or schema mismatch', async () => {
    const badJsonGateway = new DashScopeVisionGateway({
      apiKey: secretKey,
      fetchFn: async () =>
        new Response(
          JSON.stringify({
            choices: [{ message: { content: 'not json at all' } }],
          }),
          { status: 200 },
        ),
    });

    await expect(badJsonGateway.grade(sampleRequest)).rejects.toMatchObject({
      errorCode: 'VLM_INVALID_RESPONSE',
    });

    const badSchemaGateway = new DashScopeVisionGateway({
      apiKey: secretKey,
      fetchFn: async () =>
        new Response(
          JSON.stringify({
            choices: [{ message: { content: JSON.stringify({ readable: 'yes' }) } }],
          }),
          { status: 200 },
        ),
    });

    await expect(badSchemaGateway.grade(sampleRequest)).rejects.toMatchObject({
      errorCode: 'VLM_INVALID_RESPONSE',
    });
  });
});
