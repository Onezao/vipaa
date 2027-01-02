/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError } from '@topeetop/shared-core';
import { buildApp } from '../../src/app.js';
import type { BackendDeps } from '../../src/composition/backend.composition.js';

const AUTH_HEADERS = {
  authorization: 'Bearer valid-test-token',
};

function makeDeps(overrides: Partial<BackendDeps> = {}): BackendDeps {
  return {
    verifyAccessToken: jest.fn().mockResolvedValue({ accountId: 'acc123456789' }),
    accountLifecycleService: {
      requestAccountDeletion: jest.fn(),
      getAccountStatus: jest.fn().mockResolvedValue('ACTIVE'),
    },
    taskAudioService: {
      listVoicesWithQuota: jest.fn().mockResolvedValue({
        voices: [
          {
            voiceCode: 'ZH_FEMALE_STANDARD',
            locale: 'zh-CN',
            providerModel: 'qwen-audio-3.1-tts-flash',
            providerVoice: 'longanhuan_v3.1',
            isDefault: true,
            enabled: true,
          },
        ],
        quota: {
          used_count: 2,
          daily_limit: 20,
          remaining_count: 18,
        },
      }),
      listGroupTasksTtsStatus: jest.fn().mockResolvedValue([
        {
          taskId: 'tsk123456789',
          stepId: 'stp123456789',
          ttsStatus: 'READY',
          hasAudio: true,
          ttsVoiceCode: 'ZH_FEMALE_STANDARD',
          ttsAudioDurationMs: 3600,
          ttsAudioStale: false,
        },
      ]),
      listCreatorGroupTasksWithAudio: jest.fn(),
      requestTaskStepAudio: jest.fn(),
      getTaskStepPlaybackUrl: jest.fn().mockResolvedValue({
        status: 'READY',
        audioUrl: 'https://s3.example.com/tts/shared/hash123.mp3?sig=abc',
        durationMs: 3600,
        voiceCode: 'ZH_FEMALE_STANDARD',
      }),
    },
    ...overrides,
  };
}

describe('tts.routes (/api/vipaa/v1/*)', () => {
  it('GET /api/vipaa/v1/tts/voices validates locale and returns voices + quota', async () => {
    const deps = makeDeps();
    const app = await buildApp(deps);

    const okRes = await app.inject({
      method: 'GET',
      url: '/api/vipaa/v1/tts/voices?locale=zh-CN',
      headers: AUTH_HEADERS,
    });
    expect(okRes.statusCode).toBe(200);
    expect(deps.taskAudioService?.listVoicesWithQuota).toHaveBeenCalledWith(
      'acc123456789',
      'zh-CN',
    );
    expect(okRes.json()).toEqual({
      voices: [
        {
          voice_code: 'ZH_FEMALE_STANDARD',
          locale: 'zh-CN',
          provider_model: 'qwen-audio-3.1-tts-flash',
          provider_voice: 'longanhuan_v3.1',
          is_default: true,
          enabled: true,
        },
      ],
      quota: {
        used_count: 2,
        daily_limit: 20,
        remaining_count: 18,
      },
    });

    const badRes = await app.inject({
      method: 'GET',
      url: '/api/vipaa/v1/tts/voices?locale=fr-FR',
      headers: AUTH_HEADERS,
    });
    expect(badRes.statusCode).toBe(400);

    await app.close();
  });

  it('GET /api/vipaa/v1/creator/task-groups/:groupId/tasks/tts-status returns lightweight status array', async () => {
    const deps = makeDeps();
    const app = await buildApp(deps);

    const res = await app.inject({
      method: 'GET',
      url: '/api/vipaa/v1/creator/task-groups/grp123456789/tasks/tts-status',
      headers: AUTH_HEADERS,
    });

    expect(res.statusCode).toBe(200);
    expect(deps.taskAudioService?.listGroupTasksTtsStatus).toHaveBeenCalledWith(
      'acc123456789',
      'grp123456789',
    );
    expect(res.json()).toEqual([
      {
        task_id: 'tsk123456789',
        step_id: 'stp123456789',
        tts_status: 'READY',
        has_audio: true,
        tts_voice_code: 'ZH_FEMALE_STANDARD',
        tts_audio_duration_ms: 3600,
        tts_audio_stale: false,
      },
    ]);

    await app.close();
  });

  it('POST /api/vipaa/v1/creator/tasks/:taskId/steps/:stepId/tts/generate returns 200 on CACHE_HIT and 202 on SYNTHESIZING', async () => {
    const expiresAt = new Date('2027-01-02T14:30:00.000Z');
    const requestTaskStepAudio = jest
      .fn()
      .mockResolvedValueOnce({
        mode: 'CACHE_HIT',
        taskId: 'tsk123456789',
        stepId: 'stp123456789',
        ttsStatus: 'READY',
        assetId: 'ast123456789',
        jobId: 'job123456789',
        voiceCode: 'ZH_FEMALE_STANDARD',
        audioDurationMs: 4100,
        hasAudio: true,
      })
      .mockResolvedValueOnce({
        mode: 'SYNTHESIZING',
        taskId: 'tsk123456789',
        stepId: 'stp123456789',
        ttsStatus: 'GENERATING',
        assetId: 'ast222222222',
        jobId: 'job222222222',
        voiceCode: 'ZH_FEMALE_STANDARD',
        expiresAt,
        hasAudio: false,
      });

    const deps = makeDeps();
    if (deps.taskAudioService) {
      deps.taskAudioService.requestTaskStepAudio = requestTaskStepAudio;
    }
    const app = await buildApp(deps);

    const hitRes = await app.inject({
      method: 'POST',
      url: '/api/vipaa/v1/creator/tasks/tsk123456789/steps/stp123456789/tts/generate',
      headers: AUTH_HEADERS,
      payload: { voice_code: 'ZH_FEMALE_STANDARD' },
    });
    expect(hitRes.statusCode).toBe(200);
    expect(hitRes.json()).toEqual({
      mode: 'CACHE_HIT',
      task_id: 'tsk123456789',
      step_id: 'stp123456789',
      tts_status: 'READY',
      asset_id: 'ast123456789',
      job_id: 'job123456789',
      voice_code: 'ZH_FEMALE_STANDARD',
      audio_duration_ms: 4100,
      has_audio: true,
    });

    const synRes = await app.inject({
      method: 'POST',
      url: '/api/vipaa/v1/creator/tasks/tsk123456789/steps/stp123456789/tts/generate',
      headers: AUTH_HEADERS,
      payload: {},
    });
    expect(synRes.statusCode).toBe(202);
    expect(synRes.json()).toEqual({
      mode: 'SYNTHESIZING',
      task_id: 'tsk123456789',
      step_id: 'stp123456789',
      tts_status: 'GENERATING',
      asset_id: 'ast222222222',
      job_id: 'job222222222',
      voice_code: 'ZH_FEMALE_STANDARD',
      expires_at: expiresAt.toISOString(),
      has_audio: false,
    });

    const badBodyRes = await app.inject({
      method: 'POST',
      url: '/api/vipaa/v1/creator/tasks/tsk123456789/steps/stp123456789/tts/generate',
      headers: AUTH_HEADERS,
      payload: { unexpected_field: true },
    });
    expect(badBodyRes.statusCode).toBe(400);

    await app.close();
  });

  it('propagates 403 FORBIDDEN and 400 TTS_UNSUPPORTED_SUBCATEGORY and rejects unauthenticated requests', async () => {
    const requestTaskStepAudio = jest
      .fn()
      .mockRejectedValueOnce(
        new ApiError('Forbidden task group access', 403, 'TASK_GROUP_FORBIDDEN'),
      )
      .mockRejectedValueOnce(
        new ApiError(
          'TTS audio is not supported for this task group sub-category',
          400,
          'TTS_UNSUPPORTED_SUBCATEGORY',
        ),
      );
    const deps = makeDeps();
    if (deps.taskAudioService) {
      deps.taskAudioService.requestTaskStepAudio = requestTaskStepAudio;
    }
    const app = await buildApp(deps);

    const unauthRes = await app.inject({
      method: 'GET',
      url: '/api/vipaa/v1/tts/voices?locale=zh-CN',
    });
    expect(unauthRes.statusCode).toBe(401);

    const forbiddenRes = await app.inject({
      method: 'POST',
      url: '/api/vipaa/v1/creator/tasks/tsk123456789/steps/stp123456789/tts/generate',
      headers: AUTH_HEADERS,
      payload: {},
    });
    expect(forbiddenRes.statusCode).toBe(403);
    expect(forbiddenRes.json().error.code).toBe('TASK_GROUP_FORBIDDEN');

    const unsupportedRes = await app.inject({
      method: 'POST',
      url: '/api/vipaa/v1/creator/tasks/tsk123456789/steps/stp123456789/tts/generate',
      headers: AUTH_HEADERS,
      payload: {},
    });
    expect(unsupportedRes.statusCode).toBe(400);
    expect(unsupportedRes.json().error.code).toBe('TTS_UNSUPPORTED_SUBCATEGORY');

    await app.close();
  });

  it('GET /api/vipaa/v1/tasks/:taskId/steps/:stepId/tts-url returns presigned audio_url or null', async () => {
    const deps = makeDeps();
    const app = await buildApp(deps);

    const okRes = await app.inject({
      method: 'GET',
      url: '/api/vipaa/v1/tasks/tsk123456789/steps/stp123456789/tts-url',
      headers: AUTH_HEADERS,
    });
    expect(okRes.statusCode).toBe(200);
    expect(deps.taskAudioService?.getTaskStepPlaybackUrl).toHaveBeenCalledWith(
      'acc123456789',
      'tsk123456789',
      'stp123456789',
    );
    expect(okRes.json()).toEqual({
      status: 'READY',
      audio_url: 'https://s3.example.com/tts/shared/hash123.mp3?sig=abc',
      duration_ms: 3600,
      voice_code: 'ZH_FEMALE_STANDARD',
    });

    await app.close();
  });
});
