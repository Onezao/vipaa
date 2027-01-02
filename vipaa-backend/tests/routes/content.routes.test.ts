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
      listGroupTasks: jest.fn().mockResolvedValue({
        taskGroup: { id: 'grp123456789', title: 'Unit 1', status: 'DRAFT' },
        tasks: [],
      }),
      listManagedGroups: jest.fn().mockResolvedValue([]),
      updateTaskGroupMeta: jest.fn().mockResolvedValue({
        id: 'grp123456789',
        title: 'Unit 1',
        subject: 'MATH',
        min_review_rounds: 3,
      }),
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
    ...overrides,
  };
}

describe('content.routes (/api/vipaa/v1/creator/task-groups/*)', () => {
  it('supports create, publish, hot-update, reorder, and code generate/revoke', async () => {
    const deps = makeBaseDeps();
    const app = await buildApp(deps);

    const createResp = await app.inject({
      method: 'POST',
      url: '/api/vipaa/v1/creator/task-groups',
      headers: AUTH_HEADERS,
      payload: {
        title: 'Unit 1',
        category: 'SPACED_REPETITION',
        subject: 'CHINESE',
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
      subject: 'CHINESE',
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
      url: '/api/vipaa/v1/creator/task-groups/grp123456789/publish',
      headers: AUTH_HEADERS,
    });
    expect(publishResp.statusCode).toBe(200);
    expect(deps.taskGroupService?.publishTaskGroup).toHaveBeenCalledWith({
      creatorAccountId: 'acc123456789',
      taskGroupId: 'grp123456789',
    });

    const hotUpdateResp = await app.inject({
      method: 'PATCH',
      url: '/api/vipaa/v1/creator/task-groups/grp123456789/tasks/tsk123456789',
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
      url: '/api/vipaa/v1/creator/task-groups/grp123456789/tasks/reorder',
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
      url: '/api/vipaa/v1/creator/task-groups/grp123456789/codes',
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
      url: '/api/vipaa/v1/creator/task-groups/grp123456789/codes/cod123456789/revoke',
      headers: AUTH_HEADERS,
    });
    expect(revokeResp.statusCode).toBe(200);
    expect(deps.subscriptionCodeService?.revokeCode).toHaveBeenCalledWith({
      creatorAccountId: 'acc123456789',
      taskGroupId: 'grp123456789',
      codeId: 'cod123456789',
    });

    await app.close();
  });

  describe('subject catalog and group meta updates', () => {
    it('rejects create requests without subject or with a subject outside the catalog', async () => {
      const deps = makeBaseDeps();
      const app = await buildApp(deps);

      const missing = await app.inject({
        method: 'POST',
        url: '/api/vipaa/v1/creator/task-groups',
        headers: AUTH_HEADERS,
        payload: { title: 'Unit 1', category: 'SPACED_REPETITION' },
      });
      expect(missing.statusCode).toBe(400);
      expect(deps.taskGroupService?.createTaskGroup).not.toHaveBeenCalled();

      const invalid = await app.inject({
        method: 'POST',
        url: '/api/vipaa/v1/creator/task-groups',
        headers: AUTH_HEADERS,
        payload: { title: 'Unit 1', category: 'SPACED_REPETITION', subject: 'literature' },
      });
      expect(invalid.statusCode).toBe(400);
      expect(deps.taskGroupService?.createTaskGroup).not.toHaveBeenCalled();
      await app.close();
    });

    it('updates group meta via PATCH and maps fields to the service', async () => {
      const deps = makeBaseDeps();
      const app = await buildApp(deps);

      const res = await app.inject({
        method: 'PATCH',
        url: '/api/vipaa/v1/creator/task-groups/grp123456789',
        headers: AUTH_HEADERS,
        payload: { subject: 'MATH', min_review_rounds: 3 },
      });

      expect(res.statusCode).toBe(200);
      expect(deps.taskGroupService?.updateTaskGroupMeta).toHaveBeenCalledWith({
        creatorAccountId: 'acc123456789',
        taskGroupId: 'grp123456789',
        subject: 'MATH',
        minReviewRounds: 3,
      });
      await app.close();
    });

    it('rejects PATCH with an out-of-catalog subject or an empty body', async () => {
      const deps = makeBaseDeps();
      const app = await buildApp(deps);

      const invalid = await app.inject({
        method: 'PATCH',
        url: '/api/vipaa/v1/creator/task-groups/grp123456789',
        headers: AUTH_HEADERS,
        payload: { subject: 'literature' },
      });
      expect(invalid.statusCode).toBe(400);

      const empty = await app.inject({
        method: 'PATCH',
        url: '/api/vipaa/v1/creator/task-groups/grp123456789',
        headers: AUTH_HEADERS,
        payload: {},
      });
      expect(empty.statusCode).toBe(400);
      expect(deps.taskGroupService?.updateTaskGroupMeta).not.toHaveBeenCalled();
      await app.close();
    });
  });

  describe('GET /api/vipaa/v1/creator/task-groups', () => {
    it('returns managed groups for the authenticated account', async () => {
      const groups = [
        {
          id: 'grp123456789',
          title: 'Unit 1',
          is_official_starter: false,
        },
        {
          id: 'GRPSTARTCN01',
          title: 'Official starter',
          is_official_starter: true,
        },
      ];
      const listManagedGroups = jest.fn().mockResolvedValue(groups);
      const deps = makeBaseDeps();
      if (deps.taskGroupService) {
        deps.taskGroupService.listManagedGroups = listManagedGroups;
      }
      const app = await buildApp(deps);

      const res = await app.inject({
        method: 'GET',
        url: '/api/vipaa/v1/creator/task-groups',
        headers: AUTH_HEADERS,
      });

      expect(res.statusCode).toBe(200);
      expect(listManagedGroups).toHaveBeenCalledWith('acc123456789');
      expect(res.json()).toEqual({ groups });
      await app.close();
    });

    it('returns 401 when unauthenticated', async () => {
      const deps = makeBaseDeps();
      const app = await buildApp(deps);

      const res = await app.inject({
        method: 'GET',
        url: '/api/vipaa/v1/creator/task-groups',
      });

      expect(res.statusCode).toBe(401);
      await app.close();
    });

    it('returns 503 SERVICE_UNAVAILABLE when task group service is unavailable', async () => {
      const deps = makeBaseDeps({ taskGroupService: undefined });
      const app = await buildApp(deps);

      const res = await app.inject({
        method: 'GET',
        url: '/api/vipaa/v1/creator/task-groups',
        headers: AUTH_HEADERS,
      });

      expect(res.statusCode).toBe(503);
      expect(res.json().error.code).toBe('SERVICE_UNAVAILABLE');
      await app.close();
    });
  });

  describe('GET /api/vipaa/v1/creator/task-groups/:groupId/tasks', () => {
    it('returns group tasks for the authenticated creator', async () => {
      const listGroupTasks = jest.fn().mockResolvedValue({
        taskGroup: { id: 'grp123456789', title: 'Unit 1' },
        tasks: [
          {
            id: 'tsk123456789',
            title: 'Lesson 1',
            steps: [{ id: 'stp123456789', payload: { reference_text: 'Hi' } }],
          },
        ],
      });
      const deps = makeBaseDeps();
      if (deps.taskGroupService) {
        deps.taskGroupService.listGroupTasks = listGroupTasks;
      }
      const app = await buildApp(deps);

      const res = await app.inject({
        method: 'GET',
        url: '/api/vipaa/v1/creator/task-groups/grp123456789/tasks',
        headers: AUTH_HEADERS,
      });

      expect(res.statusCode).toBe(200);
      expect(listGroupTasks).toHaveBeenCalledWith('acc123456789', 'grp123456789');
      expect(res.json()).toEqual({
        taskGroup: { id: 'grp123456789', title: 'Unit 1' },
        tasks: [
          {
            id: 'tsk123456789',
            title: 'Lesson 1',
            steps: [{ id: 'stp123456789', payload: { reference_text: 'Hi' } }],
          },
        ],
      });
      await app.close();
    });

    it('returns 401 when unauthenticated', async () => {
      const deps = makeBaseDeps();
      const app = await buildApp(deps);

      const res = await app.inject({
        method: 'GET',
        url: '/api/vipaa/v1/creator/task-groups/grp123456789/tasks',
      });

      expect(res.statusCode).toBe(401);
      await app.close();
    });

    it('propagates 403 FORBIDDEN and 404 TASK_GROUP_NOT_FOUND errors', async () => {
      const listGroupTasks = jest
        .fn()
        .mockRejectedValueOnce(new ApiError('Forbidden', 403, 'FORBIDDEN'))
        .mockRejectedValueOnce(
          new ApiError('Not found', 404, 'TASK_GROUP_NOT_FOUND'),
        );
      const deps = makeBaseDeps();
      if (deps.taskGroupService) {
        deps.taskGroupService.listGroupTasks = listGroupTasks;
      }
      const app = await buildApp(deps);

      const forbiddenRes = await app.inject({
        method: 'GET',
        url: '/api/vipaa/v1/creator/task-groups/grp123456789/tasks',
        headers: AUTH_HEADERS,
      });
      expect(forbiddenRes.statusCode).toBe(403);

      const notFoundRes = await app.inject({
        method: 'GET',
        url: '/api/vipaa/v1/creator/task-groups/grp999999999/tasks',
        headers: AUTH_HEADERS,
      });
      expect(notFoundRes.statusCode).toBe(404);

      await app.close();
    });

    it('uses taskAudioService.listCreatorGroupTasksWithAudio when wired and preserves response shape', async () => {
      const expectedPayload = {
        taskGroup: { id: 'grp123456789', title: 'Unit 1' },
        tasks: [
          {
            id: 'tsk123456789',
            title: 'Lesson 1',
            tts_status: 'READY',
            has_audio: true,
            tts_voice_code: 'ZH_FEMALE_STANDARD',
            tts_audio_duration_ms: 4200,
            tts_audio_stale: false,
            steps: [
              {
                id: 'stp123456789',
                payload: { reference_text: 'Hi' },
                tts_status: 'READY',
                has_audio: true,
                tts_voice_code: 'ZH_FEMALE_STANDARD',
                tts_audio_duration_ms: 4200,
                tts_audio_stale: false,
              },
            ],
          },
        ],
      };
      const listCreatorGroupTasksWithAudio = jest
        .fn()
        .mockResolvedValue(expectedPayload);
      const deps = makeBaseDeps({
        taskAudioService: {
          listVoicesWithQuota: jest.fn(),
          listGroupTasksTtsStatus: jest.fn(),
          listCreatorGroupTasksWithAudio,
          requestTaskStepAudio: jest.fn(),
          getTaskStepPlaybackUrl: jest.fn(),
        },
      });
      const app = await buildApp(deps);

      const res = await app.inject({
        method: 'GET',
        url: '/api/vipaa/v1/creator/task-groups/grp123456789/tasks',
        headers: AUTH_HEADERS,
      });

      expect(res.statusCode).toBe(200);
      expect(listCreatorGroupTasksWithAudio).toHaveBeenCalledWith(
        'acc123456789',
        'grp123456789',
      );
      expect(deps.taskGroupService?.listGroupTasks).not.toHaveBeenCalled();
      expect(res.json()).toEqual(expectedPayload);

      await app.close();
    });
  });
});
