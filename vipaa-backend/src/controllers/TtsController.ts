/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyReply, FastifyRequest } from 'fastify';
import { ApiError } from '@topeetop/shared-core';
import type { TtsLocale } from '@topeetop/vipaa-core';
import type { BackendDeps } from '../composition/backend.composition.js';
import { requireAccountId } from '../middlewares/auth.middleware.js';

export interface ListTtsVoicesQuery {
  locale: TtsLocale;
}

export interface GroupIdTtsParams {
  groupId: string;
}

export interface TaskStepTtsParams {
  taskId: string;
  stepId: string;
}

export interface GenerateTaskStepTtsBody {
  voice_code?: string;
}

export class TtsController {
  constructor(private readonly deps: BackendDeps) {}

  private requireTaskAudioService() {
    if (!this.deps.taskAudioService) {
      throw new ApiError(
        'Task audio service unavailable',
        503,
        'SERVICE_UNAVAILABLE',
      );
    }
    return this.deps.taskAudioService;
  }

  async listVoices(
    request: FastifyRequest,
    reply: FastifyReply,
    query: ListTtsVoicesQuery,
  ): Promise<FastifyReply> {
    const accountId = requireAccountId(request.authAccountId);
    const taskAudioService = this.requireTaskAudioService();
    const result = await taskAudioService.listVoicesWithQuota(
      accountId,
      query.locale,
    );

    return reply.status(200).send({
      voices: result.voices.map((voice) => ({
        voice_code: voice.voiceCode,
        locale: voice.locale,
        provider_model: voice.providerModel,
        provider_voice: voice.providerVoice,
        is_default: voice.isDefault,
        enabled: voice.enabled,
      })),
      quota: result.quota,
    });
  }

  async listGroupTasksTtsStatus(
    request: FastifyRequest,
    reply: FastifyReply,
    params: GroupIdTtsParams,
  ): Promise<FastifyReply> {
    const accountId = requireAccountId(request.authAccountId);
    const taskAudioService = this.requireTaskAudioService();
    const items = await taskAudioService.listGroupTasksTtsStatus(
      accountId,
      params.groupId,
    );

    return reply.status(200).send(
      items.map((item) => ({
        task_id: item.taskId,
        step_id: item.stepId,
        tts_status: item.ttsStatus,
        has_audio: item.hasAudio,
        tts_voice_code: item.ttsVoiceCode,
        tts_audio_duration_ms: item.ttsAudioDurationMs,
        tts_audio_stale: item.ttsAudioStale,
      })),
    );
  }

  async generateTaskStepAudio(
    request: FastifyRequest,
    reply: FastifyReply,
    params: TaskStepTtsParams,
    body: GenerateTaskStepTtsBody,
  ): Promise<FastifyReply> {
    const accountId = requireAccountId(request.authAccountId);
    const taskAudioService = this.requireTaskAudioService();
    const result = await taskAudioService.requestTaskStepAudio({
      accountId,
      taskId: params.taskId,
      stepId: params.stepId,
      ...(body.voice_code !== undefined ? { voiceCode: body.voice_code } : {}),
    });

    if (result.mode === 'CACHE_HIT') {
      return reply.status(200).send({
        mode: result.mode,
        task_id: result.taskId,
        step_id: result.stepId,
        tts_status: result.ttsStatus,
        asset_id: result.assetId,
        job_id: result.jobId,
        voice_code: result.voiceCode,
        audio_duration_ms: result.audioDurationMs,
        has_audio: result.hasAudio,
      });
    }

    return reply.status(202).send({
      mode: result.mode,
      task_id: result.taskId,
      step_id: result.stepId,
      tts_status: result.ttsStatus,
      asset_id: result.assetId,
      job_id: result.jobId,
      voice_code: result.voiceCode,
      expires_at: result.expiresAt.toISOString(),
      has_audio: result.hasAudio,
    });
  }

  async getTaskStepPlaybackUrl(
    request: FastifyRequest,
    reply: FastifyReply,
    params: TaskStepTtsParams,
  ): Promise<FastifyReply> {
    const accountId = requireAccountId(request.authAccountId);
    const taskAudioService = this.requireTaskAudioService();
    const result = await taskAudioService.getTaskStepPlaybackUrl(
      accountId,
      params.taskId,
      params.stepId,
    );

    return reply.status(200).send({
      status: result.status,
      audio_url: result.audioUrl,
      duration_ms: result.durationMs,
      voice_code: result.voiceCode,
    });
  }
}
