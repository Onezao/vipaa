/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import Fastify, { type FastifyInstance } from 'fastify';
import type { UserProfileRow } from '@topeetop/vipaa-core';

jest.mock('cookie', () => ({
  parse: () => ({}),
  parseCookie: () => ({}),
  serialize: () => '',
  stringifyCookie: () => '',
}));
import { createAuthGuard } from '../src/plugins/authGuard.js';
import { registerErrorHandler } from '../src/plugins/errorHandler.js';
import { registerContentRoutes } from '../src/routes/contentRoutes.js';
import { registerLibraryRoutes } from '../src/routes/libraryRoutes.js';
import { registerStudyRoutes } from '../src/routes/studyRoutes.js';
import type { BackendDeps } from '../src/types/deps.js';

function createTestApp(deps: BackendDeps): FastifyInstance {
  const app = Fastify({ logger: false });
  registerErrorHandler(app);
  const authGuard = createAuthGuard(deps);
  registerStudyRoutes(app, deps, authGuard);
  registerContentRoutes(app, deps, authGuard);
  registerLibraryRoutes(app, deps, authGuard);
  return app;
}

function makeBaseDeps(overrides: Partial<BackendDeps> = {}): BackendDeps {
  return {
    verifyAccessToken: jest.fn().mockResolvedValue({ accountId: 'acc123456789' }),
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
    taskGroupService: {
      createTaskGroup: jest.fn().mockResolvedValue({
        taskGroup: { id: 'grp123456789', title: 'Unit 1', status: 'DRAFT' },
        tasks: [],
      }),
      publishTaskGroup: jest.fn().mockResolvedValue({
        id: 'grp123456789',
        status: 'PUBLISHED',
      }),
      takedownTaskGroup: jest.fn().mockResolvedValue({
        id: 'grp123456789',
        status: 'TAKEDOWN',
      }),
      republishTaskGroup: jest.fn().mockResolvedValue({
        id: 'grp123456789',
        status: 'PUBLISHED',
      }),
      deleteTaskGroup: jest.fn().mockResolvedValue({ deleted: true }),
      batchAppendTasks: jest.fn().mockResolvedValue({
        duplicateCount: 0,
        newCount: 1,
        dryRun: false,
        appendedIds: ['tsk123456789'],
      }),
      hotUpdateTask: jest.fn().mockResolvedValue({
        task: { id: 'tsk123456789', title: 'Updated' },
        step: { id: 'stp123456789' },
      }),
      removeTask: jest.fn().mockResolvedValue({
        taskId: 'tsk123456789',
        removedMode: 'SOFT',
      }),
      reorderTasks: jest.fn().mockResolvedValue({ reorderedCount: 2 }),
    },
    subscriptionCodeService: {
      generateCode: jest.fn().mockResolvedValue({
        id: 'cod123456789',
        code: 'ABCD2345',
        code_type: 'LIMITED_SHARED',
        status: 'ACTIVE',
      }),
      revokeCode: jest.fn().mockResolvedValue({
        id: 'cod123456789',
        status: 'REVOKED',
      }),
      listCodes: jest.fn().mockResolvedValue([]),
      redeemCode: jest.fn().mockResolvedValue({
        taskGroupId: 'grp123456789',
        title: 'Unit 1',
        isNewSubscription: true,
        isRestored: false,
      }),
    },
    subscriptionLibraryService: {
      listOfficialStarterGroups: jest.fn().mockResolvedValue([]),
      joinStarterGroup: jest.fn().mockResolvedValue({
        taskGroupId: 'grp123456789',
        firstTaskId: 'tsk123456789',
        isNewSubscription: true,
      }),
      selfSubscribe: jest.fn().mockResolvedValue({
        taskGroupId: 'grp123456789',
        isNewSubscription: true,
      }),
      getLibraryShelf: jest.fn().mockResolvedValue({
        active: [],
        unsubscribed: [],
      }),
      togglePin: jest.fn().mockResolvedValue({
        id: 'sub123456789',
        is_pinned: true,
      }),
      ackNewTasks: jest.fn().mockResolvedValue({
        id: 'sub123456789',
      }),
      unsubscribe: jest.fn().mockResolvedValue({
        id: 'sub123456789',
        status: 'UNSUBSCRIBED',
      }),
      restoreSubscription: jest.fn().mockResolvedValue({
        id: 'sub123456789',
        status: 'SUBSCRIBED',
      }),
    },
    ...overrides,
  };
}

const AUTH_HEADERS = {
  authorization: 'Bearer valid-test-token',
};

describe('vipaa-backend business routes (study, content, library)', () => {
  describe('studyRoutes', () => {
    it('returns today queue for authenticated account', async () => {
      const deps = makeBaseDeps();
      const app = createTestApp(deps);

      const response = await app.inject({
        method: 'GET',
        url: '/api/v1/study/today-queue',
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
    });

    it('validates heartbeat payload and accepts valid heartbeat', async () => {
      const deps = makeBaseDeps();
      const app = createTestApp(deps);

      const badResponse = await app.inject({
        method: 'POST',
        url: '/api/v1/study/heartbeat',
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
        url: '/api/v1/study/heartbeat',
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
    });

    it('enforces study settings bounds (1..30 new, 5..100 review)', async () => {
      const deps = makeBaseDeps();
      const app = createTestApp(deps);

      const tooLowNew = await app.inject({
        method: 'PATCH',
        url: '/api/v1/me/study-settings',
        headers: AUTH_HEADERS,
        payload: { daily_new_limit: 0, daily_review_limit: 10 },
      });
      expect(tooLowNew.statusCode).toBe(400);

      const tooHighNew = await app.inject({
        method: 'PATCH',
        url: '/api/v1/me/study-settings',
        headers: AUTH_HEADERS,
        payload: { daily_new_limit: 31, daily_review_limit: 10 },
      });
      expect(tooHighNew.statusCode).toBe(400);

      const tooLowReview = await app.inject({
        method: 'PATCH',
        url: '/api/v1/me/study-settings',
        headers: AUTH_HEADERS,
        payload: { daily_new_limit: 5, daily_review_limit: 4 },
      });
      expect(tooLowReview.statusCode).toBe(400);

      const tooHighReview = await app.inject({
        method: 'PATCH',
        url: '/api/v1/me/study-settings',
        headers: AUTH_HEADERS,
        payload: { daily_new_limit: 5, daily_review_limit: 101 },
      });
      expect(tooHighReview.statusCode).toBe(400);

      const validResponse = await app.inject({
        method: 'PATCH',
        url: '/api/v1/me/study-settings',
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
    });

    it('supports defer-tail, extra-batch, and restart-review', async () => {
      const deps = makeBaseDeps();
      const app = createTestApp(deps);

      const deferResp = await app.inject({
        method: 'POST',
        url: '/api/v1/study/tasks/tsk123456789/defer-tail',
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
        url: '/api/v1/study/queue/extra-batch',
        headers: AUTH_HEADERS,
      });
      expect(extraResp.statusCode).toBe(200);
      expect(deps.studyQueueService?.requestExtraBatch).toHaveBeenCalledWith({
        accountId: 'acc123456789',
      });

      const restartResp = await app.inject({
        method: 'POST',
        url: '/api/v1/study/tasks/tsk123456789/restart-review',
        headers: AUTH_HEADERS,
      });
      expect(restartResp.statusCode).toBe(200);
      expect(deps.taskProgressService?.restartReview).toHaveBeenCalledWith({
        accountId: 'acc123456789',
        taskId: 'tsk123456789',
      });
    });
  });

  describe('contentRoutes', () => {
    it('supports create, publish, hot-update, reorder, and code generate/revoke', async () => {
      const deps = makeBaseDeps();
      const app = createTestApp(deps);

      const createResp = await app.inject({
        method: 'POST',
        url: '/api/v1/creator/task-groups',
        headers: AUTH_HEADERS,
        payload: {
          title: 'Unit 1',
          category: 'SPACED_REPETITION',
          min_review_rounds: 3,
          tasks: [
            {
              title: 'Lesson 1',
              capability_key: 'voice_recite',
              payload: { reference_text: 'Hello world' },
            },
          ],
        },
      });
      expect(createResp.statusCode).toBe(201);
      expect(deps.taskGroupService?.createTaskGroup).toHaveBeenCalledWith({
        creatorAccountId: 'acc123456789',
        title: 'Unit 1',
        category: 'SPACED_REPETITION',
        minReviewRounds: 3,
        tasks: [
          {
            title: 'Lesson 1',
            capabilityKey: 'voice_recite',
            payload: { reference_text: 'Hello world' },
          },
        ],
      });

      const publishResp = await app.inject({
        method: 'POST',
        url: '/api/v1/creator/task-groups/grp123456789/publish',
        headers: AUTH_HEADERS,
      });
      expect(publishResp.statusCode).toBe(200);
      expect(deps.taskGroupService?.publishTaskGroup).toHaveBeenCalledWith({
        creatorAccountId: 'acc123456789',
        taskGroupId: 'grp123456789',
      });

      const hotUpdateResp = await app.inject({
        method: 'PATCH',
        url: '/api/v1/creator/task-groups/grp123456789/tasks/tsk123456789',
        headers: AUTH_HEADERS,
        payload: {
          step_id: 'stp123456789',
          title: 'Updated',
          payload: { reference_text: 'Updated text' },
          confirm_large_diff: true,
        },
      });
      expect(hotUpdateResp.statusCode).toBe(200);
      expect(deps.taskGroupService?.hotUpdateTask).toHaveBeenCalledWith({
        creatorAccountId: 'acc123456789',
        taskGroupId: 'grp123456789',
        taskId: 'tsk123456789',
        stepId: 'stp123456789',
        title: 'Updated',
        payload: { reference_text: 'Updated text' },
        confirmLargeDiff: true,
      });

      const reorderResp = await app.inject({
        method: 'PUT',
        url: '/api/v1/creator/task-groups/grp123456789/tasks/reorder',
        headers: AUTH_HEADERS,
        payload: { task_ids: ['tsk000000002', 'tsk000000001'] },
      });
      expect(reorderResp.statusCode).toBe(200);
      expect(deps.taskGroupService?.reorderTasks).toHaveBeenCalledWith({
        creatorAccountId: 'acc123456789',
        taskGroupId: 'grp123456789',
        taskIds: ['tsk000000002', 'tsk000000001'],
      });

      const genCodeResp = await app.inject({
        method: 'POST',
        url: '/api/v1/creator/task-groups/grp123456789/codes',
        headers: AUTH_HEADERS,
        payload: {
          code_type: 'LIMITED_SHARED',
          max_uses: 10,
        },
      });
      expect(genCodeResp.statusCode).toBe(201);
      expect(deps.subscriptionCodeService?.generateCode).toHaveBeenCalledWith({
        creatorAccountId: 'acc123456789',
        taskGroupId: 'grp123456789',
        codeType: 'LIMITED_SHARED',
        maxUses: 10,
      });

      const revokeResp = await app.inject({
        method: 'POST',
        url: '/api/v1/creator/task-groups/grp123456789/codes/cod123456789/revoke',
        headers: AUTH_HEADERS,
      });
      expect(revokeResp.statusCode).toBe(200);
      expect(deps.subscriptionCodeService?.revokeCode).toHaveBeenCalledWith({
        creatorAccountId: 'acc123456789',
        taskGroupId: 'grp123456789',
        codeId: 'cod123456789',
      });
    });
  });

  describe('libraryRoutes', () => {
    it('supports starter join, shelf, pin, unsubscribe, and restore', async () => {
      const deps = makeBaseDeps();
      const app = createTestApp(deps);

      const joinResp = await app.inject({
        method: 'POST',
        url: '/api/v1/starter-groups/grp123456789/join',
        headers: AUTH_HEADERS,
      });
      expect(joinResp.statusCode).toBe(200);
      expect(deps.subscriptionLibraryService?.joinStarterGroup).toHaveBeenCalledWith({
        accountId: 'acc123456789',
        taskGroupId: 'grp123456789',
      });

      const shelfResp = await app.inject({
        method: 'GET',
        url: '/api/v1/library/subscriptions',
        headers: AUTH_HEADERS,
      });
      expect(shelfResp.statusCode).toBe(200);
      expect(deps.subscriptionLibraryService?.getLibraryShelf).toHaveBeenCalledWith({
        accountId: 'acc123456789',
      });

      const pinResp = await app.inject({
        method: 'POST',
        url: '/api/v1/library/subscriptions/grp123456789/pin',
        headers: AUTH_HEADERS,
        payload: { pinned: true },
      });
      expect(pinResp.statusCode).toBe(200);
      expect(deps.subscriptionLibraryService?.togglePin).toHaveBeenCalledWith({
        accountId: 'acc123456789',
        taskGroupId: 'grp123456789',
        pinned: true,
      });

      const unsubResp = await app.inject({
        method: 'DELETE',
        url: '/api/v1/library/subscriptions/grp123456789',
        headers: AUTH_HEADERS,
      });
      expect(unsubResp.statusCode).toBe(200);
      expect(deps.subscriptionLibraryService?.unsubscribe).toHaveBeenCalledWith({
        accountId: 'acc123456789',
        taskGroupId: 'grp123456789',
      });

      const restoreResp = await app.inject({
        method: 'POST',
        url: '/api/v1/library/subscriptions/grp123456789/restore',
        headers: AUTH_HEADERS,
      });
      expect(restoreResp.statusCode).toBe(200);
      expect(
        deps.subscriptionLibraryService?.restoreSubscription,
      ).toHaveBeenCalledWith({
        accountId: 'acc123456789',
        taskGroupId: 'grp123456789',
      });
    });

    it('returns 429 RATE_LIMIT_EXCEEDED on the 11th redeem within 1 minute', async () => {
      const deps = makeBaseDeps();
      const app = createTestApp(deps);

      for (let i = 0; i < 10; i += 1) {
        const resp = await app.inject({
          method: 'POST',
          url: '/api/v1/subscriptions/redeem',
          headers: AUTH_HEADERS,
          payload: { code: 'ABCD2345' },
        });
        expect(resp.statusCode).toBe(200);
      }

      const eleventh = await app.inject({
        method: 'POST',
        url: '/api/v1/subscriptions/redeem',
        headers: AUTH_HEADERS,
        payload: { code: 'ABCD2345' },
      });

      expect(eleventh.statusCode).toBe(429);
      expect(eleventh.json().error.code).toBe('RATE_LIMIT_EXCEEDED');
      expect(deps.subscriptionCodeService?.redeemCode).toHaveBeenCalledTimes(10);
    });
  });
});
