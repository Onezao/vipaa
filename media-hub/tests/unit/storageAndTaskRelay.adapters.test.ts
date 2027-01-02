/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { PutObjectCommand } from '@aws-sdk/client-s3';
import {
  DEFAULT_AUDIO_CACHE_CONTROL,
  DEFAULT_AUDIO_CONTENT_TYPE,
  S3AudioStorageUploader,
} from '../../src/adapters/s3Uploader.adapter.js';
import {
  INTERNAL_TTS_TASK_PATH,
  TaskRelayMediaEnqueuer,
  type TaskRelayClientLike,
} from '../../src/adapters/taskRelay.adapter.js';

describe('S3AudioStorageUploader', () => {
  it('uploads audio with audio/mpeg and immutable cache-control and returns public CDN URL', async () => {
    const send = jest.fn().mockResolvedValue({});
    const uploader = new S3AudioStorageUploader({
      bucket: 'topee-media-gz',
      publicCdnBaseUrl: 'https://img.topee.top/',
      s3Client: { send },
    });

    const key = `audio/shared/${'a'.repeat(64)}_v1.mp3`;
    const body = Buffer.from([0xff, 0xf3, 0x84, 0xc0]);
    const result = await uploader.upload({ storageKey: key, body });

    expect(result).toEqual({
      storageKey: key,
      publicUrl: `https://img.topee.top/${key}`,
    });
    expect(send).toHaveBeenCalledTimes(1);
    const cmd = send.mock.calls[0]?.[0] as PutObjectCommand;
    expect(cmd).toBeInstanceOf(PutObjectCommand);
    expect(cmd.input).toMatchObject({
      Bucket: 'topee-media-gz',
      Key: key,
      Body: body,
      ContentType: DEFAULT_AUDIO_CONTENT_TYPE,
      CacheControl: DEFAULT_AUDIO_CACHE_CONTROL,
    });
  });

  it('wraps S3 errors into ApiError 502 AUDIO_STORAGE_UPLOAD_FAILED', async () => {
    const uploader = new S3AudioStorageUploader({
      bucket: 'topee-media-gz',
      publicCdnBaseUrl: 'https://img.topee.top',
      s3Client: { send: jest.fn().mockRejectedValue(new Error('network reset')) },
    });

    await expect(
      uploader.upload({
        storageKey: 'audio/shared/test.mp3',
        body: Buffer.from([1, 2, 3]),
      }),
    ).rejects.toMatchObject({
      statusCode: 502,
      errorCode: 'AUDIO_STORAGE_UPLOAD_FAILED',
    });
  });
});

describe('TaskRelayMediaEnqueuer', () => {
  it('enqueues async TTS task to /api/media-hub/v1/internal/tasks/tts with media-hub-job:<id> idempotency key', async () => {
    const createTask = jest.fn().mockResolvedValue({ success: true, taskId: 'tr-001' });
    const mockClient: TaskRelayClientLike = {
      createTask,
      queuePath: (queue: string) => `queues/${queue}`,
    };

    const enqueuer = new TaskRelayMediaEnqueuer({
      internalBaseUrl: 'https://media-hub-hk.topee.top/',
      queueName: 'media-hub-tts',
      client: mockClient,
    });

    const result = await enqueuer.enqueueTtsJob({
      jobId: 'job123456789',
      contentHash: 'a'.repeat(64),
      locale: 'zh-CN',
      voiceCode: 'ZH_FEMALE_STANDARD',
      text: '床前明月光',
    });

    expect(result).toEqual({ taskId: 'tr-001' });
    expect(createTask).toHaveBeenCalledWith({
      parent: 'queues/media-hub-tts',
      task: {
        idempotencyKey: 'media-hub-job:job123456789',
        httpRequest: {
          url: `https://media-hub-hk.topee.top${INTERNAL_TTS_TASK_PATH}`,
          httpMethod: 'POST',
          headers: {
            'content-type': 'application/json',
          },
          body: {
            jobId: 'job123456789',
            contentHash: 'a'.repeat(64),
            locale: 'zh-CN',
            voiceCode: 'ZH_FEMALE_STANDARD',
            text: '床前明月光',
          },
        },
      },
    });
  });

  it('throws ApiError 503 TTS_ENQUEUE_FAILED when TaskRelay rejects or errors', async () => {
    const mockClient: TaskRelayClientLike = {
      createTask: jest.fn().mockRejectedValue(new Error('timeout')),
      queuePath: (queue: string) => `queues/${queue}`,
    };

    const enqueuer = new TaskRelayMediaEnqueuer({
      internalBaseUrl: 'https://media-hub-hk.topee.top',
      client: mockClient,
    });

    await expect(
      enqueuer.enqueueTtsJob({
        jobId: 'job123456789',
        contentHash: 'a'.repeat(64),
        locale: 'en-US',
        voiceCode: 'EN_FEMALE_STANDARD',
        text: 'hello',
      }),
    ).rejects.toMatchObject({
      statusCode: 503,
      errorCode: 'TTS_ENQUEUE_FAILED',
    });
  });
});
