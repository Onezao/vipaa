/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

jest.mock('cookie', () => ({
  parseCookie: () => ({}),
  stringifySetCookie: () => '',
}));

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
import { buildRuntimeDependencies } from '../src/index.js';

describe('vipaa-worker buildRuntimeDependencies', () => {
  const originalDbUrl = process.env.DB_URL;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.DB_URL = 'postgres://user:pass@localhost:5432/vipaa';
    mockCleanupExpiredMedia.mockResolvedValue({ scanned: 2, deleted: 1 });
    mockCleanupExpiredIdempotency.mockResolvedValue(4);
    mockClose.mockResolvedValue(undefined);
  });

  afterAll(() => {
    if (originalDbUrl === undefined) {
      delete process.env.DB_URL;
    } else {
      process.env.DB_URL = originalDbUrl;
    }
  });

  it('wires idempotencyCleanup into mediaCleanupHandler and omits ttsDeferredSweepHandler when no enqueuer is configured', async () => {
    const deps = buildRuntimeDependencies();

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

    const deps = buildRuntimeDependencies({
      ttsTaskEnqueuer: { enqueueStep },
    });

    expect(deps.ttsDeferredSweepHandler).toBeDefined();
    const sweepResult = await deps.ttsDeferredSweepHandler?.(10);
    expect(mockClaimDeferredTtsSteps).toHaveBeenCalledWith(10);
    expect(enqueueStep).toHaveBeenCalledWith(fakeStep);
    expect(sweepResult).toEqual({ claimed: 1, enqueued: 1 });
  });
});
