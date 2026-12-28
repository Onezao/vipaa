/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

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
});
