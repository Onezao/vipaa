/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError, type DatabaseService } from '@topeetop/shared-core';
import type { DbClient } from '../../src/db/BaseMapper.js';
import type { ComplianceAuditLogMapper } from '../../src/db/ComplianceAuditLogMapper.js';
import type { SubscriptionCodeMapper } from '../../src/db/SubscriptionCodeMapper.js';
import type { SubscriptionMapper } from '../../src/db/SubscriptionMapper.js';
import type { TaskGroupMapper } from '../../src/db/TaskGroupMapper.js';
import {
  MAX_ACTIVE_CODES_PER_GROUP,
  SUBSCRIPTION_CODE_ALPHABET,
  SubscriptionCodeService,
  generateSubscriptionCode,
} from '../../src/modules/content/SubscriptionCodeService.js';
import type {
  SubscriptionCodeRow,
  SubscriptionRow,
  TaskGroupRow,
} from '../../src/types/index.js';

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
