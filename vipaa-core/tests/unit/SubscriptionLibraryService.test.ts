/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError, type DatabaseService } from '@topeetop/shared-core';
import type { DbClient } from '../../src/db/BaseMapper.js';
import type { SubscriptionMapper } from '../../src/db/SubscriptionMapper.js';
import type { TaskGroupMapper } from '../../src/db/TaskGroupMapper.js';
import type { TaskMapper } from '../../src/db/TaskMapper.js';
import type { TaskProgressMapper } from '../../src/db/TaskProgressMapper.js';
import { SubscriptionLibraryService } from '../../src/modules/content/SubscriptionLibraryService.js';
import { computeContentDedupeHash } from '../../src/modules/content/TaskGroupService.js';
import type {
  SubscriptionRow,
  TaskGroupRow,
  TaskRow,
} from '../../src/types/index.js';

const NOW = new Date('2026-12-27T04:00:00.000Z');

function createMockDb() {
  const mockClient: DbClient = {
    query: jest.fn(),
  };
  const executeTx = jest.fn(
    async <T>(callback: (client: DbClient) => Promise<T>): Promise<T> => callback(mockClient),
  );
  return {
    db: { executeTx: executeTx as DatabaseService['executeTx'] },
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

  it('lists official starter groups and validates joinStarterGroup availability', async () => {
    const { service, taskGroupMapper, subscriptionMapper, taskMapper } = setup();
    const starters = [makeGroup({ is_official_starter: true })];
    taskGroupMapper.listOfficialStarterGroups.mockResolvedValue(starters);

    expect(await service.listOfficialStarterGroups()).toEqual(starters);

    taskGroupMapper.findById.mockResolvedValueOnce(null);
    await expectApiError(
      service.joinStarterGroup({ accountId: 'stu123456789', taskGroupId: 'grp_missing1' }),
      404,
      'TASK_GROUP_NOT_FOUND',
    );

    taskGroupMapper.findById.mockResolvedValueOnce(makeGroup({ is_official_starter: false }));
    await expectApiError(
      service.joinStarterGroup({ accountId: 'stu123456789', taskGroupId: 'grp123456789' }),
      409,
      'STARTER_GROUP_NOT_AVAILABLE',
    );

    taskGroupMapper.findById.mockResolvedValueOnce(
      makeGroup({ is_official_starter: true, status: 'PUBLISHED' }),
    );
    subscriptionMapper.upsertSubscribe.mockResolvedValueOnce({
      ...makeSubscription(),
      is_new_insert: false,
    });
    taskMapper.listActiveByGroup.mockResolvedValueOnce([]);
    const rejoined = await service.joinStarterGroup({
      accountId: 'stu123456789',
      taskGroupId: 'grp123456789',
    });
    expect(rejoined.firstTaskId).toBeNull();
    expect(rejoined.isNewSubscription).toBe(false);
    expect(taskGroupMapper.incrementSubscriberCount).not.toHaveBeenCalled();
  });

  it('handles selfSubscribe ownership, publish check, and subscriber_count increment', async () => {
    const { service, taskGroupMapper, subscriptionMapper } = setup();

    taskGroupMapper.findById.mockResolvedValueOnce(null);
    await expectApiError(
      service.selfSubscribe({ creatorAccountId: 'cre123456789', taskGroupId: 'grp_missing1' }),
      404,
      'TASK_GROUP_NOT_FOUND',
    );

    taskGroupMapper.findById.mockResolvedValueOnce(
      makeGroup({ creator_account_id: 'other_user_1' }),
    );
    await expectApiError(
      service.selfSubscribe({ creatorAccountId: 'cre123456789', taskGroupId: 'grp123456789' }),
      403,
      'TASK_GROUP_FORBIDDEN',
    );

    taskGroupMapper.findById.mockResolvedValueOnce(makeGroup({ status: 'DRAFT' }));
    await expectApiError(
      service.selfSubscribe({ creatorAccountId: 'cre123456789', taskGroupId: 'grp123456789' }),
      409,
      'TASK_GROUP_NOT_PUBLISHED',
    );

    taskGroupMapper.findById.mockResolvedValueOnce(makeGroup({ status: 'PUBLISHED' }));
    subscriptionMapper.upsertSubscribe.mockResolvedValueOnce({
      ...makeSubscription(),
      is_new_insert: true,
    });
    const res = await service.selfSubscribe({
      creatorAccountId: 'cre123456789',
      taskGroupId: 'grp123456789',
    });
    expect(res).toEqual({ taskGroupId: 'grp123456789', isNewSubscription: true });
    expect(taskGroupMapper.incrementSubscriberCount).toHaveBeenCalledWith(
      'grp123456789',
      1,
      expect.anything(),
    );
  });

  it('skips orphaned groups and handles null timestamps in getLibraryShelf', async () => {
    const { service, subscriptionMapper, taskGroupMapper } = setup();
    subscriptionMapper.listByAccount.mockResolvedValue([
      makeSubscription({ task_group_id: 'grp_orphan01', status: 'SUBSCRIBED' }),
      makeSubscription({ task_group_id: 'grp_no_new01', status: 'SUBSCRIBED', last_viewed_new_at: null }),
      makeSubscription({ task_group_id: 'grp_unread01', status: 'SUBSCRIBED', last_viewed_new_at: null }),
    ]);
    taskGroupMapper.findById
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(makeGroup({ id: 'grp_no_new01', latest_task_added_at: null }))
      .mockResolvedValueOnce(makeGroup({ id: 'grp_unread01', latest_task_added_at: NOW }));

    const shelf = await service.getLibraryShelf({ accountId: 'stu123456789' });
    expect(shelf.active).toHaveLength(2);
    expect(shelf.active[0].hasUnreadNew).toBe(false);
    expect(shelf.active[1].hasUnreadNew).toBe(true);
  });

  it('covers togglePin unpin/not-found, ackNewTasks, unsubscribe, and restoreSubscription branches', async () => {
    const { service, subscriptionMapper } = setup();

    subscriptionMapper.findByAccountAndGroup.mockResolvedValueOnce(null);
    await expectApiError(
      service.togglePin({ accountId: 'stu123456789', taskGroupId: 'grp123456789', pinned: true }),
      404,
      'SUBSCRIPTION_NOT_FOUND',
    );

    subscriptionMapper.findByAccountAndGroup.mockResolvedValueOnce(
      makeSubscription({ is_pinned: true }),
    );
    subscriptionMapper.updatePinned.mockResolvedValueOnce(makeSubscription({ is_pinned: false }));
    const unpinned = await service.togglePin({
      accountId: 'stu123456789',
      taskGroupId: 'grp123456789',
      pinned: false,
    });
    expect(unpinned.is_pinned).toBe(false);
    expect(subscriptionMapper.countPinnedByAccount).not.toHaveBeenCalled();

    subscriptionMapper.findByAccountAndGroup.mockResolvedValueOnce(
      makeSubscription({ is_pinned: false }),
    );
    subscriptionMapper.countPinnedByAccount.mockResolvedValueOnce(0);
    subscriptionMapper.updatePinned.mockResolvedValueOnce(null);
    await expectApiError(
      service.togglePin({ accountId: 'stu123456789', taskGroupId: 'grp123456789', pinned: true }),
      404,
      'SUBSCRIPTION_NOT_FOUND',
    );

    subscriptionMapper.updateLastViewedNewAt.mockResolvedValueOnce(null);
    await expectApiError(
      service.ackNewTasks({ accountId: 'stu123456789', taskGroupId: 'grp123456789' }),
      404,
      'SUBSCRIPTION_NOT_FOUND',
    );
    subscriptionMapper.updateLastViewedNewAt.mockResolvedValueOnce(
      makeSubscription({ last_viewed_new_at: NOW }),
    );
    expect(
      (await service.ackNewTasks({ accountId: 'stu123456789', taskGroupId: 'grp123456789' }))
        .last_viewed_new_at,
    ).toEqual(NOW);

    subscriptionMapper.unsubscribe.mockResolvedValueOnce(null);
    await expectApiError(
      service.unsubscribe({ accountId: 'stu123456789', taskGroupId: 'grp123456789' }),
      404,
      'SUBSCRIPTION_NOT_FOUND',
    );
    subscriptionMapper.unsubscribe.mockResolvedValueOnce(
      makeSubscription({ status: 'UNSUBSCRIBED' }),
    );
    expect(
      (await service.unsubscribe({ accountId: 'stu123456789', taskGroupId: 'grp123456789' })).status,
    ).toBe('UNSUBSCRIBED');

    subscriptionMapper.findByAccountAndGroup.mockResolvedValueOnce(null);
    await expectApiError(
      service.restoreSubscription({ accountId: 'stu123456789', taskGroupId: 'grp123456789' }),
      404,
      'SUBSCRIPTION_NOT_FOUND',
    );

    const activeSub = makeSubscription({ status: 'SUBSCRIBED' });
    subscriptionMapper.findByAccountAndGroup.mockResolvedValueOnce(activeSub);
    expect(
      await service.restoreSubscription({ accountId: 'stu123456789', taskGroupId: 'grp123456789' }),
    ).toBe(activeSub);
  });
});
