/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

jest.mock('cookie', () => ({
  parseCookie: jest.fn(() => ({})),
  stringifySetCookie: jest.fn(() => ''),
}));

import Fastify, { type FastifyInstance } from 'fastify';
import { ApiError } from '@topeetop/shared-core';
import type { UserProfileRow } from '@topeetop/vipaa-core';
import { createAuthGuard } from '../src/plugins/authGuard.js';
import { registerErrorHandler } from '../src/plugins/errorHandler.js';
import { registerAttemptRoutes } from '../src/routes/attemptRoutes.js';
import { registerMediaRoutes } from '../src/routes/mediaRoutes.js';
import { registerStatsRoutes } from '../src/routes/statsRoutes.js';
import type { BackendDeps } from '../src/types/deps.js';

function createTestApp(deps: BackendDeps): FastifyInstance {
  const app = Fastify({ logger: false });
  registerErrorHandler(app);
  const authGuard = createAuthGuard(deps);
  registerMediaRoutes(app, deps, authGuard);
  registerAttemptRoutes(app, deps, authGuard);
  registerStatsRoutes(app, deps, authGuard);
  return app;
}

function makeBaseDeps(overrides: Partial<BackendDeps> = {}): BackendDeps {
  return {
    verifyAccessToken: jest.fn().mockResolvedValue({ accountId: 'acc123456789' }),
    accountLifecycleService: {
      requestAccountDeletion: jest.fn(),
      getAccountStatus: jest.fn().mockResolvedValue('ACTIVE'),
    },
    quotaAndBreakerService: {
      checkLearnerQuota: jest.fn().mockResolvedValue({
        source: 'DAILY_FREE',
        allowed: true,
        remaining: 10,
        limit: 12,
      }),
      isCircuitBreakerOpen: jest.fn().mockResolvedValue(false),
      getSystemConfig: jest.fn(),
    },
    mediaService: {
      presignUpload: jest.fn().mockResolvedValue({
        mediaKey: 'media/acc123456789/abc.m4a',
        uploadUrl: 'https://s3.example.com/upload',
        expiresInSec: 300,
        placeholderId: 'plh123456789',
      }),
      presignReadUrl: jest.fn(),
    },
    gradingOrchestratorService: {
      submitGrading: jest.fn(),
      applyManualOverride: jest.fn().mockResolvedValue({
        attemptId: 'att123456789',
        status: 'MANUAL_PASSED',
        manualOverride: true,
      }),
      submitSelfCheck: jest.fn().mockResolvedValue({
        attemptId: 'att987654321',
        replayed: false,
        status: 'SELF_CHECKED',
      }),
    },
    studyStatsService: {
      getOverview: jest.fn().mockResolvedValue({
        today: '2026-12-27',
        days: 100,
        current_streak_days: 3,
        today_effective_study_sec: 240,
        today_remaining_sec_to_light: 0,
        heatmap: [],
      }),
    },
    studyRecordQueryService: {
      listRecords: jest.fn().mockResolvedValue({
        items: [],
        next_cursor: null,
      }),
      getRecordDetail: jest.fn().mockResolvedValue({
        attempt_id: 'att123456789',
        task_id: 'tsk123456789',
        task_group_id: 'grp123456789',
        task_group_title: 'Test Group',
        capability_key: 'voice_recite',
        practice_mode: 'PLANNED',
        status: 'PASSED',
        ai_score: 92,
        ai_passed: true,
        has_mistakes: false,
        manual_override: false,
        manual_override_reason: null,
        manual_override_at: null,
        is_task_removed: false,
        is_group_unsubscribed: false,
        consumption: {
          audio_duration_sec: 15,
          photo_count: null,
          quota_source: 'DAILY_FREE',
        },
        media_status: 'AVAILABLE',
        media_urls: [],
        task_content_snapshot: {},
        ai_raw_result: null,
        created_at: '2026-12-27T10:00:00.000Z',
      }),
    },
    ...overrides,
  };
}

const AUTH_HEADERS = {
  authorization: 'Bearer valid-test-token',
};

describe('vipaa-backend core routes (media, attempt, stats)', () => {
  it('returns 401 when Bearer token is missing', async () => {
    const app = createTestApp(makeBaseDeps());
    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/stats/overview',
    });

    expect(response.statusCode).toBe(401);
    expect(response.json().error.code).toBe('UNAUTHORIZED');
    await app.close();
  });

  it('returns 403 ACCOUNT_BANNED when profile is BANNED', async () => {
    const app = createTestApp(
      makeBaseDeps({
        accountLifecycleService: {
          requestAccountDeletion: jest.fn(),
          getAccountStatus: jest.fn().mockResolvedValue('BANNED'),
        },
      }),
    );

    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/stats/overview',
      headers: AUTH_HEADERS,
    });

    expect(response.statusCode).toBe(403);
    expect(response.json().error.code).toBe('ACCOUNT_BANNED');
    await app.close();
  });

  it('returns 403 ACCOUNT_DELETED when profile is DELETING', async () => {
    const app = createTestApp(
      makeBaseDeps({
        accountLifecycleService: {
          requestAccountDeletion: jest.fn(),
          getAccountStatus: jest.fn().mockResolvedValue('DELETING'),
        },
      }),
    );

    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/stats/overview',
      headers: AUTH_HEADERS,
    });

    expect(response.statusCode).toBe(403);
    expect(response.json().error.code).toBe('ACCOUNT_DELETED');
    await app.close();
  });

  it('returns 503 AI_CIRCUIT_BREAKER_OPEN on media presign when breaker is open', async () => {
    const presignUpload = jest.fn();
    const app = createTestApp(
      makeBaseDeps({
        quotaAndBreakerService: {
          checkLearnerQuota: jest.fn().mockResolvedValue({
            source: 'SELF_CHECKED',
            allowed: false,
            reason: 'CIRCUIT_OPEN',
            remaining: 0,
            limit: 12,
          }),
          isCircuitBreakerOpen: jest.fn().mockResolvedValue(true),
          getSystemConfig: jest.fn(),
        },
        mediaService: {
          presignUpload,
          presignReadUrl: jest.fn(),
        },
      }),
    );

    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/media/presign-upload',
      headers: AUTH_HEADERS,
      payload: {
        purpose: 'VISION_PHOTO',
        content_type: 'image/jpeg',
        size_bytes: 1024,
      },
    });

    expect(response.statusCode).toBe(503);
    expect(response.json().error.code).toBe('AI_CIRCUIT_BREAKER_OPEN');
    expect(presignUpload).not.toHaveBeenCalled();
    await app.close();
  });

  it('returns 200 with presigned upload fields when quota allows', async () => {
    const deps = makeBaseDeps();
    const app = createTestApp(deps);

    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/media/presign-upload',
      headers: AUTH_HEADERS,
      payload: {
        purpose: 'RECITE_AUDIO',
        content_type: 'audio/mp4',
        size_bytes: 2048,
      },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      media_key: 'media/acc123456789/abc.m4a',
      upload_url: 'https://s3.example.com/upload',
      expires_in_sec: 300,
      placeholder_id: 'plh123456789',
    });
    expect(deps.quotaAndBreakerService?.checkLearnerQuota).toHaveBeenCalledWith(
      'acc123456789',
      'VOICE_SECONDS',
      1,
    );
    await app.close();
  });

  it('returns 200 on manual-override', async () => {
    const deps = makeBaseDeps();
    const app = createTestApp(deps);

    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/attempts/att123456789/manual-override',
      headers: AUTH_HEADERS,
      payload: { reason: 'ASR_FALSE_NEGATIVE' },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      attemptId: 'att123456789',
      status: 'MANUAL_PASSED',
      manualOverride: true,
    });
    expect(
      deps.gradingOrchestratorService?.applyManualOverride,
    ).toHaveBeenCalledWith({
      accountId: 'acc123456789',
      attemptId: 'att123456789',
      reason: 'ASR_FALSE_NEGATIVE',
    });
    await app.close();
  });

  it('returns 400 VALIDATION_ERROR on invalid self-check payload', async () => {
    const app = createTestApp(makeBaseDeps());

    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/attempts/self-check',
      headers: AUTH_HEADERS,
      payload: {
        task_group_id: 'grp123456789',
        capability_key: 'invalid_capability',
      },
    });

    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe('VALIDATION_ERROR');
    await app.close();
  });

  it('passes days=14 and defaults to days=100 on stats overview', async () => {
    const deps = makeBaseDeps();
    const app = createTestApp(deps);

    const res14 = await app.inject({
      method: 'GET',
      url: '/api/v1/stats/overview?days=14',
      headers: AUTH_HEADERS,
    });
    expect(res14.statusCode).toBe(200);
    expect(deps.studyStatsService?.getOverview).toHaveBeenNthCalledWith(1, {
      accountId: 'acc123456789',
      days: 14,
    });

    const resDefault = await app.inject({
      method: 'GET',
      url: '/api/v1/stats/overview',
      headers: AUTH_HEADERS,
    });
    expect(resDefault.statusCode).toBe(200);
    expect(deps.studyStatsService?.getOverview).toHaveBeenNthCalledWith(2, {
      accountId: 'acc123456789',
      days: 100,
    });

    await app.close();
  });

  it('forwards records list query and returns 404 on IDOR record detail lookup', async () => {
    const deps = makeBaseDeps({
      studyRecordQueryService: {
        listRecords: jest.fn().mockResolvedValue({
          items: [],
          next_cursor: 'cur_next',
        }),
        getRecordDetail: jest
          .fn()
          .mockRejectedValue(
            new ApiError('Study record not found', 404, 'RECORD_NOT_FOUND'),
          ),
      },
    });
    const app = createTestApp(deps);

    const listRes = await app.inject({
      method: 'GET',
      url: '/api/v1/records?filter=MISTAKES_DEDUPED&date=2026-12-27&limit=10',
      headers: AUTH_HEADERS,
    });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.json()).toEqual({ items: [], next_cursor: 'cur_next' });
    expect(deps.studyRecordQueryService?.listRecords).toHaveBeenCalledWith({
      accountId: 'acc123456789',
      filter: 'MISTAKES_DEDUPED',
      date: '2026-12-27',
      cursor: undefined,
      limit: 10,
    });

    const detailRes = await app.inject({
      method: 'GET',
      url: '/api/v1/records/other1234567',
      headers: AUTH_HEADERS,
    });
    expect(detailRes.statusCode).toBe(404);
    expect(detailRes.json().error.code).toBe('RECORD_NOT_FOUND');

    await app.close();
  });
});
