/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { TaskStepRow } from '@topeetop/vipaa-core';
import { createTtsDeferredSweepHandler } from '../../src/jobs/ttsDeferredSweep.job.js';

describe('ttsDeferredSweep.job', () => {
  it('claims deferred steps with default limit 50 and enqueues each step', async () => {
    const stepA = {
      id: 'stp000000001',
      task_id: 'tsk000000001',
      tts_status: 'PENDING',
    } as unknown as TaskStepRow;
    const stepB = {
      id: 'stp000000002',
      task_id: 'tsk000000001',
      tts_status: 'PENDING',
    } as unknown as TaskStepRow;

    const claimDeferredTtsSteps = jest.fn(async () => [stepA, stepB]);
    const enqueueStep = jest.fn(async () => undefined);

    const handler = createTtsDeferredSweepHandler({
      claimDeferredTtsSteps,
      enqueueStep,
    });

    const result = await handler();

    expect(claimDeferredTtsSteps).toHaveBeenCalledWith(50);
    expect(enqueueStep).toHaveBeenNthCalledWith(1, stepA);
    expect(enqueueStep).toHaveBeenNthCalledWith(2, stepB);
    expect(result).toEqual({ claimed: 2, enqueued: 2 });
  });

  it('forwards explicit limit and handles empty batch', async () => {
    const claimDeferredTtsSteps = jest.fn(async () => []);
    const enqueueStep = jest.fn(async () => undefined);

    const handler = createTtsDeferredSweepHandler({
      claimDeferredTtsSteps,
      enqueueStep,
    });

    const result = await handler(15);

    expect(claimDeferredTtsSteps).toHaveBeenCalledWith(15);
    expect(enqueueStep).not.toHaveBeenCalled();
    expect(result).toEqual({ claimed: 0, enqueued: 0 });
  });
});
