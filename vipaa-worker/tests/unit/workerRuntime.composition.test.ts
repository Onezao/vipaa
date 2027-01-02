/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

const mockCleanupExpiredMedia = jest.fn();
const mockCleanupExpiredIdempotency = jest.fn();
const mockUploadObject = jest.fn();
const mockCompleteSharedTtsJob = jest.fn();
const mockFailSharedTtsJob = jest.fn();
const mockClose = jest.fn();

const mockCreateVipaaRuntime = jest.fn(() => ({
  mediaService: {
    cleanupExpiredMedia: mockCleanupExpiredMedia,
  },
  accountLifecycleService: {
    compensatePendingDeletions: jest.fn(),
  },
  cleanupExpiredIdempotency: mockCleanupExpiredIdempotency,
  uploadObject: mockUploadObject,
  completeSharedTtsJob: mockCompleteSharedTtsJob,
  failSharedTtsJob: mockFailSharedTtsJob,
  close: mockClose,
}));

jest.mock('@topeetop/vipaa-core', () => ({
  VIPAA_SCHEMA: 'vipaa',
  createVipaaRuntime: mockCreateVipaaRuntime,
}));

import { buildRuntimeDependencies } from '../../src/composition/workerRuntime.composition.js';
import type { WorkerEnvConfig } from '../../src/config/env.config.js';

describe('vipaa-worker buildRuntimeDependencies', () => {
  const baseEnv: WorkerEnvConfig = {
    NODE_ENV: 'test',
    PREVIEW_MODE: false,
    PORT: 8082,
    HOST: '0.0.0.0',
    DB_URL: 'postgres://user:pass@localhost:5432/vipaa',
    TASK_RELAY_QUEUE_NAME: 'default',
    DASHSCOPE_BASE_URL: 'https://dashscope.aliyuncs.com',
    DASHSCOPE_TTS_WS_URL: 'wss://dashscope.aliyuncs.com/api-ws/v1/inference',
    DASHSCOPE_TTS_MODEL: 'qwen-audio-3.1-tts-flash',
    DASHSCOPE_TTS_VOICE: 'longanhuan_v3.1',
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockCleanupExpiredMedia.mockResolvedValue({ scanned: 2, deleted: 1 });
    mockCleanupExpiredIdempotency.mockResolvedValue(4);
    mockClose.mockResolvedValue(undefined);
  });

  it('returns empty dependencies when DB_URL is missing', () => {
    const deps = buildRuntimeDependencies({
      NODE_ENV: 'test',
      PREVIEW_MODE: false,
      PORT: 8082,
      HOST: '0.0.0.0',
      TASK_RELAY_QUEUE_NAME: 'default',
      DASHSCOPE_BASE_URL: 'https://dashscope.aliyuncs.com',
      DASHSCOPE_TTS_WS_URL: 'wss://dashscope.aliyuncs.com/api-ws/v1/inference',
      DASHSCOPE_TTS_MODEL: 'qwen-audio-3.1-tts-flash',
      DASHSCOPE_TTS_VOICE: 'longanhuan_v3.1',
    });

    expect(deps).toEqual({});
    expect(mockCreateVipaaRuntime).not.toHaveBeenCalled();
  });

  it('wires idempotencyCleanup into mediaCleanupHandler and omits ttsGenerationHandler when unconfigured', async () => {
    const deps = buildRuntimeDependencies(baseEnv);

    expect(deps.ttsGenerationHandler).toBeUndefined();

    const result = await deps.mediaCleanupHandler?.(25);
    expect(mockCleanupExpiredMedia).toHaveBeenCalledWith(25);
    expect(mockCleanupExpiredIdempotency).toHaveBeenCalledWith(25);
    expect(result).toEqual({
      media: { scanned: 2, deleted: 1 },
      idempotencyCleaned: 4,
    });

    await deps.onClose?.();
    expect(mockClose).toHaveBeenCalledTimes(1);
  });

  it('wires ttsGenerationHandler when DASHSCOPE_API_KEY is configured', () => {
    const deps = buildRuntimeDependencies({
      ...baseEnv,
      DASHSCOPE_API_KEY: 'test-dashscope-key',
    });

    expect(deps.ttsGenerationHandler).toBeDefined();
  });
});
