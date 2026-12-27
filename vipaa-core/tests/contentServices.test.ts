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
  MAX_ACTIVE_CODES_PER_GROUP,
  SUBSCRIPTION_CODE_ALPHABET,
  SubscriptionCodeService,
  generateSubscriptionCode,
} from '../src/services/SubscriptionCodeService.js';
import { SubscriptionLibraryService } from '../src/services/SubscriptionLibraryService.js';
import {
  MAX_NON_DELETED_GROUPS,
  MAX_REFERENCE_TEXT_LENGTH,
  MAX_TASKS_PER_GROUP,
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

  it('rejects generateCode when group is missing, forbidden, or not published', async () => {
    const { service, taskGroupMapper } = setup();

    taskGroupMapper.findById.mockResolvedValueOnce(null);
    await expectApiError(
      service.generateCode({
        creatorAccountId: 'cre123456789',
        taskGroupId: 'grp_missing1',
        codeType: 'SINGLE_USE',
      }),
      404,
      'TASK_GROUP_NOT_FOUND',
    );

    taskGroupMapper.findById.mockResolvedValueOnce(
      makeGroup({ creator_account_id: 'other_user_1' }),
    );
    await expectApiError(
      service.generateCode({
        creatorAccountId: 'cre123456789',
        taskGroupId: 'grp123456789',
        codeType: 'SINGLE_USE',
      }),
      403,
      'TASK_GROUP_FORBIDDEN',
    );

    taskGroupMapper.findById.mockResolvedValueOnce(makeGroup({ status: 'DRAFT' }));
    await expectApiError(
      service.generateCode({
        creatorAccountId: 'cre123456789',
        taskGroupId: 'grp123456789',
        codeType: 'SINGLE_USE',
      }),
      409,
      'TASK_GROUP_NOT_PUBLISHED',
    );
  });

  it('validates maxUses and expiresAt for LIMITED_SHARED codes and writes audit log', async () => {
    const { service, taskGroupMapper, subscriptionCodeMapper, complianceAuditLogMapper } = setup();
    taskGroupMapper.findById.mockResolvedValue(makeGroup());

    await expectApiError(
      service.generateCode({
        creatorAccountId: 'cre123456789',
        taskGroupId: 'grp123456789',
        codeType: 'LIMITED_SHARED',
        maxUses: 0,
      }),
      400,
      'INVALID_CODE_MAX_USES',
    );

    await expectApiError(
      service.generateCode({
        creatorAccountId: 'cre123456789',
        taskGroupId: 'grp123456789',
        codeType: 'LIMITED_SHARED',
        maxUses: 10,
        expiresAt: '2020-01-01T00:00:00.000Z',
      }),
      400,
      'INVALID_CODE_EXPIRES_AT',
    );

    await expectApiError(
      service.generateCode({
        creatorAccountId: 'cre123456789',
        taskGroupId: 'grp123456789',
        codeType: 'LIMITED_SHARED',
        maxUses: 10,
        expiresAt: 'not-a-date',
      }),
      400,
      'INVALID_CODE_EXPIRES_AT',
    );

    const createdCode = makeCode({ code_type: 'LIMITED_SHARED', max_uses: 25, expires_at: FUTURE });
    subscriptionCodeMapper.countActiveByGroup.mockResolvedValue(MAX_ACTIVE_CODES_PER_GROUP - 1);
    subscriptionCodeMapper.create.mockResolvedValue(createdCode);

    const result = await service.generateCode({
      creatorAccountId: 'cre123456789',
      taskGroupId: 'grp123456789',
      codeType: 'LIMITED_SHARED',
      maxUses: 25,
      expiresAt: FUTURE.toISOString(),
    });

    expect(result.max_uses).toBe(25);
    expect(complianceAuditLogMapper.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: 'SUBSCRIPTION_CODE_CREATED',
        payload: expect.objectContaining({ maxUses: 25 }),
      }),
    );
  });

  it('rethrows non-unique errors and fails after max unique collision retries', async () => {
    const { service, taskGroupMapper, subscriptionCodeMapper } = setup();
    taskGroupMapper.findById.mockResolvedValue(makeGroup());

    subscriptionCodeMapper.create.mockRejectedValueOnce(new Error('DB connection lost'));
    await expect(
      service.generateCode({
        creatorAccountId: 'cre123456789',
        taskGroupId: 'grp123456789',
        codeType: 'SINGLE_USE',
      }),
    ).rejects.toThrow('DB connection lost');

    subscriptionCodeMapper.create.mockRejectedValue(
      new Error('violates unique constraint uq_code'),
    );
    await expectApiError(
      service.generateCode({
        creatorAccountId: 'cre123456789',
        taskGroupId: 'grp123456789',
        codeType: 'SINGLE_USE',
      }),
      500,
      'SUBSCRIPTION_CODE_GENERATION_FAILED',
    );
  });

  it('throws SUBSCRIPTION_CODE_NOT_FOUND when revoking missing code and lists codes after expiring overdue', async () => {
    const { service, taskGroupMapper, subscriptionCodeMapper } = setup();
    taskGroupMapper.findById.mockResolvedValue(makeGroup());
    subscriptionCodeMapper.revokeByGroupAndId.mockResolvedValue(null);

    await expectApiError(
      service.revokeCode({
        creatorAccountId: 'cre123456789',
        taskGroupId: 'grp123456789',
        codeId: 'cod_missing1',
      }),
      404,
      'SUBSCRIPTION_CODE_NOT_FOUND',
    );

    const rows = [makeCode()];
    subscriptionCodeMapper.listByGroupAndCreator.mockResolvedValue(rows);
    const listed = await service.listCodes({
      creatorAccountId: 'cre123456789',
      taskGroupId: 'grp123456789',
    });

    expect(subscriptionCodeMapper.expireOverdueByGroup).toHaveBeenCalledWith('grp123456789');
    expect(listed).toEqual(rows);
  });

  it('rejects invalid format, missing code, unpublished group, revoked, expired, and exhausted codes on redeem', async () => {
    const { service, taskGroupMapper, subscriptionCodeMapper } = setup();

    await expectApiError(
      service.redeemCode({ accountId: 'stu123456789', rawCode: '0O1I' }),
      400,
      'INVALID_SUBSCRIPTION_CODE',
    );

    subscriptionCodeMapper.findByCode.mockResolvedValueOnce(null);
    await expectApiError(
      service.redeemCode({ accountId: 'stu123456789', rawCode: 'ABCD2345' }),
      404,
      'SUBSCRIPTION_CODE_NOT_FOUND',
    );

    subscriptionCodeMapper.findByCode.mockResolvedValueOnce(makeCode());
    taskGroupMapper.findById.mockResolvedValueOnce(makeGroup({ status: 'TAKEDOWN' }));
    await expectApiError(
      service.redeemCode({ accountId: 'stu123456789', rawCode: 'ABCD2345' }),
      409,
      'TASK_GROUP_NOT_PUBLISHED',
    );

    subscriptionCodeMapper.findByCode.mockResolvedValueOnce(makeCode({ status: 'REVOKED' }));
    taskGroupMapper.findById.mockResolvedValueOnce(makeGroup());
    await expectApiError(
      service.redeemCode({ accountId: 'stu123456789', rawCode: 'ABCD2345' }),
      409,
      'SUBSCRIPTION_CODE_REVOKED',
    );

    subscriptionCodeMapper.findByCode.mockResolvedValueOnce(
      makeCode({ status: 'ACTIVE', expires_at: new Date('2020-01-01T00:00:00.000Z') }),
    );
    taskGroupMapper.findById.mockResolvedValueOnce(makeGroup());
    await expectApiError(
      service.redeemCode({ accountId: 'stu123456789', rawCode: 'ABCD2345' }),
      409,
      'SUBSCRIPTION_CODE_EXPIRED',
    );

    subscriptionCodeMapper.findByCode.mockResolvedValueOnce(makeCode({ status: 'EXHAUSTED' }));
    taskGroupMapper.findById.mockResolvedValueOnce(makeGroup());
    await expectApiError(
      service.redeemCode({ accountId: 'stu123456789', rawCode: 'ABCD2345' }),
      409,
      'SUBSCRIPTION_CODE_EXHAUSTED',
    );
  });

  it('redeems code for new and restored subscriptions with proper subscriber count updates', async () => {
    const { service, taskGroupMapper, subscriptionCodeMapper, subscriptionMapper } = setup();
    subscriptionCodeMapper.findByCode.mockResolvedValue(makeCode());
    taskGroupMapper.findById.mockResolvedValue(makeGroup({ title: 'New Tang Poems' }));
    subscriptionCodeMapper.redeemAtomically.mockResolvedValue(makeCode({ used_count: 1 }));

    subscriptionMapper.findByAccountAndGroup.mockResolvedValueOnce(null);
    subscriptionMapper.upsertSubscribe.mockResolvedValueOnce({
      ...makeSubscription(),
      is_new_insert: true,
    });
    const newResult = await service.redeemCode({
      accountId: 'stu123456789',
      rawCode: 'abcd 2345',
    });
    expect(newResult).toEqual({
      taskGroupId: 'grp123456789',
      title: 'New Tang Poems',
      isNewSubscription: true,
      isRestored: false,
    });
    expect(taskGroupMapper.incrementSubscriberCount).toHaveBeenCalledTimes(1);

    subscriptionMapper.findByAccountAndGroup.mockResolvedValueOnce(
      makeSubscription({ status: 'UNSUBSCRIBED' }),
    );
    subscriptionMapper.upsertSubscribe.mockResolvedValueOnce({
      ...makeSubscription(),
      is_new_insert: false,
    });
    const restoredResult = await service.redeemCode({
      accountId: 'stu123456789',
      rawCode: 'ABCD2345',
    });
    expect(restoredResult.isNewSubscription).toBe(false);
    expect(restoredResult.isRestored).toBe(true);
    expect(taskGroupMapper.incrementSubscriberCount).toHaveBeenCalledTimes(1);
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

  it('validates createTaskGroup limits, whitelist visibility, and immediate publish', async () => {
    const {
      service,
      taskGroupMapper,
      taskMapper,
      taskStepMapper,
      complianceAuditLogMapper,
      userProfileMapper,
    } = setup();

    const tooManyTasks = Array.from({ length: MAX_TASKS_PER_GROUP + 1 }, (_, i) => ({
      title: `Task ${i}`,
      payload: { text: `Text ${i}` },
    }));
    await expectApiError(
      service.createTaskGroup({
        creatorAccountId: 'cre123456789',
        title: 'Overflow',
        category: 'SPACED_REPETITION',
        tasks: tooManyTasks,
      }),
      400,
      'TASK_GROUP_VALIDATION_FAILED',
    );

    await expectApiError(
      service.createTaskGroup({
        creatorAccountId: 'cre123456789',
        title: 'Too Long',
        category: 'SPACED_REPETITION',
        tasks: [{ title: 'T', payload: { reference_text: 'a'.repeat(MAX_REFERENCE_TEXT_LENGTH + 1) } }],
      }),
      400,
      'TASK_GROUP_VALIDATION_FAILED',
    );

    await expectApiError(
      service.createTaskGroup({
        creatorAccountId: 'cre123456789',
        title: 'Empty Publish',
        category: 'SPACED_REPETITION',
        publishImmediately: true,
        tasks: [],
      }),
      400,
      'TASK_GROUP_EMPTY',
    );

    taskGroupMapper.countNonDeletedByCreator.mockResolvedValueOnce(MAX_NON_DELETED_GROUPS);
    await expectApiError(
      service.createTaskGroup({
        creatorAccountId: 'cre123456789',
        title: 'Cap Hit',
        category: 'SPACED_REPETITION',
      }),
      409,
      'TASK_GROUP_LIMIT_EXCEEDED',
    );

    userProfileMapper.findByAccountId.mockResolvedValueOnce(
      makeProfile({ is_creator_whitelisted: true }),
    );
    taskGroupMapper.create.mockResolvedValueOnce(makeGroup({ status: 'PUBLISHED', visibility: 'PUBLIC' }));
    taskMapper.createBatch.mockResolvedValueOnce([
      makeTask({ id: 'tsk_pub_0001' }),
      makeTask({ id: 'tsk_pub_0002' }),
    ]);
    taskGroupMapper.incrementActiveTaskCount.mockResolvedValueOnce(
      makeGroup({ status: 'PUBLISHED', active_task_count: 2 }),
    );

    const created = await service.createTaskGroup({
      creatorAccountId: 'cre123456789',
      title: 'Whitelisted Public',
      category: 'SPACED_REPETITION',
      visibility: 'PUBLIC',
      publishImmediately: true,
      tasks: [
        { title: 'Recite', payload: { prompt: 'Fill in', blanks: ['sun'] }, capabilityKey: 'vision_blanks' },
        { title: 'Other', payload: { custom: true }, capabilityKey: 'voice_recite' },
      ],
    });

    expect(created.tasks).toHaveLength(2);
    expect(taskGroupMapper.create.mock.calls[0][0].visibility).toBe('PUBLIC');
    expect(taskStepMapper.createBatch.mock.calls[0][0][0].ttsTextHash).toBeNull();
    expect(taskStepMapper.createBatch.mock.calls[0][0][0].ttsStatus).toBe('PENDING');
    expect(complianceAuditLogMapper.insert).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: 'TASK_GROUP_PUBLISHED' }),
      expect.anything(),
    );
  });

  it('covers publish, takedown, republish, and delete state transitions and ownership checks', async () => {
    const {
      service,
      taskGroupMapper,
      subscriptionCodeMapper,
      subscriptionMapper,
      complianceAuditLogMapper,
    } = setup();

    taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(null);
    await expectApiError(
      service.publishTaskGroup({ creatorAccountId: 'cre123456789', taskGroupId: 'grp_missing1' }),
      404,
      'TASK_GROUP_NOT_FOUND',
    );

    taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(
      makeGroup({ creator_account_id: 'other_user_1' }),
    );
    await expectApiError(
      service.publishTaskGroup({ creatorAccountId: 'cre123456789', taskGroupId: 'grp123456789' }),
      403,
      'TASK_GROUP_FORBIDDEN',
    );

    taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(makeGroup({ status: 'PUBLISHED' }));
    await expectApiError(
      service.publishTaskGroup({ creatorAccountId: 'cre123456789', taskGroupId: 'grp123456789' }),
      409,
      'TASK_GROUP_NOT_DRAFT',
    );

    taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(
      makeGroup({ status: 'DRAFT', active_task_count: 0 }),
    );
    await expectApiError(
      service.publishTaskGroup({ creatorAccountId: 'cre123456789', taskGroupId: 'grp123456789' }),
      409,
      'TASK_GROUP_EMPTY',
    );

    taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(
      makeGroup({ status: 'DRAFT', active_task_count: 1 }),
    );
    taskGroupMapper.updateStatus.mockResolvedValueOnce(makeGroup({ status: 'PUBLISHED' }));
    expect(
      (await service.publishTaskGroup({ creatorAccountId: 'cre123456789', taskGroupId: 'grp123456789' }))
        .status,
    ).toBe('PUBLISHED');

    taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(makeGroup({ status: 'DRAFT' }));
    await expectApiError(
      service.takedownTaskGroup({ creatorAccountId: 'cre123456789', taskGroupId: 'grp123456789' }),
      409,
      'TASK_GROUP_NOT_PUBLISHED',
    );

    taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(makeGroup({ status: 'PUBLISHED' }));
    taskGroupMapper.updateStatus.mockResolvedValueOnce(
      makeGroup({ status: 'TAKEDOWN', takedown_reason: 'CREATOR' }),
    );
    const takenDown = await service.takedownTaskGroup({
      creatorAccountId: 'cre123456789',
      taskGroupId: 'grp123456789',
    });
    expect(takenDown.status).toBe('TAKEDOWN');
    expect(subscriptionCodeMapper.revokeAllActiveByGroup).toHaveBeenCalledWith(
      'grp123456789',
      expect.anything(),
    );

    taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(
      makeGroup({ status: 'TAKEDOWN', takedown_reason: 'CREATOR' }),
    );
    taskGroupMapper.updateStatus.mockResolvedValueOnce(makeGroup({ status: 'PUBLISHED' }));
    expect(
      (await service.republishTaskGroup({ creatorAccountId: 'cre123456789', taskGroupId: 'grp123456789' }))
        .status,
    ).toBe('PUBLISHED');
    expect(complianceAuditLogMapper.insert).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: 'TASK_GROUP_REPUBLISHED' }),
      expect.anything(),
    );

    taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(
      makeGroup({ status: 'PUBLISHED', subscriber_count: 2 }),
    );
    await expectApiError(
      service.deleteTaskGroup({ creatorAccountId: 'cre123456789', taskGroupId: 'grp123456789' }),
      409,
      'TASK_GROUP_HAS_SUBSCRIBERS',
    );

    taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(makeGroup({ status: 'DRAFT' }));
    subscriptionMapper.existsAnyForGroup.mockResolvedValueOnce(false);
    taskGroupMapper.deleteByIdAndCreator.mockResolvedValueOnce(false);
    await expectApiError(
      service.deleteTaskGroup({ creatorAccountId: 'cre123456789', taskGroupId: 'grp123456789' }),
      409,
      'TASK_GROUP_HAS_SUBSCRIBERS',
    );

    taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(makeGroup({ status: 'DRAFT' }));
    subscriptionMapper.existsAnyForGroup.mockResolvedValueOnce(false);
    taskGroupMapper.deleteByIdAndCreator.mockResolvedValueOnce(true);
    expect(
      await service.deleteTaskGroup({ creatorAccountId: 'cre123456789', taskGroupId: 'grp123456789' }),
    ).toEqual({ deleted: true, taskGroupId: 'grp123456789' });
  });

  it('covers batchAppendTasks dryRun, limit exceeded, readonly, and draft sort order', async () => {
    const { service, taskGroupMapper, taskMapper } = setup();

    taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(
      makeGroup({ status: 'TAKEDOWN', takedown_reason: 'ACCOUNT_DELETED' }),
    );
    await expectApiError(
      service.batchAppendTasks({
        creatorAccountId: 'cre123456789',
        taskGroupId: 'grp123456789',
        tasks: [{ title: 'A', payload: { text: 'a' } }],
      }),
      409,
      'TASK_GROUP_READONLY',
    );

    taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(
      makeGroup({ status: 'DRAFT', active_task_count: MAX_TASKS_PER_GROUP }),
    );
    await expectApiError(
      service.batchAppendTasks({
        creatorAccountId: 'cre123456789',
        taskGroupId: 'grp123456789',
        tasks: [{ title: 'A', payload: { text: 'a' } }],
      }),
      409,
      'TASK_GROUP_TASK_LIMIT_EXCEEDED',
    );

    taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(
      makeGroup({ status: 'DRAFT', active_task_count: 0 }),
    );
    const dryRunResult = await service.batchAppendTasks({
      creatorAccountId: 'cre123456789',
      taskGroupId: 'grp123456789',
      tasks: [{ title: 'A', payload: { text: 'a' } }],
      dryRun: true,
    });
    expect(dryRunResult).toEqual({
      duplicateCount: 0,
      newCount: 1,
      dryRun: true,
      appendedIds: [],
    });
    expect(taskMapper.createBatch).not.toHaveBeenCalled();

    taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(
      makeGroup({ status: 'DRAFT', active_task_count: 0 }),
    );
    taskMapper.listActiveByGroup.mockResolvedValueOnce([]);
    taskMapper.createBatch.mockImplementationOnce(async (inputs) =>
      inputs.map((item) => makeTask({ id: item.id ?? 'tsk_draft_01', title: item.title })),
    );
    const draftAppend = await service.batchAppendTasks({
      creatorAccountId: 'cre123456789',
      taskGroupId: 'grp123456789',
      tasks: [{ title: 'Draft 1', payload: { text: 'body' } }],
    });
    expect(draftAppend.newCount).toBe(1);
    expect(taskMapper.createBatch.mock.calls[0][0][0].sortOrder).toBe(0);
  });

  it('covers hotUpdateTask validation, readonly, locked fields, and missing task/step', async () => {
    const { service, taskGroupMapper, taskMapper, taskStepMapper } = setup();

    await expectApiError(
      service.hotUpdateTask({
        creatorAccountId: 'cre123456789',
        taskGroupId: 'grp123456789',
        taskId: 'tsk123456789',
        stepId: 'stp123456789',
        title: 'Title',
        payload: { reference_text: 'x'.repeat(MAX_REFERENCE_TEXT_LENGTH + 1) },
      }),
      400,
      'TASK_GROUP_VALIDATION_FAILED',
    );

    taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(
      makeGroup({ status: 'TAKEDOWN', takedown_reason: 'ACCOUNT_DELETED' }),
    );
    await expectApiError(
      service.hotUpdateTask({
        creatorAccountId: 'cre123456789',
        taskGroupId: 'grp123456789',
        taskId: 'tsk123456789',
        stepId: 'stp123456789',
        title: 'Title',
        payload: { reference_text: 'short' },
      }),
      409,
      'TASK_GROUP_READONLY',
    );

    taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(
      makeGroup({ status: 'PUBLISHED', category: 'SPACED_REPETITION' }),
    );
    await expectApiError(
      service.hotUpdateTask({
        creatorAccountId: 'cre123456789',
        taskGroupId: 'grp123456789',
        taskId: 'tsk123456789',
        stepId: 'stp123456789',
        title: 'Title',
        payload: { reference_text: 'short' },
        category: 'ONE_TIME',
      }),
      409,
      'GROUP_FIELDS_LOCKED_AFTER_PUBLISH',
    );

    taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(makeGroup({ status: 'PUBLISHED' }));
    taskMapper.findByIdAndGroup.mockResolvedValueOnce(null);
    await expectApiError(
      service.hotUpdateTask({
        creatorAccountId: 'cre123456789',
        taskGroupId: 'grp123456789',
        taskId: 'tsk_missing1',
        stepId: 'stp123456789',
        title: 'Title',
        payload: { reference_text: 'short' },
      }),
      404,
      'TASK_NOT_FOUND',
    );

    taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(makeGroup({ status: 'PUBLISHED' }));
    taskMapper.findByIdAndGroup.mockResolvedValueOnce(makeTask({ id: 'tsk123456789' }));
    taskStepMapper.findById.mockResolvedValueOnce(makeStep({ task_id: 'other_task_1' }));
    await expectApiError(
      service.hotUpdateTask({
        creatorAccountId: 'cre123456789',
        taskGroupId: 'grp123456789',
        taskId: 'tsk123456789',
        stepId: 'stp123456789',
        title: 'Title',
        payload: { reference_text: 'short' },
      }),
      404,
      'TASK_STEP_NOT_FOUND',
    );
  });

  it('covers removeTask (HARD, SOFT, readonly, missing) and reorderTasks validation/success', async () => {
    const { service, taskGroupMapper, taskMapper, complianceAuditLogMapper } = setup();

    taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(
      makeGroup({ status: 'TAKEDOWN', takedown_reason: 'ACCOUNT_DELETED' }),
    );
    await expectApiError(
      service.removeTask({
        creatorAccountId: 'cre123456789',
        taskGroupId: 'grp123456789',
        taskId: 'tsk123456789',
      }),
      409,
      'TASK_GROUP_READONLY',
    );

    taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(makeGroup({ status: 'DRAFT' }));
    taskMapper.findByIdAndGroup.mockResolvedValueOnce(makeTask({ id: 'tsk_draft_01' }));
    expect(
      await service.removeTask({
        creatorAccountId: 'cre123456789',
        taskGroupId: 'grp123456789',
        taskId: 'tsk_draft_01',
      }),
    ).toEqual({ taskId: 'tsk_draft_01', removedMode: 'HARD' });
    expect(taskMapper.deleteById).toHaveBeenCalledTimes(1);

    taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(
      makeGroup({ status: 'PUBLISHED', active_task_count: 2 }),
    );
    taskMapper.findByIdAndGroup.mockResolvedValueOnce(makeTask({ id: 'tsk_soft_001' }));
    taskMapper.softRemove.mockResolvedValueOnce(makeTask({ id: 'tsk_soft_001', status: 'REMOVED' }));
    expect(
      await service.removeTask({
        creatorAccountId: 'cre123456789',
        taskGroupId: 'grp123456789',
        taskId: 'tsk_soft_001',
      }),
    ).toEqual({ taskId: 'tsk_soft_001', removedMode: 'SOFT' });
    expect(complianceAuditLogMapper.insert).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: 'TASK_REMOVED' }),
      expect.anything(),
    );

    taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(
      makeGroup({ status: 'PUBLISHED', active_task_count: 2 }),
    );
    taskMapper.findByIdAndGroup.mockResolvedValueOnce(makeTask({ id: 'tsk_soft_002' }));
    taskMapper.softRemove.mockResolvedValueOnce(null);
    await expectApiError(
      service.removeTask({
        creatorAccountId: 'cre123456789',
        taskGroupId: 'grp123456789',
        taskId: 'tsk_soft_002',
      }),
      404,
      'TASK_NOT_FOUND',
    );

    taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(
      makeGroup({ status: 'TAKEDOWN', takedown_reason: 'ACCOUNT_DELETED' }),
    );
    await expectApiError(
      service.reorderTasks({
        creatorAccountId: 'cre123456789',
        taskGroupId: 'grp123456789',
        taskIds: ['tsk_a', 'tsk_b'],
      }),
      409,
      'TASK_GROUP_READONLY',
    );

    taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(makeGroup({ status: 'PUBLISHED' }));
    taskMapper.listActiveByGroup.mockResolvedValueOnce([
      makeTask({ id: 'tsk_a' }),
      makeTask({ id: 'tsk_b' }),
    ]);
    await expectApiError(
      service.reorderTasks({
        creatorAccountId: 'cre123456789',
        taskGroupId: 'grp123456789',
        taskIds: ['tsk_a', 'tsk_a'],
      }),
      400,
      'INVALID_TASK_REORDER_LIST',
    );

    taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(makeGroup({ status: 'PUBLISHED' }));
    taskMapper.listActiveByGroup.mockResolvedValueOnce([
      makeTask({ id: 'tsk_a' }),
      makeTask({ id: 'tsk_b' }),
    ]);
    const reordered = await service.reorderTasks({
      creatorAccountId: 'cre123456789',
      taskGroupId: 'grp123456789',
      taskIds: ['tsk_b', 'tsk_a'],
    });
    expect(reordered).toEqual({ reorderedCount: 2 });
    expect(taskMapper.reorderBatch).toHaveBeenCalledWith(
      'grp123456789',
      [
        { id: 'tsk_b', sortOrder: 0 },
        { id: 'tsk_a', sortOrder: 1 },
      ],
      expect.anything(),
    );
  });
});
