/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import {
  ACCOUNT_DELETION_COMPENSATION_CRON,
  ACCOUNT_DELETION_COMPENSATION_JOB_KEY,
  ACCOUNT_DELETION_COMPENSATION_ROUTE_PATH,
  ACCOUNT_DELETION_COMPENSATION_TIMEZONE,
} from './jobs/accountDeletionCompensation.job.js';
import {
  MEDIA_CLEANUP_CRON,
  MEDIA_CLEANUP_JOB_KEY,
  MEDIA_CLEANUP_ROUTE_PATH,
  MEDIA_CLEANUP_TIMEZONE,
} from './jobs/mediaCleanup.job.js';
import {
  TTS_DEFERRED_SWEEP_CRON,
  TTS_DEFERRED_SWEEP_JOB_KEY,
  TTS_DEFERRED_SWEEP_ROUTE_PATH,
  TTS_DEFERRED_SWEEP_TIMEZONE,
} from './jobs/ttsDeferredSweep.job.js';
import type { ScheduledJobSpec } from './jobs/types.js';

export const WORKER_CRON_JOBS: ReadonlyArray<ScheduledJobSpec> = [
  {
    jobKey: MEDIA_CLEANUP_JOB_KEY,
    cronExpression: MEDIA_CLEANUP_CRON,
    timezone: MEDIA_CLEANUP_TIMEZONE,
    routePath: MEDIA_CLEANUP_ROUTE_PATH,
    mode: 'sync',
  },
  {
    jobKey: ACCOUNT_DELETION_COMPENSATION_JOB_KEY,
    cronExpression: ACCOUNT_DELETION_COMPENSATION_CRON,
    timezone: ACCOUNT_DELETION_COMPENSATION_TIMEZONE,
    routePath: ACCOUNT_DELETION_COMPENSATION_ROUTE_PATH,
    mode: 'sync',
  },
  {
    jobKey: TTS_DEFERRED_SWEEP_JOB_KEY,
    cronExpression: TTS_DEFERRED_SWEEP_CRON,
    timezone: TTS_DEFERRED_SWEEP_TIMEZONE,
    routePath: TTS_DEFERRED_SWEEP_ROUTE_PATH,
    mode: 'sync',
  },
];
