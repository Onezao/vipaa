/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { TaskRelayClient } from '@topeetop/task-relay-client';
import type { TtsEnqueuePayload, TtsJobEnqueuer } from '@topeetop/vipaa-core';

export interface TtsJobEnqueuePayload {
  jobId: string;
  assetId: string;
  contentHash: string;
  text: string;
  locale: string;
  voiceCode: string;
  providerVoice: string;
  providerModel: string;
}

export interface TaskRelayEnqueuerConfig {
  endpoint: string;
  psk: string;
  workerCallbackUrl: string;
  queueName: string;
}

export interface TtsTaskEnqueuer {
  enqueueTtsJob(job: TtsJobEnqueuePayload): Promise<void>;
}

export function createTtsJobEnqueuerAdapter(
  enqueuer: TtsTaskEnqueuer,
): TtsJobEnqueuer {
  return async (payload: TtsEnqueuePayload): Promise<void> => {
    await enqueuer.enqueueTtsJob({
      jobId: payload.jobId,
      assetId: payload.assetId,
      contentHash: payload.contentHash,
      text: payload.normalizedText,
      locale: payload.locale,
      voiceCode: payload.voiceCode,
      providerVoice: payload.providerVoice,
      providerModel: payload.providerModel,
    });
  };
}

export function createTtsTaskEnqueuer(
  config: TaskRelayEnqueuerConfig,
): TtsTaskEnqueuer {
  const endpoint = config.endpoint.trim();
  const psk = config.psk.trim();
  const workerCallbackUrl = config.workerCallbackUrl.trim();
  const queueName = config.queueName.trim();

  if (!endpoint || !psk || !workerCallbackUrl || !queueName) {
    throw new Error(
      'TaskRelayEnqueuerConfig requires non-empty endpoint, psk, workerCallbackUrl, and queueName',
    );
  }

  const client = new TaskRelayClient(endpoint, psk);

  return {
    async enqueueTtsJob(job: TtsJobEnqueuePayload): Promise<void> {
      const idempotencyKey = `tts-job:${job.jobId}`;
      await client.createTask({
        parent: client.queuePath(queueName),
        task: {
          idempotencyKey,
          httpRequest: {
            url: workerCallbackUrl,
            httpMethod: 'POST',
            headers: {
              'content-type': 'application/json',
            },
            body: {
              jobId: job.jobId,
              assetId: job.assetId,
              contentHash: job.contentHash,
              text: job.text,
              locale: job.locale,
              voiceCode: job.voiceCode,
              providerVoice: job.providerVoice,
              providerModel: job.providerModel,
            },
          },
        },
      });
    },
  };
}
