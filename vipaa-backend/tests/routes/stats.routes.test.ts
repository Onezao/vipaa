/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError } from '@topeetop/shared-core';
import { buildApp } from '../../src/app.js';
import type { BackendDeps } from '../../src/composition/backend.composition.js';

const AUTH_HEADERS = {
  authorization: 'Bearer valid-test-token',
};

function makeBaseDeps(overrides: Partial<BackendDeps> = {}): BackendDeps {
  return {
    verifyAccessToken: jest.fn().mockResolvedValue({ accountId: 'acc123456789' }),
    accountLifecycleService: {
      requestAccountDeletion: jest.fn(),
      getAccountStatus: jest.fn().mockResolvedValue('ACTIVE'),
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

describe('stats.routes (/api/vipaa/v1/stats/* and /api/vipaa/v1/records/*)', () => {
  it('returns 401 when Bearer token is missing', async () => {
    const app = await buildApp(makeBaseDeps());
    const response = await app.inject({
      method: 'GET',
      url: '/api/vipaa/v1/stats/overview',
    });

    expect(response.statusCode).toBe(401);
    expect(response.json().error.code).toBe('UNAUTHORIZED');
    await app.close();
  });

  it('returns 403 ACCOUNT_BANNED when profile is BANNED', async () => {
    const app = await buildApp(
      makeBaseDeps({
        accountLifecycleService: {
          requestAccountDeletion: jest.fn(),
          getAccountStatus: jest.fn().mockResolvedValue('BANNED'),
        },
      }),
    );

    const response = await app.inject({
      method: 'GET',
      url: '/api/vipaa/v1/stats/overview',
      headers: AUTH_HEADERS,
    });

    expect(response.statusCode).toBe(403);
    expect(response.json().error.code).toBe('ACCOUNT_BANNED');
    await app.close();
  });

  it('returns 403 ACCOUNT_DELETED when profile is DELETING', async () => {
    const app = await buildApp(
      makeBaseDeps({
        accountLifecycleService: {
          requestAccountDeletion: jest.fn(),
          getAccountStatus: jest.fn().mockResolvedValue('DELETING'),
        },
      }),
    );

    const response = await app.inject({
      method: 'GET',
      url: '/api/vipaa/v1/stats/overview',
      headers: AUTH_HEADERS,
    });

    expect(response.statusCode).toBe(403);
    expect(response.json().error.code).toBe('ACCOUNT_DELETED');
    await app.close();
  });

  it('passes days=14 and defaults to days=100 on stats overview', async () => {
    const deps = makeBaseDeps();
    const app = await buildApp(deps);

    const res14 = await app.inject({
      method: 'GET',
      url: '/api/vipaa/v1/stats/overview?days=14',
      headers: AUTH_HEADERS,
    });
    expect(res14.statusCode).toBe(200);
    expect(deps.studyStatsService?.getOverview).toHaveBeenNthCalledWith(1, {
      accountId: 'acc123456789',
      days: 14,
    });

    const resDefault = await app.inject({
      method: 'GET',
      url: '/api/vipaa/v1/stats/overview',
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
    const app = await buildApp(deps);

    const listRes = await app.inject({
      method: 'GET',
      url: '/api/vipaa/v1/records?filter=MISTAKES_DEDUPED&date=2026-12-27&limit=10',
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
      url: '/api/vipaa/v1/records/other1234567',
      headers: AUTH_HEADERS,
    });
    expect(detailRes.statusCode).toBe(404);
    expect(detailRes.json().error.code).toBe('RECORD_NOT_FOUND');

    await app.close();
  });
});
