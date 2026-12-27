/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

jest.mock('cookie', () => ({
  parseCookie: jest.fn(() => ({})),
  stringifySetCookie: jest.fn(() => ''),
}));

const mockCreateTask = jest.fn();
const mockQueuePath = jest.fn((queue: string) => `queues/${queue}`);
const mockTaskRelayClientCtor = jest.fn().mockImplementation(() => ({
  createTask: mockCreateTask,
  queuePath: mockQueuePath,
}));

jest.mock('@topeetop/task-relay-client', () => ({
  TaskRelayClient: mockTaskRelayClientCtor,
}));

import type { VipaaRuntime } from '@topeetop/vipaa-core';
import { buildBackendDepsFromRuntime } from '../src/app.js';
import {
  createTtsTaskEnqueuer,
  type TtsJobEnqueuePayload,
} from '../src/services/taskRelayEnqueuer.js';

describe('taskRelayEnqueuer', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockCreateTask.mockResolvedValue({ success: true, taskId: 'task_001' });
  });

  it('throws when required config values are empty', () => {
    expect(() =>
      createTtsTaskEnqueuer({
        endpoint: ' ',
        psk: 'test-psk',
        workerCallbackUrl: 'https://worker.example.com/api/v1/internal/tasks/tts',
        queueName: 'vipaa-tts',
      }),
    ).toThrow(/requires non-empty/);
  });

  it('enqueues TTS jobs with deterministic idempotencyKey and without x-task-relay-token', async () => {
    const enqueuer = createTtsTaskEnqueuer({
      endpoint: 'https://relay.example.com',
      psk: 'tenant-psk-value',
      workerCallbackUrl: 'https://worker.example.com/api/v1/internal/tasks/tts',
      queueName: 'vipaa-tts',
    });

    const job: TtsJobEnqueuePayload = {
      taskGroupId: 'grp123456789',
      taskId: 'tsk123456789',
      stepId: 'stp123456789',
      ttsTextHash: 'sha256_abc123',
      text: 'Hello world',
      voiceLocale: 'en-US',
    };

    await enqueuer.enqueueTtsJob(job);

    expect(mockTaskRelayClientCtor).toHaveBeenCalledWith(
      'https://relay.example.com',
      'tenant-psk-value',
    );
    expect(mockQueuePath).toHaveBeenCalledWith('vipaa-tts');
    expect(mockCreateTask).toHaveBeenCalledTimes(1);

    const requestArg = mockCreateTask.mock.calls[0][0];
    expect(requestArg).toEqual({
      parent: 'queues/vipaa-tts',
      task: {
        idempotencyKey: 'tts:stp123456789:sha256_abc123',
        httpRequest: {
          url: 'https://worker.example.com/api/v1/internal/tasks/tts',
          httpMethod: 'POST',
          headers: {
            'content-type': 'application/json',
          },
          body: job,
        },
      },
    });
    expect(requestArg.task.httpRequest.headers['x-task-relay-token']).toBeUndefined();
  });
});

describe('buildBackendDepsFromRuntime', () => {
  it('wires all runtime services and loadGradingStepContext with optional overrides', async () => {
    const mockContext = {
      taskGroupId: 'grp123456789',
      taskId: 'tsk123456789',
      stepId: 'stp123456789',
      stepPayload: { text: 'sample' },
      taskContentSnapshot: { title: 'Sample Task' },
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
  });
});
