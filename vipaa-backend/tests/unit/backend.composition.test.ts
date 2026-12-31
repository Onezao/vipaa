/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { VipaaRuntime } from '@topeetop/vipaa-core';
import {
  buildBackendDepsFromRuntime,
  createBackendRuntimeFromEnv,
  createCapabilityHandlersFromEnv,
  createTtsTaskEnqueuerFromEnv,
} from '../../src/composition/backend.composition.js';
import { loadBackendEnv } from '../../src/config/env.config.js';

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
        DASHSCOPE_ASR_MODEL: 'qwen-audio-3.0-asr-flash',
        DASHSCOPE_VLM_MODEL: 'qwen3.8-flash',
      }),
    );

    expect(handlers.map((handler) => handler.key)).toEqual([
      'voice_recite',
      'vision_dictation',
      'vision_blanks',
    ]);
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
