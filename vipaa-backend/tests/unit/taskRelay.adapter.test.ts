/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

const mockCreateTask = jest.fn();
const mockQueuePath = jest.fn((queue: string) => `queues/${queue}`);
const mockTaskRelayClientCtor = jest.fn().mockImplementation(() => ({
  createTask: mockCreateTask,
  queuePath: mockQueuePath,
}));

jest.mock('@topeetop/task-relay-client', () => ({
  TaskRelayClient: mockTaskRelayClientCtor,
}));

import {
  createTtsTaskEnqueuer,
  type TtsJobEnqueuePayload,
} from '../../src/adapters/taskRelay.adapter.js';

describe('taskRelay.adapter', () => {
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
