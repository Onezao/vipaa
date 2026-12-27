/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError, type DatabaseService } from '@topeetop/shared-core';
import type { DbClient } from '../src/db/BaseMapper.js';
import type { ComplianceAuditLogMapper } from '../src/db/ComplianceAuditLogMapper.js';
import type { SubscriptionCodeMapper } from '../src/db/SubscriptionCodeMapper.js';
import type { SubscriptionMapper } from '../src/db/SubscriptionMapper.js';
import type { TaskGroupMapper } from '../src/db/TaskGroupMapper.js';
import type { TaskMapper } from '../src/db/TaskMapper.js';
import type { TaskProgressMapper } from '../src/db/TaskProgressMapper.js';
import type { TaskStepMapper } from '../src/db/TaskStepMapper.js';
import type { UserProfileMapper } from '../src/db/UserProfileMapper.js';
import {
  SUBSCRIPTION_CODE_ALPHABET,
  SubscriptionCodeService,
  generateSubscriptionCode,
} from '../src/services/SubscriptionCodeService.js';
import { SubscriptionLibraryService } from '../src/services/SubscriptionLibraryService.js';
import {
  TaskGroupService,
  computeContentDedupeHash,
  computeEditDistanceRatio,
  computeTtsTextHash,
} from '../src/services/TaskGroupService.js';
import type {
  SubscriptionCodeRow,
  SubscriptionRow,
  TaskGroupRow,
  TaskRow,
  TaskStepRow,
  UserProfileRow,
} from '../src/types/schema.js';

const NOW = new Date('2026-12-27T04:00:00.000Z');
const FUTURE = new Date('2027-01-27T04:00:00.000Z');

function createMockDb() {
  const mockClient: DbClient = {
    query: jest.fn(),
  };
  const executeTx = jest.fn(
    async <T>(callback: (client: DbClient) => Promise<T>): Promise<T> => callback(mockClient),
  );
  return {
    db: { executeTx: executeTx as DatabaseService['executeTx'] },
    executeTx,
    mockClient,
  };
}

function makeGroup(overrides: Partial<TaskGroupRow> = {}): TaskGroupRow {
  return {
    id: 'grp123456789',
    creator_account_id: 'cre123456789',
    title: 'Tang Poems',
    category: 'SPACED_REPETITION',
    sub_category: 'chinese',
    subject: 'literature',
    group_type: 'recitation',
    visibility: 'PRIVATE',
    min_review_rounds: 5,
    step_template_key: 'SINGLE_STEP',
    status: 'PUBLISHED',
    takedown_reason: null,
    subscriber_count: 0,
    active_task_count: 2,
    is_official_starter: false,
    latest_task_added_at: NOW,
    created_at: NOW,
    updated_at: NOW,
    ...overrides,
  };
}

function makeTask(overrides: Partial<TaskRow> = {}): TaskRow {
  return {
    id: 'tsk123456789',
    task_group_id: 'grp123456789',
    sort_order: 0,
    title: 'Quiet Night Thought',
    estimated_duration_sec: 60,
    status: 'ACTIVE',
    content_dedupe_hash: computeContentDedupeHash('Quiet Night Thought', 'Moonlight before my bed'),
    removed_at: null,
    created_at: NOW,
    updated_at: NOW,
    ...overrides,
  };
}

function makeStep(overrides: Partial<TaskStepRow> = {}): TaskStepRow {
  return {
    id: 'stp123456789',
    task_id: 'tsk123456789',
    step_order: 1,
    step_role: 'LEARN',
    capability_key: 'voice_recite',
    payload: { reference_text: 'Moonlight before my bed' },
    tts_audio_key: 'tts/grp/tsk/stp_old.mp3',
    tts_text_hash: computeTtsTextHash('Moonlight before my bed'),
    tts_status: 'READY',
    tts_retry_hour: null,
    tts_retry_count: 0,
    created_at: NOW,
    updated_at: NOW,
    ...overrides,
  };
}

function makeCode(overrides: Partial<SubscriptionCodeRow> = {}): SubscriptionCodeRow {
  return {
    id: 'cod123456789',
    task_group_id: 'grp123456789',
    creator_account_id: 'cre123456789',
    code: 'ABCD2345',
    code_type: 'SINGLE_USE',
    max_uses: 1,
    used_count: 0,
    status: 'ACTIVE',
    expires_at: FUTURE,
    created_at: NOW,
    ...overrides,
  };
}

function makeSubscription(overrides: Partial<SubscriptionRow> = {}): SubscriptionRow {
  return {
    id: 'sub123456789',
    account_id: 'stu123456789',
    task_group_id: 'grp123456789',
    source_code_id: 'cod123456789',
    status: 'SUBSCRIBED',
    is_pinned: false,
    pinned_at: null,
    last_viewed_new_at: null,
    created_at: NOW,
    updated_at: NOW,
    ...overrides,
  };
}

function makeProfile(overrides: Partial<UserProfileRow> = {}): UserProfileRow {
  return {
    account_id: 'cre123456789',
    account_status: 'ACTIVE',
    nickname: 'Creator',
    avatar_key: null,
    bio: null,
    gender: null,
    locale: 'zh-CN',
    daily_new_limit: 5,
    daily_review_limit: 20,
    fuzzy_pinyin_enabled: false,
    is_creator_whitelisted: false,
    is_permanent_root_admin: false,
    created_at: NOW,
    updated_at: NOW,
    ...overrides,
  };
}

async function expectApiError(
  promise: Promise<unknown>,
  statusCode: number,
  errorCode: string,
): Promise<ApiError> {
  try {
    await promise;
    throw new Error(`Expected ApiError(${statusCode}, ${errorCode}) but resolved`);
  } catch (error) {
    expect(error).toBeInstanceOf(ApiError);
    const apiError = error as ApiError;
    expect(apiError.statusCode).toBe(statusCode);
    expect(apiError.errorCode).toBe(errorCode);
    return apiError;
  }
}

describe('SubscriptionCodeService', () => {
  function setup() {
    const { db } = createMockDb();
    const taskGroupMapper = {
      findById: jest.fn(),
      incrementSubscriberCount: jest.fn(),
    } as unknown as jest.Mocked<TaskGroupMapper>;
    const subscriptionCodeMapper = {
      expireOverdueByGroup: jest.fn().mockResolvedValue(0),
      countActiveByGroup: jest.fn().mockResolvedValue(0),
      create: jest.fn(),
      findByCode: jest.fn(),
      redeemAtomically: jest.fn(),
      revokeByGroupAndId: jest.fn(),
      listByGroupAndCreator: jest.fn().mockResolvedValue([]),
    } as unknown as jest.Mocked<SubscriptionCodeMapper>;
    const subscriptionMapper = {
      findByAccountAndGroup: jest.fn(),
      upsertSubscribe: jest.fn(),
    } as unknown as jest.Mocked<SubscriptionMapper>;
    const complianceAuditLogMapper = {
      insert: jest.fn().mockResolvedValue({}),
    } as unknown as jest.Mocked<ComplianceAuditLogMapper>;

    const service = new SubscriptionCodeService({
      db,
      taskGroupMapper,
      subscriptionCodeMapper,
      subscriptionMapper,
      complianceAuditLogMapper,
    });

    return {
      service,
      taskGroupMapper,
      subscriptionCodeMapper,
      subscriptionMapper,
      complianceAuditLogMapper,
    };
  }

  it('generates 8-char codes excluding ambiguous 0/O/1/I characters', () => {
    expect(SUBSCRIPTION_CODE_ALPHABET).toHaveLength(32);
    for (const forbidden of ['0', 'O', '1', 'I']) {
      expect(SUBSCRIPTION_CODE_ALPHABET).not.toContain(forbidden);
    }

    for (let i = 0; i < 100; i += 1) {
      const code = generateSubscriptionCode();
      expect(code).toMatch(/^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{8}$/);
    }
  });

  it('enforces 20 active codes cap after lazy expiring overdue codes', async () => {
    const { service, taskGroupMapper, subscriptionCodeMapper } = setup();
    taskGroupMapper.findById.mockResolvedValue(makeGroup());
    subscriptionCodeMapper.expireOverdueByGroup.mockResolvedValue(3);
    subscriptionCodeMapper.countActiveByGroup.mockResolvedValue(20);

    await expectApiError(
      service.generateCode({
        creatorAccountId: 'cre123456789',
        taskGroupId: 'grp123456789',
        codeType: 'SINGLE_USE',
      }),
      409,
      'ACTIVE_CODES_LIMIT_EXCEEDED',
    );
    expect(subscriptionCodeMapper.expireOverdueByGroup).toHaveBeenCalledWith('grp123456789');
  });

  it('forces maxUses=1 for SINGLE_USE and retries unique collision', async () => {
    const { service, taskGroupMapper, subscriptionCodeMapper } = setup();
    taskGroupMapper.findById.mockResolvedValue(makeGroup());
    subscriptionCodeMapper.create
      .mockRejectedValueOnce({ code: '23505', message: 'duplicate key value' })
      .mockResolvedValueOnce(makeCode({ max_uses: 1 }));

    const result = await service.generateCode({
      creatorAccountId: 'cre123456789',
      taskGroupId: 'grp123456789',
      codeType: 'SINGLE_USE',
      maxUses: 99,
    });

    expect(result.max_uses).toBe(1);
    expect(subscriptionCodeMapper.create).toHaveBeenCalledTimes(2);
    expect(subscriptionCodeMapper.create.mock.calls[0][0].maxUses).toBe(1);
  });

  it('rejects duplicate active subscription without consuming code', async () => {
    const {
      service,
      taskGroupMapper,
      subscriptionCodeMapper,
      subscriptionMapper,
    } = setup();
    subscriptionCodeMapper.findByCode.mockResolvedValue(makeCode());
    taskGroupMapper.findById.mockResolvedValue(makeGroup());
    subscriptionMapper.findByAccountAndGroup.mockResolvedValue(
      makeSubscription({ status: 'SUBSCRIBED' }),
    );

    await expectApiError(
      service.redeemCode({
        accountId: 'stu123456789',
        rawCode: ' abcd 2345 ',
      }),
      409,
      'ALREADY_SUBSCRIBED',
    );
    expect(subscriptionCodeMapper.redeemAtomically).not.toHaveBeenCalled();
  });

  it('throws SUBSCRIPTION_CODE_EXHAUSTED when atomic redeem updates zero rows', async () => {
    const {
      service,
      taskGroupMapper,
      subscriptionCodeMapper,
      subscriptionMapper,
    } = setup();
    subscriptionCodeMapper.findByCode.mockResolvedValue(makeCode());
    taskGroupMapper.findById.mockResolvedValue(makeGroup());
    subscriptionMapper.findByAccountAndGroup.mockResolvedValue(null);
    subscriptionCodeMapper.redeemAtomically.mockResolvedValue(null);

    await expectApiError(
      service.redeemCode({
        accountId: 'stu123456789',
        rawCode: 'ABCD2345',
      }),
      409,
      'SUBSCRIPTION_CODE_EXHAUSTED',
    );
  });

  it('revokes active code and writes compliance audit log', async () => {
    const {
      service,
      taskGroupMapper,
      subscriptionCodeMapper,
      complianceAuditLogMapper,
    } = setup();
    taskGroupMapper.findById.mockResolvedValue(makeGroup());
    subscriptionCodeMapper.revokeByGroupAndId.mockResolvedValue(
      makeCode({ status: 'REVOKED' }),
    );

    const revoked = await service.revokeCode({
      creatorAccountId: 'cre123456789',
      taskGroupId: 'grp123456789',
      codeId: 'cod123456789',
    });

    expect(revoked.status).toBe('REVOKED');
    expect(complianceAuditLogMapper.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: 'SUBSCRIPTION_CODE_REVOKED',
      }),
    );
  });
});

describe('SubscriptionLibraryService', () => {
  function setup() {
    const { db } = createMockDb();
    const taskGroupMapper = {
      listOfficialStarterGroups: jest.fn(),
      findById: jest.fn(),
      incrementSubscriberCount: jest.fn(),
    } as unknown as jest.Mocked<TaskGroupMapper>;
    const taskMapper = {
      listActiveByGroup: jest.fn(),
    } as unknown as jest.Mocked<TaskMapper>;
    const subscriptionMapper = {
      listByAccount: jest.fn(),
      findByAccountAndGroup: jest.fn(),
      countPinnedByAccount: jest.fn(),
      upsertSubscribe: jest.fn(),
      updatePinned: jest.fn(),
      updateLastViewedNewAt: jest.fn(),
      unsubscribe: jest.fn(),
    } as unknown as jest.Mocked<SubscriptionMapper>;
    const taskProgressMapper = {
      countMasteredActiveByGroup: jest.fn().mockResolvedValue(0),
    } as unknown as jest.Mocked<TaskProgressMapper>;

    const service = new SubscriptionLibraryService({
      db,
      taskGroupMapper,
      taskMapper,
      subscriptionMapper,
      taskProgressMapper,
    });

    return {
      service,
      taskGroupMapper,
      taskMapper,
      subscriptionMapper,
      taskProgressMapper,
    };
  }

  it('enforces max 2 pinned groups per account', async () => {
    const { service, subscriptionMapper } = setup();
    subscriptionMapper.findByAccountAndGroup.mockResolvedValue(
      makeSubscription({ is_pinned: false }),
    );
    subscriptionMapper.countPinnedByAccount.mockResolvedValue(2);

    await expectApiError(
      service.togglePin({
        accountId: 'stu123456789',
        taskGroupId: 'grp123456789',
        pinned: true,
      }),
      409,
      'PINNED_GROUPS_LIMIT_EXCEEDED',
    );
    expect(subscriptionMapper.updatePinned).not.toHaveBeenCalled();
  });

  it('restores unsubscribed group even when group is TAKEDOWN without incrementing subscriber_count', async () => {
    const { service, subscriptionMapper, taskGroupMapper } = setup();
    subscriptionMapper.findByAccountAndGroup.mockResolvedValue(
      makeSubscription({ status: 'UNSUBSCRIBED' }),
    );
    subscriptionMapper.upsertSubscribe.mockResolvedValue({
      ...makeSubscription({ status: 'SUBSCRIBED' }),
      is_new_insert: false,
    });

    const restored = await service.restoreSubscription({
      accountId: 'stu123456789',
      taskGroupId: 'grp123456789',
    });

    expect(restored.status).toBe('SUBSCRIBED');
    expect(taskGroupMapper.incrementSubscriberCount).not.toHaveBeenCalled();
    expect(taskGroupMapper.findById).not.toHaveBeenCalled();
  });

  it('joins official starter group and returns firstTaskId', async () => {
    const { service, taskGroupMapper, subscriptionMapper, taskMapper } = setup();
    taskGroupMapper.findById.mockResolvedValue(
      makeGroup({ is_official_starter: true, status: 'PUBLISHED' }),
    );
    subscriptionMapper.upsertSubscribe.mockResolvedValue({
      ...makeSubscription(),
      is_new_insert: true,
    });
    taskMapper.listActiveByGroup.mockResolvedValue([makeTask({ id: 'tsk_first_01' })]);

    const result = await service.joinStarterGroup({
      accountId: 'stu123456789',
      taskGroupId: 'grp123456789',
    });

    expect(result.firstTaskId).toBe('tsk_first_01');
    expect(taskGroupMapper.incrementSubscriberCount).toHaveBeenCalledTimes(1);
  });

  it('computes shelf unread indicator and mastered count', async () => {
    const {
      service,
      subscriptionMapper,
      taskGroupMapper,
      taskProgressMapper,
    } = setup();
    subscriptionMapper.listByAccount.mockResolvedValue([
      makeSubscription({
        task_group_id: 'grp_active_1',
        status: 'SUBSCRIBED',
        last_viewed_new_at: new Date('2026-12-26T00:00:00.000Z'),
      }),
      makeSubscription({
        task_group_id: 'grp_unsub_01',
        status: 'UNSUBSCRIBED',
      }),
    ]);
    taskGroupMapper.findById
      .mockResolvedValueOnce(
        makeGroup({
          id: 'grp_active_1',
          latest_task_added_at: new Date('2026-12-27T00:00:00.000Z'),
          active_task_count: 10,
        }),
      )
      .mockResolvedValueOnce(
        makeGroup({
          id: 'grp_unsub_01',
          status: 'TAKEDOWN',
          takedown_reason: 'CREATOR',
        }),
      );
    taskProgressMapper.countMasteredActiveByGroup.mockResolvedValue(4);

    const shelf = await service.getLibraryShelf({ accountId: 'stu123456789' });

    expect(shelf.active).toHaveLength(1);
    expect(shelf.active[0].hasUnreadNew).toBe(true);
    expect(shelf.active[0].masteredCount).toBe(4);
    expect(shelf.active[0].activeTaskCount).toBe(10);
    expect(shelf.unsubscribed).toHaveLength(1);
  });
});

describe('TaskGroupService', () => {
  function setup() {
    const { db } = createMockDb();
    const taskGroupMapper = {
      findByIdForUpdate: jest.fn(),
      countNonDeletedByCreator: jest.fn().mockResolvedValue(0),
      create: jest.fn(),
      updateStatus: jest.fn(),
      incrementActiveTaskCount: jest.fn(),
      deleteByIdAndCreator: jest.fn(),
    } as unknown as jest.Mocked<TaskGroupMapper>;
    const taskMapper = {
      findByIdAndGroup: jest.fn(),
      listActiveByGroup: jest.fn().mockResolvedValue([]),
      findActiveDedupeHashesByGroup: jest.fn().mockResolvedValue([]),
      createBatch: jest.fn().mockResolvedValue([]),
      updateContentAndHash: jest.fn(),
      reorderBatch: jest.fn().mockResolvedValue(0),
      softRemove: jest.fn(),
      deleteById: jest.fn().mockResolvedValue(true),
    } as unknown as jest.Mocked<TaskMapper>;
    const taskStepMapper = {
      findById: jest.fn(),
      createBatch: jest.fn().mockResolvedValue([]),
      updatePayloadAndTtsHash: jest.fn(),
    } as unknown as jest.Mocked<TaskStepMapper>;
    const subscriptionMapper = {
      existsAnyForGroup: jest.fn().mockResolvedValue(false),
    } as unknown as jest.Mocked<SubscriptionMapper>;
    const subscriptionCodeMapper = {
      revokeAllActiveByGroup: jest.fn().mockResolvedValue(0),
    } as unknown as jest.Mocked<SubscriptionCodeMapper>;
    const complianceAuditLogMapper = {
      insert: jest.fn().mockResolvedValue({}),
    } as unknown as jest.Mocked<ComplianceAuditLogMapper>;
    const userProfileMapper = {
      findByAccountId: jest.fn().mockResolvedValue(makeProfile()),
    } as unknown as jest.Mocked<UserProfileMapper>;

    const service = new TaskGroupService({
      db,
      taskGroupMapper,
      taskMapper,
      taskStepMapper,
      subscriptionMapper,
      subscriptionCodeMapper,
      complianceAuditLogMapper,
      userProfileMapper,
    });

    return {
      service,
      taskGroupMapper,
      taskMapper,
      taskStepMapper,
      subscriptionMapper,
      subscriptionCodeMapper,
      complianceAuditLogMapper,
      userProfileMapper,
    };
  }

  it('normalizes NFKC and whitespace in computeContentDedupeHash', () => {
    const hashA = computeContentDedupeHash('  Hello   World  ', 'Line 1\n\t  Line 2');
    const hashB = computeContentDedupeHash('Ｈｅｌｌｏ World', 'Line 1 Line 2');
    expect(hashA).toBe(hashB);
    expect(hashA).toHaveLength(64);
  });

  it('computes edit distance ratio accurately', () => {
    expect(computeEditDistanceRatio('', '')).toBe(0);
    expect(computeEditDistanceRatio('abcdef', 'abcdef')).toBe(0);
    expect(computeEditDistanceRatio('abc', 'xyz')).toBe(1);
    expect(computeEditDistanceRatio('abcd', 'abxy')).toBe(0.5);
    expect(computeEditDistanceRatio('abcd', 'axyy')).toBe(0.75);
  });

  it('deduplicates intra-batch and existing DB hashes in batchAppendTasks', async () => {
    const { service, taskGroupMapper, taskMapper, taskStepMapper } = setup();
    const existingHash = computeContentDedupeHash('Poem 1', 'Existing text');
    taskGroupMapper.findByIdForUpdate.mockResolvedValue(
      makeGroup({ status: 'PUBLISHED', active_task_count: 1 }),
    );
    taskMapper.findActiveDedupeHashesByGroup.mockResolvedValue([existingHash]);
    taskMapper.listActiveByGroup.mockResolvedValue([makeTask({ sort_order: 5 })]);
    taskMapper.createBatch.mockImplementation(async (inputs) =>
      inputs.map((item) => makeTask({ id: item.id ?? 'tsk_new_0001', title: item.title })),
    );

    const result = await service.batchAppendTasks({
      creatorAccountId: 'cre123456789',
      taskGroupId: 'grp123456789',
      tasks: [
        { title: 'Poem 1', payload: { reference_text: 'Existing text' } },
        { title: 'Poem 2', payload: { reference_text: 'Brand new text' } },
        { title: 'Poem 2', payload: { reference_text: '  Brand   new text ' } },
      ],
    });

    expect(result.duplicateCount).toBe(2);
    expect(result.newCount).toBe(1);
    expect(result.appendedIds).toHaveLength(1);
    expect(taskMapper.createBatch).toHaveBeenCalledTimes(1);
    expect(taskStepMapper.createBatch).toHaveBeenCalledTimes(1);
    expect(taskMapper.createBatch.mock.calls[0][0][0].sortOrder).toBe(6);
  });

  it('blocks hotUpdateTask when diff ratio exceeds 50% without confirmLargeDiff and syncs hashes on confirm', async () => {
    const {
      service,
      taskGroupMapper,
      taskMapper,
      taskStepMapper,
      complianceAuditLogMapper,
    } = setup();
    const group = makeGroup({ status: 'PUBLISHED' });
    const task = makeTask();
    const step = makeStep({ payload: { reference_text: 'Old poem text line one' } });
    taskGroupMapper.findByIdForUpdate.mockResolvedValue(group);
    taskMapper.findByIdAndGroup.mockResolvedValue(task);
    taskStepMapper.findById.mockResolvedValue(step);

    const blocked = await expectApiError(
      service.hotUpdateTask({
        creatorAccountId: 'cre123456789',
        taskGroupId: group.id,
        taskId: task.id,
        stepId: step.id,
        title: task.title,
        payload: { reference_text: 'Completely different stanza!' },
      }),
      409,
      'LARGE_CONTENT_DIFF_CONFIRM_REQUIRED',
    );
    expect((blocked.details as { diffRatio: number }).diffRatio).toBeGreaterThan(0.5);

    const newText = 'Completely different stanza!';
    taskStepMapper.updatePayloadAndTtsHash.mockResolvedValue(
      makeStep({
        payload: { reference_text: newText },
        tts_text_hash: computeTtsTextHash(newText),
      }),
    );
    taskMapper.updateContentAndHash.mockResolvedValue(
      makeTask({
        content_dedupe_hash: computeContentDedupeHash(task.title, newText),
      }),
    );

    await service.hotUpdateTask({
      creatorAccountId: 'cre123456789',
      taskGroupId: group.id,
      taskId: task.id,
      stepId: step.id,
      title: task.title,
      payload: { reference_text: newText },
      confirmLargeDiff: true,
    });

    expect(taskMapper.updateContentAndHash).toHaveBeenCalledWith(
      task.id,
      group.id,
      expect.objectContaining({
        contentDedupeHash: computeContentDedupeHash(task.title, newText),
      }),
      expect.anything(),
    );
    expect(taskStepMapper.updatePayloadAndTtsHash).toHaveBeenCalledWith(
      step.id,
      expect.objectContaining({
        ttsTextHash: computeTtsTextHash(newText),
        ttsStatus: 'PENDING',
      }),
      expect.anything(),
    );
    expect(complianceAuditLogMapper.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: 'TASK_HOT_UPDATED',
      }),
      expect.anything(),
    );
  });

  it('blocks removing the last active task of a published group', async () => {
    const { service, taskGroupMapper, taskMapper } = setup();
    taskGroupMapper.findByIdForUpdate.mockResolvedValue(
      makeGroup({ status: 'PUBLISHED', active_task_count: 1 }),
    );
    taskMapper.findByIdAndGroup.mockResolvedValue(makeTask());

    await expectApiError(
      service.removeTask({
        creatorAccountId: 'cre123456789',
        taskGroupId: 'grp123456789',
        taskId: 'tsk123456789',
      }),
      409,
      'LAST_ACTIVE_TASK_CANNOT_REMOVE',
    );
    expect(taskMapper.softRemove).not.toHaveBeenCalled();
  });

  it('blocks deleteTaskGroup when any subscription history exists', async () => {
    const { service, taskGroupMapper, subscriptionMapper } = setup();
    taskGroupMapper.findByIdForUpdate.mockResolvedValue(
      makeGroup({ status: 'PUBLISHED', subscriber_count: 0 }),
    );
    subscriptionMapper.existsAnyForGroup.mockResolvedValue(true);

    await expectApiError(
      service.deleteTaskGroup({
        creatorAccountId: 'cre123456789',
        taskGroupId: 'grp123456789',
      }),
      409,
      'TASK_GROUP_HAS_SUBSCRIBERS',
    );
    expect(taskGroupMapper.deleteByIdAndCreator).not.toHaveBeenCalled();
  });

  it('blocks republishTaskGroup when takedown_reason is ACCOUNT_DELETED', async () => {
    const { service, taskGroupMapper } = setup();
    taskGroupMapper.findByIdForUpdate.mockResolvedValue(
      makeGroup({ status: 'TAKEDOWN', takedown_reason: 'ACCOUNT_DELETED' }),
    );

    await expectApiError(
      service.republishTaskGroup({
        creatorAccountId: 'cre123456789',
        taskGroupId: 'grp123456789',
      }),
      409,
      'REPUBLISH_NOT_ALLOWED',
    );
  });
});
