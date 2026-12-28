/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { TaskStepRow } from '@topeetop/vipaa-core';

export type WorkerJobMode = 'sync' | 'async_callback';

export interface ScheduledJobSpec {
  jobKey: string;
  cronExpression: string;
  timezone: string;
  routePath: string;
  mode: WorkerJobMode;
}

export interface WorkerTtsTaskEnqueuer {
  enqueueStep(step: TaskStepRow): Promise<void>;
}

export type TtsDeferredSweepHandler = (limit?: number) => Promise<unknown>;
