/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError } from '@topeetop/shared-core';
import {
  TaskRelayClient,
  type CreateTaskRequest,
} from '@topeetop/task-relay-client';
import type {
  MediaTaskEnqueuer,
  MediaTaskEnqueueInput,
  MediaTaskEnqueueResult,
} from './types.js';

export const INTERNAL_TTS_TASK_PATH = '/api/media-hub/v1/internal/tasks/tts';
export const DEFAULT_MEDIA_HUB_QUEUE_NAME = 'media-hub-tts';

export interface TaskRelayClientLike {
  createTask(request: CreateTaskRequest): Promise<{
    success: boolean;
    taskId: string;
  }>;
  queuePath(queue: string): string;
}

export interface TaskRelayMediaEnqueuerOptions {
  internalBaseUrl: string;
  queueName?: string;
  endpoint?: string;
  apiKey?: string;
  extraHeaders?: Record<string, string>;
  client?: TaskRelayClientLike;
}

export class TaskRelayMediaEnqueuer implements MediaTaskEnqueuer {
  private readonly targetUrl: string;
  private readonly queueName: string;
  private readonly extraHeaders: Record<string, string>;
  private readonly client: TaskRelayClientLike;

  constructor(options: TaskRelayMediaEnqueuerOptions) {
    const trimmedBaseUrl = options.internalBaseUrl.trim().replace(/\/+$/, '');
    if (!trimmedBaseUrl) {
      throw new ApiError(
        'Media Hub internal base URL is required',
        500,
        'TASK_RELAY_CONFIG_ERROR',
      );
    }

    this.targetUrl = trimmedBaseUrl.endsWith(INTERNAL_TTS_TASK_PATH)
      ? trimmedBaseUrl
      : `${trimmedBaseUrl}${INTERNAL_TTS_TASK_PATH}`;
    this.queueName =
      options.queueName?.trim() || DEFAULT_MEDIA_HUB_QUEUE_NAME;
    this.extraHeaders = { ...(options.extraHeaders ?? {}) };

    if (options.client) {
      this.client = options.client;
      return;
    }

    const endpoint = options.endpoint?.trim();
    const apiKey = options.apiKey?.trim();
    if (!endpoint || !apiKey) {
      throw new ApiError(
        'TaskRelay endpoint and apiKey are required when client is not injected',
        500,
        'TASK_RELAY_CONFIG_ERROR',
      );
    }

    this.client = new TaskRelayClient(endpoint, apiKey);
  }

  async enqueueTtsJob(
    input: MediaTaskEnqueueInput,
  ): Promise<MediaTaskEnqueueResult> {
    const idempotencyKey = `media-hub-job:${input.jobId}`;

    try {
      const response = await this.client.createTask({
        parent: this.client.queuePath(this.queueName),
        task: {
          idempotencyKey,
          httpRequest: {
            url: this.targetUrl,
            httpMethod: 'POST',
            headers: {
              'content-type': 'application/json',
              ...this.extraHeaders,
            },
            body: {
              jobId: input.jobId,
              contentHash: input.contentHash,
              locale: input.locale,
              voiceCode: input.voiceCode,
              text: input.text,
            },
          },
        },
      });

      if (!response.success) {
        throw new ApiError(
          'TaskRelay rejected TTS job enqueue request',
          503,
          'TTS_ENQUEUE_FAILED',
        );
      }

      return { taskId: response.taskId };
    } catch (error) {
      if (ApiError.isApiError(error)) {
        throw error;
      }
      throw new ApiError(
        'Failed to enqueue TTS job via TaskRelay',
        503,
        'TTS_ENQUEUE_FAILED',
      );
    }
  }
}
