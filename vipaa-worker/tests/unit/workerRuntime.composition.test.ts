/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

const mockCleanupExpiredMedia = jest.fn();
const mockCleanupExpiredIdempotency = jest.fn();
const mockClaimDeferredTtsSteps = jest.fn();
const mockClose = jest.fn();

const mockCreateVipaaRuntime = jest.fn(() => ({
  mediaService: {
    cleanupExpiredMedia: mockCleanupExpiredMedia,
  },
  accountLifecycleService: {
    compensatePendingDeletions: jest.fn(),
  },
  cleanupExpiredIdempotency: mockCleanupExpiredIdempotency,
  claimDeferredTtsSteps: mockClaimDeferredTtsSteps,
  close: mockClose,
}));

jest.mock('@topeetop/vipaa-core', () => ({
  VIPAA_SCHEMA: 'vipaa',
  createVipaaRuntime: mockCreateVipaaRuntime,
}));

import type { TaskStepRow } from '@topeetop/vipaa-core';
import { buildRuntimeDependencies } from '../../src/composition/workerRuntime.composition.js';
import type { WorkerEnvConfig } from '../../src/config/env.config.js';

describe('vipaa-worker buildRuntimeDependencies', () => {
  const baseEnv: WorkerEnvConfig = {
    NODE_ENV: 'test',
    PREVIEW_MODE: false,
    PORT: 8082,
    HOST: '0.0.0.0',
    DB_URL: 'postgres://user:pass@localhost:5432/vipaa',
    TASK_RELAY_QUEUE_NAME: 'vipaa-jobs',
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
      TASK_RELAY_QUEUE_NAME: 'vipaa-jobs',
    });

    expect(deps).toEqual({});
    expect(mockCreateVipaaRuntime).not.toHaveBeenCalled();
  });

  it('wires idempotencyCleanup into mediaCleanupHandler and omits ttsDeferredSweepHandler when no enqueuer is configured', async () => {
    const deps = buildRuntimeDependencies(baseEnv);

    expect(deps.ttsDeferredSweepHandler).toBeUndefined();

    const result = await deps.mediaCleanupHandler?.(25);
    expect(mockCleanupExpiredMedia).toHaveBeenCalledWith(25);
    expect(mockCleanupExpiredIdempotency).toHaveBeenCalledWith(25);
    expect(result).toEqual({
      media: { scanned: 2, deleted: 1 },
      idempotencyCleaned: 4,
    });
    expect(mockClaimDeferredTtsSteps).not.toHaveBeenCalled();

    await deps.onClose?.();
    expect(mockClose).toHaveBeenCalledTimes(1);
  });

  it('wires ttsDeferredSweepHandler only when ttsTaskEnqueuer is provided', async () => {
    const fakeStep = {
      id: 'stp123456789',
      task_id: 'tsk123456789',
      tts_status: 'PENDING',
    } as unknown as TaskStepRow;
    mockClaimDeferredTtsSteps.mockResolvedValue([fakeStep]);
    const enqueueStep = jest.fn().mockResolvedValue(undefined);

    const deps = buildRuntimeDependencies(baseEnv, {
      ttsTaskEnqueuer: { enqueueStep },
    });

    expect(deps.ttsDeferredSweepHandler).toBeDefined();
    const sweepResult = await deps.ttsDeferredSweepHandler?.(10);
    expect(mockClaimDeferredTtsSteps).toHaveBeenCalledWith(10);
    expect(enqueueStep).toHaveBeenCalledWith(fakeStep);
    expect(sweepResult).toEqual({ claimed: 1, enqueued: 1 });
  });
});
