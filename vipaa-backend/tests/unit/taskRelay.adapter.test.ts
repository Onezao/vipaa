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
  createTtsJobEnqueuerAdapter,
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

  it('enqueues shared TTS jobs with tts-job idempotencyKey and without x-task-relay-token', async () => {
    const enqueuer = createTtsTaskEnqueuer({
      endpoint: 'https://relay.example.com',
      psk: 'tenant-psk-value',
      workerCallbackUrl: 'https://worker.example.com/api/v1/internal/tasks/tts',
      queueName: 'vipaa-tts',
    });

    const job: TtsJobEnqueuePayload = {
      jobId: 'job123456789',
      assetId: 'ast123456789',
      contentHash: 'sha256_abc123',
      text: 'Hello world',
      locale: 'en-US',
      voiceCode: 'EN_FEMALE_STANDARD',
      providerVoice: 'bella_v3.1',
      providerModel: 'qwen-audio-3.1-tts-flash',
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
        idempotencyKey: 'tts-job:job123456789',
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

  it('adapts SharedTtsService TtsEnqueuePayload to TtsTaskEnqueuer', async () => {
    const enqueueTtsJob = jest.fn().mockResolvedValue(undefined);
    const adapter = createTtsJobEnqueuerAdapter({ enqueueTtsJob });

    await adapter({
      idempotencyKey: 'tts-job:job123456789',
      jobId: 'job123456789',
      assetId: 'ast123456789',
      contentHash: 'sha256_abc123',
      sourceModule: 'M1_CONTENT',
      sourceObjectId: 'stp123456789',
      locale: 'zh-CN',
      voiceCode: 'ZH_FEMALE_STANDARD',
      providerModel: 'qwen-audio-3.1-tts-flash',
      providerVoice: 'longanhuan_v3.1',
      normalizedText: '床前明月光',
    });

    expect(enqueueTtsJob).toHaveBeenCalledWith({
      jobId: 'job123456789',
      assetId: 'ast123456789',
      contentHash: 'sha256_abc123',
      text: '床前明月光',
      locale: 'zh-CN',
      voiceCode: 'ZH_FEMALE_STANDARD',
      providerVoice: 'longanhuan_v3.1',
      providerModel: 'qwen-audio-3.1-tts-flash',
    });
  });
});
