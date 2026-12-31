/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError } from '@topeetop/shared-core';
import type { StudyTaskDetail, UserProfileRow } from '@topeetop/vipaa-core';
import { buildApp } from '../../src/app.js';
import type { BackendDeps } from '../../src/composition/backend.composition.js';

const AUTH_HEADERS = {
  authorization: 'Bearer valid-test-token',
};

const STUDY_TASK_DETAIL: StudyTaskDetail = {
  taskId: 'tsk123456789',
  taskGroupId: 'grp123456789',
  taskGroupTitle: 'Primary school poems',
  taskTitle: 'Wang Lu Shan Pu Bu',
  category: 'SPACED_REPETITION',
  capabilityKey: 'voice_recite',
  stepId: 'stp123456789',
  stepOrder: 1,
  promptText: 'Zhao xiang lu sheng zi yan',
};

function makeBaseDeps(overrides: Partial<BackendDeps> = {}): BackendDeps {
  return {
    verifyAccessToken: jest.fn().mockResolvedValue({ accountId: 'acc123456789' }),
    loadStudyTaskDetail: jest.fn().mockResolvedValue(STUDY_TASK_DETAIL),
    accountLifecycleService: {
      requestAccountDeletion: jest.fn(),
      getAccountStatus: jest.fn().mockResolvedValue('ACTIVE'),
    },
    studyQueueService: {
      buildTodayQueue: jest.fn().mockResolvedValue({
        studyDate: '2026-12-27',
        reviewItems: [],
        newItems: [],
        completedCount: 0,
        totalCount: 0,
        overflowReviewCount: 0,
        canExtraBatch: false,
        allPlannedCleared: false,
        effectiveStudySec: 0,
        dailyNewLimit: 2,
        dailyReviewLimit: 5,
        extraReviewSlots: 0,
        extraNewSlots: 0,
        totalDueReviewCount: 0,
        totalUnstartedNewCount: 0,
      }),
      requestExtraBatch: jest.fn().mockResolvedValue({
        studyDate: '2026-12-27',
        reviewItems: [],
        newItems: [],
        completedCount: 0,
        totalCount: 0,
        overflowReviewCount: 0,
        canExtraBatch: false,
        allPlannedCleared: false,
        effectiveStudySec: 0,
        dailyNewLimit: 2,
        dailyReviewLimit: 5,
        extraReviewSlots: 0,
        extraNewSlots: 5,
        totalDueReviewCount: 0,
        totalUnstartedNewCount: 0,
        addedReviewCount: 0,
        addedNewCount: 5,
      }),
      updateStudySettings: jest.fn().mockResolvedValue({
        account_id: 'acc123456789',
        daily_new_limit: 5,
        daily_review_limit: 20,
        fuzzy_pinyin_enabled: true,
      } as UserProfileRow),
    },
    taskProgressService: {
      deferToTail: jest.fn().mockResolvedValue({
        progress: { id: 'prg123456789' },
        deferredToTailDate: '2026-12-27',
      }),
      restartReview: jest.fn().mockResolvedValue({
        progress: { id: 'prg123456789' },
        outcome: 'REVIEW_RESTARTED',
        nextDueDate: '2026-12-28',
      }),
    },
    studyHeartbeatService: {
      recordHeartbeat: jest.fn().mockResolvedValue({
        applied: true,
        duplicated: false,
        studyDate: '2026-12-27',
        effectiveStudySec: 30,
        heatmapLevel: 0,
        clampedDeltaSec: 30,
      }),
    },
    ...overrides,
  };
}

describe('study.routes (/api/vipaa/v1/study/* and /api/vipaa/v1/me/study-settings)', () => {
  it('returns today queue for authenticated account', async () => {
    const deps = makeBaseDeps();
    const app = await buildApp(deps);

    const response = await app.inject({
      method: 'GET',
      url: '/api/vipaa/v1/study/today-queue',
      headers: AUTH_HEADERS,
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      studyDate: '2026-12-27',
      dailyNewLimit: 2,
      dailyReviewLimit: 5,
    });
    expect(deps.studyQueueService?.buildTodayQueue).toHaveBeenCalledWith({
      accountId: 'acc123456789',
    });
    await app.close();
  });

  it('validates heartbeat payload and accepts valid heartbeat', async () => {
    const deps = makeBaseDeps();
    const app = await buildApp(deps);

    const badResponse = await app.inject({
      method: 'POST',
      url: '/api/vipaa/v1/study/heartbeat',
      headers: AUTH_HEADERS,
      payload: {
        batch_id: 'hb-1',
        study_date: '2026/12/27',
        delta_sec: 120,
      },
    });
    expect(badResponse.statusCode).toBe(400);
    expect(badResponse.json().error.code).toBe('VALIDATION_ERROR');

    const okResponse = await app.inject({
      method: 'POST',
      url: '/api/vipaa/v1/study/heartbeat',
      headers: AUTH_HEADERS,
      payload: {
        batch_id: 'hb-1',
        study_date: '2026-12-27',
        delta_sec: 30,
      },
    });
    expect(okResponse.statusCode).toBe(200);
    expect(deps.studyHeartbeatService?.recordHeartbeat).toHaveBeenCalledWith({
      accountId: 'acc123456789',
      batchId: 'hb-1',
      studyDate: '2026-12-27',
      deltaSec: 30,
    });
    await app.close();
  });

  it('enforces study settings bounds (1..30 new, 5..100 review)', async () => {
    const deps = makeBaseDeps();
    const app = await buildApp(deps);

    const tooLowNew = await app.inject({
      method: 'PATCH',
      url: '/api/vipaa/v1/me/study-settings',
      headers: AUTH_HEADERS,
      payload: { daily_new_limit: 0, daily_review_limit: 10 },
    });
    expect(tooLowNew.statusCode).toBe(400);

    const tooHighNew = await app.inject({
      method: 'PATCH',
      url: '/api/vipaa/v1/me/study-settings',
      headers: AUTH_HEADERS,
      payload: { daily_new_limit: 31, daily_review_limit: 10 },
    });
    expect(tooHighNew.statusCode).toBe(400);

    const tooLowReview = await app.inject({
      method: 'PATCH',
      url: '/api/vipaa/v1/me/study-settings',
      headers: AUTH_HEADERS,
      payload: { daily_new_limit: 5, daily_review_limit: 4 },
    });
    expect(tooLowReview.statusCode).toBe(400);

    const tooHighReview = await app.inject({
      method: 'PATCH',
      url: '/api/vipaa/v1/me/study-settings',
      headers: AUTH_HEADERS,
      payload: { daily_new_limit: 5, daily_review_limit: 101 },
    });
    expect(tooHighReview.statusCode).toBe(400);

    const validResponse = await app.inject({
      method: 'PATCH',
      url: '/api/vipaa/v1/me/study-settings',
      headers: AUTH_HEADERS,
      payload: {
        daily_new_limit: 5,
        daily_review_limit: 20,
        fuzzy_pinyin_enabled: true,
      },
    });
    expect(validResponse.statusCode).toBe(200);
    expect(deps.studyQueueService?.updateStudySettings).toHaveBeenCalledWith({
      accountId: 'acc123456789',
      dailyNewLimit: 5,
      dailyReviewLimit: 20,
      fuzzyPinyinEnabled: true,
    });
    await app.close();
  });

  it('supports defer-tail, extra-batch, and restart-review', async () => {
    const deps = makeBaseDeps();
    const app = await buildApp(deps);

    const deferResp = await app.inject({
      method: 'POST',
      url: '/api/vipaa/v1/study/tasks/tsk123456789/defer-tail',
      headers: AUTH_HEADERS,
      payload: { task_group_id: 'grp123456789' },
    });
    expect(deferResp.statusCode).toBe(200);
    expect(deps.taskProgressService?.deferToTail).toHaveBeenCalledWith({
      accountId: 'acc123456789',
      taskId: 'tsk123456789',
      taskGroupId: 'grp123456789',
    });

    const extraResp = await app.inject({
      method: 'POST',
      url: '/api/vipaa/v1/study/queue/extra-batch',
      headers: AUTH_HEADERS,
    });
    expect(extraResp.statusCode).toBe(200);
    expect(deps.studyQueueService?.requestExtraBatch).toHaveBeenCalledWith({
      accountId: 'acc123456789',
    });

    const restartResp = await app.inject({
      method: 'POST',
      url: '/api/vipaa/v1/study/tasks/tsk123456789/restart-review',
      headers: AUTH_HEADERS,
    });
    expect(restartResp.statusCode).toBe(200);
    expect(deps.taskProgressService?.restartReview).toHaveBeenCalledWith({
      accountId: 'acc123456789',
      taskId: 'tsk123456789',
    });
    await app.close();
  });

  it('returns study task detail for authenticated account', async () => {
    const deps = makeBaseDeps();
    const app = await buildApp(deps);

    const response = await app.inject({
      method: 'GET',
      url: '/api/vipaa/v1/study/tasks/tsk123456789',
      headers: AUTH_HEADERS,
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual(STUDY_TASK_DETAIL);
    expect(deps.loadStudyTaskDetail).toHaveBeenCalledWith({
      accountId: 'acc123456789',
      taskId: 'tsk123456789',
    });
    await app.close();
  });

  it('requires authentication for study task detail', async () => {
    const deps = makeBaseDeps();
    const app = await buildApp(deps);

    const response = await app.inject({
      method: 'GET',
      url: '/api/vipaa/v1/study/tasks/tsk123456789',
    });

    expect(response.statusCode).toBe(401);
    expect(response.json().error.code).toBe('UNAUTHORIZED');
    expect(deps.loadStudyTaskDetail).not.toHaveBeenCalled();
    await app.close();
  });

  it('propagates 403 and 404 ApiErrors from loadStudyTaskDetail', async () => {
    const loadStudyTaskDetail = jest
      .fn()
      .mockRejectedValueOnce(
        new ApiError('Account does not have access to this task', 403, 'FORBIDDEN'),
      )
      .mockRejectedValueOnce(
        new ApiError('Task not found', 404, 'TASK_NOT_FOUND'),
      );
    const deps = makeBaseDeps({ loadStudyTaskDetail });
    const app = await buildApp(deps);

    const forbidden = await app.inject({
      method: 'GET',
      url: '/api/vipaa/v1/study/tasks/tsk123456789',
      headers: AUTH_HEADERS,
    });
    expect(forbidden.statusCode).toBe(403);
    expect(forbidden.json().error.code).toBe('FORBIDDEN');

    const notFound = await app.inject({
      method: 'GET',
      url: '/api/vipaa/v1/study/tasks/tsk123456789',
      headers: AUTH_HEADERS,
    });
    expect(notFound.statusCode).toBe(404);
    expect(notFound.json().error.code).toBe('TASK_NOT_FOUND');
    await app.close();
  });

  it('returns 503 SERVICE_UNAVAILABLE when loadStudyTaskDetail is unavailable', async () => {
    const deps = makeBaseDeps({ loadStudyTaskDetail: undefined });
    const app = await buildApp(deps);

    const response = await app.inject({
      method: 'GET',
      url: '/api/vipaa/v1/study/tasks/tsk123456789',
      headers: AUTH_HEADERS,
    });

    expect(response.statusCode).toBe(503);
    expect(response.json().error.code).toBe('SERVICE_UNAVAILABLE');
    await app.close();
  });
});
