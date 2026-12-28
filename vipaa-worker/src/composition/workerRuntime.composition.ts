/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { createVipaaRuntime } from '@topeetop/vipaa-core';
import { DashScopeTtsSynthesizer } from '../adapters/dashscopeTts.adapter.js';
import type { WorkerAppDependencies } from '../app.js';
import type { WorkerEnvConfig } from '../config/env.config.js';
import { createAccountDeletionCompensationHandler } from '../jobs/accountDeletionCompensation.job.js';
import { createMediaCleanupHandler } from '../jobs/mediaCleanup.job.js';
import { createTtsDeferredSweepHandler } from '../jobs/ttsDeferredSweep.job.js';
import {
  createTtsGenerationHandler,
  type TtsGenerationHandler,
} from '../jobs/ttsGeneration.job.js';
import type {
  TtsDeferredSweepHandler,
  WorkerTtsTaskEnqueuer,
} from '../jobs/types.js';

export interface BuildRuntimeDependenciesOptions {
  ttsTaskEnqueuer?: WorkerTtsTaskEnqueuer;
}

export function buildRuntimeDependencies(
  env: WorkerEnvConfig,
  options: BuildRuntimeDependenciesOptions = {},
): WorkerAppDependencies {
  const dbUrl = env.DB_URL;
  if (!dbUrl) {
    return {};
  }

  const runtime = createVipaaRuntime({
    dbUrl,
    s3Bucket: env.S3_BUCKET,
    s3Region: env.S3_REGION,
    s3Endpoint: env.S3_ENDPOINT,
    s3AccessKeyId: env.S3_ACCESS_KEY_ID,
    s3SecretAccessKey: env.S3_SECRET_ACCESS_KEY,
  });

  const ttsDeferredSweepHandler: TtsDeferredSweepHandler | undefined =
    options.ttsTaskEnqueuer
      ? createTtsDeferredSweepHandler({
          claimDeferredTtsSteps: (limit) =>
            runtime.claimDeferredTtsSteps(limit),
          enqueueStep: (step) => options.ttsTaskEnqueuer!.enqueueStep(step),
        })
      : undefined;

  const dashscopeApiKey = env.DASHSCOPE_API_KEY?.trim();
  const ttsGenerationHandler: TtsGenerationHandler | undefined = dashscopeApiKey
    ? createTtsGenerationHandler({
        synthesizer: new DashScopeTtsSynthesizer({
          apiKey: dashscopeApiKey,
          wsUrl: env.DASHSCOPE_TTS_WS_URL,
          workspaceId: env.DASHSCOPE_WORKSPACE_ID,
          model: env.DASHSCOPE_TTS_MODEL,
          voice: env.DASHSCOPE_TTS_VOICE,
        }),
        uploadObject: (objectKey, buffer) =>
          runtime.uploadObject(objectKey, buffer, 'audio/mpeg'),
        deleteObject: (objectKey) => runtime.deleteObject(objectKey),
        completeIfHashMatches: (input) =>
          runtime.completeTtsIfHashMatches(input),
        markFailed: (input) => runtime.markTtsFailed(input),
        recordGlobalCost: (input) => runtime.recordGlobalTtsCost(input),
      })
    : undefined;

  return {
    mediaCleanupHandler: createMediaCleanupHandler({
      mediaService: runtime.mediaService,
      idempotencyCleanup: (limit) => runtime.cleanupExpiredIdempotency(limit),
    }),
    accountDeletionCompensationHandler: createAccountDeletionCompensationHandler({
      accountLifecycleService: runtime.accountLifecycleService,
    }),
    ...(ttsGenerationHandler ? { ttsGenerationHandler } : {}),
    ...(ttsDeferredSweepHandler ? { ttsDeferredSweepHandler } : {}),
    onClose: () => runtime.close(),
  };
}
