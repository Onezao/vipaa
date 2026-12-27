/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { TaskRelayClient } from '@topeetop/task-relay-client';

export interface TtsJobEnqueuePayload {
  taskGroupId: string;
  taskId: string;
  stepId: string;
  ttsTextHash: string;
  text: string;
  voiceLocale: string;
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
      const idempotencyKey = `tts:${job.stepId}:${job.ttsTextHash}`;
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
              taskGroupId: job.taskGroupId,
              taskId: job.taskId,
              stepId: job.stepId,
              ttsTextHash: job.ttsTextHash,
              text: job.text,
              voiceLocale: job.voiceLocale,
            },
          },
        },
      });
    },
  };
}
