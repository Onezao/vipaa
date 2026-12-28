/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { TaskStepRow } from '@topeetop/vipaa-core';

export const TTS_DEFERRED_SWEEP_JOB_KEY = 'vipaa-tts-deferred-sweep';
export const TTS_DEFERRED_SWEEP_CRON = '10 0 * * *';
export const TTS_DEFERRED_SWEEP_TIMEZONE = 'Asia/Shanghai';
export const TTS_DEFERRED_SWEEP_ROUTE_PATH =
  '/api/v1/internal/jobs/tts-deferred-sweep';

export interface TtsDeferredSweepHandlerDependencies {
  claimDeferredTtsSteps(limit: number): Promise<TaskStepRow[]>;
  enqueueStep(step: TaskStepRow): Promise<void>;
}

export interface TtsDeferredSweepResult {
  claimed: number;
  enqueued: number;
}

export function createTtsDeferredSweepHandler(
  deps: TtsDeferredSweepHandlerDependencies,
): (limit?: number) => Promise<TtsDeferredSweepResult> {
  return async (limit = 50): Promise<TtsDeferredSweepResult> => {
    const steps = await deps.claimDeferredTtsSteps(limit);
    for (const step of steps) {
      await deps.enqueueStep(step);
    }
    return { claimed: steps.length, enqueued: steps.length };
  };
}
