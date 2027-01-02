/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type {
  CapabilityEvaluationContext,
  VipaaRuntime,
} from '@topeetop/vipaa-core';
import {
  buildBackendDepsFromRuntime,
  createBackendRuntimeFromEnv,
  createCapabilityHandlersFromEnv,
  createTtsTaskEnqueuerFromEnv,
} from '../../src/composition/backend.composition.js';
import { loadBackendEnv } from '../../src/config/env.config.js';

function writeAscii(bytes: Uint8Array, offset: number, text: string): void {
  for (let i = 0; i < text.length; i += 1) {
    bytes[offset + i] = text.charCodeAt(i);
  }
}

function buildWavFixture(durationSec: number): Uint8Array {
  const byteRate = 2;
  const dataSize = byteRate * durationSec;
  const bytes = new Uint8Array(44 + dataSize);
  const view = new DataView(bytes.buffer);
  writeAscii(bytes, 0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(bytes, 8, 'WAVE');
  writeAscii(bytes, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 1, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(bytes, 36, 'data');
  view.setUint32(40, dataSize, true);
  return bytes;
}

function makeReciteContext(audioUrl: string): CapabilityEvaluationContext {
  return {
    accountId: 'acc123456789',
    taskId: 'tsk123456789',
    stepId: 'stp123456789',
    capabilityKey: 'voice_recite',
    stepPayload: { reference_text: '床前明月光', language: 'zh' },
    mediaUrls: [
      {
        mediaKey: 'media/acc123456789/audio.wav',
        mediaType: 'AUDIO',
        url: audioUrl,
        sortOrder: 1,
        bytes: buildWavFixture(2),
      },
    ],
    practiceMode: 'PLANNED',
    locale: 'zh-CN',
    taskTitle: '静夜思',
    fuzzyPinyinEnabled: false,
  };
}

function createFetchResponse(payload: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: jest.fn().mockResolvedValue(payload),
  } as unknown as Response;
}

describe('backend.composition', () => {
  it('returns undefined when DB_URL is unset', () => {
    const runtime = createBackendRuntimeFromEnv(loadBackendEnv({}));
    expect(runtime).toBeUndefined();
  });

  it('creates capability handlers only when DASHSCOPE_API_KEY is configured', () => {
    expect(createCapabilityHandlersFromEnv(loadBackendEnv({}))).toEqual([]);
    expect(
      createCapabilityHandlersFromEnv(
        loadBackendEnv({ DASHSCOPE_API_KEY: '   ' }),
      ),
    ).toEqual([]);

    const handlers = createCapabilityHandlersFromEnv(
      loadBackendEnv({
        DASHSCOPE_API_KEY: 'sk-unit-test-key',
        DASHSCOPE_BASE_URL: 'https://dashscope.example.com',
        DASHSCOPE_ASR_MODEL: 'qwen-audio-3.1-understanding',
        DASHSCOPE_VLM_MODEL: 'qwen3.8-flash',
      }),
    );

    expect(handlers.map((handler) => handler.key)).toEqual([
      'voice_recite',
      'vision_dictation',
      'vision_blanks',
    ]);
  });

  it('creates voice_recite handler in both UNDERSTANDING and PLAIN_ASR modes without throwing', () => {
    const understandingHandlers = createCapabilityHandlersFromEnv(
      loadBackendEnv({
        DASHSCOPE_API_KEY: 'sk-unit-test-key',
        DASHSCOPE_UNDERSTANDING_INPUT_PRICE_PER_M_TOKENS: '1.25',
        DASHSCOPE_UNDERSTANDING_OUTPUT_PRICE_PER_M_TOKENS: '0.6',
      }),
    );
    expect(understandingHandlers.map((handler) => handler.key)).toEqual([
      'voice_recite',
      'vision_dictation',
      'vision_blanks',
    ]);

    const plainAsrHandlers = createCapabilityHandlersFromEnv(
      loadBackendEnv({
        DASHSCOPE_API_KEY: 'sk-unit-test-key',
        VOICE_RECITE_TRANSCRIBE_MODE: 'PLAIN_ASR',
        DASHSCOPE_PLAIN_ASR_MODEL: 'fun-asr-flash-2026-06-15',
      }),
    );
    expect(plainAsrHandlers.map((handler) => handler.key)).toEqual([
      'voice_recite',
      'vision_dictation',
      'vision_blanks',
    ]);
    expect(plainAsrHandlers[0]).toBeDefined();
  });

  it('behaviorally wires the understanding gateway, server prompt, and Yuan→fen prices in UNDERSTANDING mode', async () => {
    const originalFetch = globalThis.fetch;
    const fetchMock = jest.fn().mockResolvedValue(
      createFetchResponse({
        output: {
          choices: [
            {
              message: {
                content: [
                  { text: JSON.stringify({ transcription: '床前明月光' }) },
                ],
              },
            },
          ],
        },
        usage: { input_tokens: 1_000_000, output_tokens: 500_000 },
      }),
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    try {
      const handlers = createCapabilityHandlersFromEnv(
        loadBackendEnv({
          DASHSCOPE_API_KEY: 'sk-unit-test-key',
          DASHSCOPE_BASE_URL: 'https://dashscope.example.com',
          DASHSCOPE_ASR_MODEL: 'custom-understanding-model',
          DASHSCOPE_UNDERSTANDING_INPUT_PRICE_PER_M_TOKENS: '1.25',
          DASHSCOPE_UNDERSTANDING_OUTPUT_PRICE_PER_M_TOKENS: '0.6',
        }),
      );

      const result = await handlers[0].evaluate(
        makeReciteContext('https://media.example.com/audio.wav'),
      );

      expect(result.outcome).toBe('GRADED');
      if (result.outcome !== 'GRADED') {
        return;
      }
      expect(result.score).toBe(100);
      // 1,000,000 * 125 fen/M + 500,000 * 60 fen/M = 155 fen
      expect(result.estimatedCostFen).toBe(155);
      expect(result.rawResult.model).toBe('custom-understanding-model');
      expect(result.rawResult.prompt_template_version).toBe('v1');

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe(
        'https://dashscope.example.com/api/v1/services/aigc/multimodal-generation/generation',
      );
      const body = JSON.parse(String(init.body)) as {
        model: string;
        input: {
          messages: Array<{
            content: Array<{ type: string; text?: string }>;
          }>;
        };
      };
      expect(body.model).toBe('custom-understanding-model');
      const textPart = body.input.messages[0].content.find(
        (part) => part.type === 'text',
      );
      expect(textPart?.text).toContain('听音核对员');
      expect(textPart?.text).toContain('> 床前明月光');
      expect(textPart?.text).toContain('> 静夜思');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('behaviorally wraps legacy plain ASR with PLAIN_ASR model and usageSeconds in PLAIN_ASR mode', async () => {
    const originalFetch = globalThis.fetch;
    const fetchMock = jest.fn().mockResolvedValue(
      createFetchResponse({
        output: {
          choices: [{ message: { content: [{ text: '床前明月光' }] } }],
        },
        usage: { seconds: 45 },
      }),
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    try {
      const handlers = createCapabilityHandlersFromEnv(
        loadBackendEnv({
          DASHSCOPE_API_KEY: 'sk-unit-test-key',
          DASHSCOPE_BASE_URL: 'https://dashscope.example.com',
          VOICE_RECITE_TRANSCRIBE_MODE: 'PLAIN_ASR',
          DASHSCOPE_PLAIN_ASR_MODEL: 'fun-asr-rollback-model',
          DASHSCOPE_ASR_MODEL: 'should-not-be-used-model',
        }),
      );

      const result = await handlers[0].evaluate(
        makeReciteContext('https://media.example.com/audio.wav'),
      );

      expect(result.outcome).toBe('GRADED');
      if (result.outcome !== 'GRADED') {
        return;
      }
      expect(result.score).toBe(100);
      expect(result.rawResult.usageSeconds).toBe(45);
      expect(result.rawResult.model).toBeUndefined();

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe(
        'https://dashscope.example.com/api/v1/services/aigc/multimodal-generation/generation',
      );
      const body = JSON.parse(String(init.body)) as {
        model: string;
        parameters?: Record<string, unknown>;
      };
      expect(body.model).toBe('fun-asr-rollback-model');
      expect(body.parameters).toMatchObject({
        format: 'wav',
        language_hints: ['zh'],
      });
      const serializedBody = JSON.stringify(body);
      expect(serializedBody).not.toContain('听音核对员');
      expect(serializedBody).not.toContain('strict listening-check');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('creates ttsTaskEnqueuer only when endpoint, psk, and worker callback URL are set', () => {
    expect(createTtsTaskEnqueuerFromEnv(loadBackendEnv({}))).toBeUndefined();
    expect(
      createTtsTaskEnqueuerFromEnv(
        loadBackendEnv({
          TASK_RELAY_ENDPOINT: 'https://relay.example.com',
          TASK_RELAY_PSK: 'psk-secret',
        }),
      ),
    ).toBeUndefined();

    const enqueuer = createTtsTaskEnqueuerFromEnv(
      loadBackendEnv({
        TASK_RELAY_ENDPOINT: 'https://relay.example.com',
        TASK_RELAY_PSK: 'psk-secret',
        TASK_RELAY_QUEUE_NAME: 'default',
        WORKER_TTS_CALLBACK_URL: 'https://worker.example.com/tts',
      }),
    );
    expect(enqueuer).toBeDefined();
    expect(typeof enqueuer?.enqueueTtsJob).toBe('function');
  });

  it('wires all runtime services and loadGradingStepContext with optional overrides', async () => {
    const mockContext = {
      taskGroupId: 'grp123456789',
      taskId: 'tsk123456789',
      stepId: 'stp123456789',
      stepPayload: { text: 'sample' },
      taskContentSnapshot: { title: 'Sample Task' },
      fuzzyPinyinEnabled: false,
    };
    const mockTaskDetail = {
      taskId: 'tsk123456789',
      taskGroupId: 'grp123456789',
      taskGroupTitle: 'Sample Group',
      taskTitle: 'Sample Task',
      category: 'SPACED_REPETITION',
      capabilityKey: 'voice_recite',
      stepId: 'stp123456789',
      stepOrder: 1,
      promptText: 'sample',
    };

    const fakeRuntime = {
      quotaAndBreakerService: { kind: 'quota' },
      mediaService: { kind: 'media' },
      gradingOrchestratorService: { kind: 'grading' },
      accountLifecycleService: { kind: 'account' },
      taskAudioService: { kind: 'taskAudio' },
      taskGroupService: { kind: 'taskGroup' },
      subscriptionCodeService: { kind: 'subCode' },
      subscriptionLibraryService: { kind: 'subLibrary' },
      taskProgressService: { kind: 'taskProgress' },
      studyQueueService: { kind: 'studyQueue' },
      studyHeartbeatService: { kind: 'heartbeat' },
      studyStatsService: { kind: 'stats' },
      studyRecordQueryService: { kind: 'recordQuery' },
      loadGradingStepContext: jest.fn().mockResolvedValue(mockContext),
      loadStudyTaskDetail: jest.fn().mockResolvedValue(mockTaskDetail),
    } as unknown as VipaaRuntime;

    const verifyAccessToken = jest
      .fn()
      .mockResolvedValue({ accountId: 'acc123456789' });

    const deps = buildBackendDepsFromRuntime(fakeRuntime, { verifyAccessToken });

    expect(deps.quotaAndBreakerService).toBe(fakeRuntime.quotaAndBreakerService);
    expect(deps.mediaService).toBe(fakeRuntime.mediaService);
    expect(deps.gradingOrchestratorService).toBe(
      fakeRuntime.gradingOrchestratorService,
    );
    expect(deps.accountLifecycleService).toBe(fakeRuntime.accountLifecycleService);
    expect(deps.taskAudioService).toBe(fakeRuntime.taskAudioService);
    expect(deps.taskGroupService).toBe(fakeRuntime.taskGroupService);
    expect(deps.subscriptionCodeService).toBe(fakeRuntime.subscriptionCodeService);
    expect(deps.subscriptionLibraryService).toBe(
      fakeRuntime.subscriptionLibraryService,
    );
    expect(deps.taskProgressService).toBe(fakeRuntime.taskProgressService);
    expect(deps.studyQueueService).toBe(fakeRuntime.studyQueueService);
    expect(deps.studyHeartbeatService).toBe(fakeRuntime.studyHeartbeatService);
    expect(deps.studyStatsService).toBe(fakeRuntime.studyStatsService);
    expect(deps.studyRecordQueryService).toBe(fakeRuntime.studyRecordQueryService);
    expect(deps.verifyAccessToken).toBe(verifyAccessToken);

    const contextResult = await deps.loadGradingStepContext?.({
      accountId: 'acc123456789',
      taskId: 'tsk123456789',
      stepId: 'stp123456789',
    });
    expect(fakeRuntime.loadGradingStepContext).toHaveBeenCalledWith({
      accountId: 'acc123456789',
      taskId: 'tsk123456789',
      stepId: 'stp123456789',
    });
    expect(contextResult).toEqual(mockContext);

    const detailResult = await deps.loadStudyTaskDetail?.({
      accountId: 'acc123456789',
      taskId: 'tsk123456789',
    });
    expect(fakeRuntime.loadStudyTaskDetail).toHaveBeenCalledWith({
      accountId: 'acc123456789',
      taskId: 'tsk123456789',
    });
    expect(detailResult).toEqual(mockTaskDetail);
  });
});
