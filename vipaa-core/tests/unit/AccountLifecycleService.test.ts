/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { DatabaseService } from '@topeetop/shared-core';
import type { DbClient } from '../../src/db/BaseMapper.js';
import type { ComplianceAuditLogMapper } from '../../src/db/ComplianceAuditLogMapper.js';
import type { SubscriptionCodeMapper } from '../../src/db/SubscriptionCodeMapper.js';
import type { TaskGroupMapper } from '../../src/db/TaskGroupMapper.js';
import type { UserProfileMapper } from '../../src/db/UserProfileMapper.js';
import {
  AccountLifecycleService,
  type AuthAccountDeactivator,
} from '../../src/modules/account/AccountLifecycleService.js';
import type { TaskGroupRow, UserProfileRow } from '../../src/types/index.js';

const NOW = new Date('2026-12-27T04:00:00.000Z'); // 2026-12-27 12:00:00 CST (UTC+8)

function createMockDb() {
  const mockClient: DbClient = {
    query: jest.fn(),
  };
  const executeTx = jest.fn(
    async <T>(callback: (client: DbClient) => Promise<T>): Promise<T> =>
      callback(mockClient),
  );
  return {
    db: { executeTx: executeTx as DatabaseService['executeTx'] },
  };
}

function createUserProfile(
  overrides: Partial<UserProfileRow> = {},
): UserProfileRow {
  return {
    account_id: 'acc123456789',
    account_status: 'ACTIVE',
    nickname: 'Tester',
    avatar_key: null,
    bio: null,
    gender: null,
    locale: 'zh-CN',
    daily_new_limit: 2,
    daily_review_limit: 5,
    fuzzy_pinyin_enabled: false,
    is_creator_whitelisted: false,
    is_permanent_root_admin: false,
    created_at: NOW,
    updated_at: NOW,
    ...overrides,
  };
}

function createTaskGroup(overrides: Partial<TaskGroupRow> = {}): TaskGroupRow {
  return {
    id: 'grp123456789',
    creator_account_id: 'acc123456789',
    title: 'Sample Group',
    category: 'SPACED_REPETITION',
    sub_category: null,
    subject: null,
    group_type: null,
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

describe('AccountLifecycleService', () => {
  function setup() {
    const { db } = createMockDb();
    const userProfileMapper = {
      findByAccountId: jest.fn().mockResolvedValue(createUserProfile()),
      updateAccountStatus: jest.fn().mockResolvedValue(createUserProfile()),
      listByAccountStatus: jest.fn().mockResolvedValue([]),
    } as unknown as jest.Mocked<UserProfileMapper>;

    const taskGroupMapper = {
      listByCreator: jest.fn().mockResolvedValue([]),
      updateStatus: jest.fn().mockResolvedValue(createTaskGroup()),
    } as unknown as jest.Mocked<TaskGroupMapper>;

    const complianceAuditLogMapper = {
      insert: jest.fn().mockResolvedValue({}),
    } as unknown as jest.Mocked<ComplianceAuditLogMapper>;

    const subscriptionCodeMapper = {
      revokeAllActiveByGroup: jest.fn().mockResolvedValue(1),
    } as unknown as jest.Mocked<SubscriptionCodeMapper>;

    const authDeactivator: jest.Mocked<AuthAccountDeactivator> = {
      verifyPassword: jest.fn().mockResolvedValue(true),
      deactivateAndReleasePhone: jest.fn().mockResolvedValue(undefined),
    };

    const logger = {
      warn: jest.fn(),
      error: jest.fn(),
    };

    const service = new AccountLifecycleService({
      db,
      userProfileMapper,
      taskGroupMapper,
      complianceAuditLogMapper,
      subscriptionCodeMapper,
      authDeactivator,
      logger,
    });

    return {
      service,
      userProfileMapper,
      taskGroupMapper,
      complianceAuditLogMapper,
      subscriptionCodeMapper,
      authDeactivator,
      logger,
    };
  }

  it('blocks root admin, banned accounts, and wrong password', async () => {
    const ctx = setup();

    ctx.userProfileMapper.findByAccountId.mockResolvedValueOnce(
      createUserProfile({ is_permanent_root_admin: true }),
    );
    await expect(
      ctx.service.requestAccountDeletion({
        accountId: 'acc123456789',
        password: 'secret-password',
      }),
    ).rejects.toMatchObject({
      statusCode: 403,
      errorCode: 'ROOT_ADMIN_DELETE_FORBIDDEN',
    });

    ctx.userProfileMapper.findByAccountId.mockResolvedValueOnce(
      createUserProfile({ account_status: 'BANNED' }),
    );
    await expect(
      ctx.service.requestAccountDeletion({
        accountId: 'acc123456789',
        password: 'secret-password',
      }),
    ).rejects.toMatchObject({
      statusCode: 403,
      errorCode: 'BANNED_ACCOUNT_DELETE_FORBIDDEN',
    });

    ctx.authDeactivator.verifyPassword.mockResolvedValueOnce(false);
    await expect(
      ctx.service.requestAccountDeletion({
        accountId: 'acc123456789',
        password: 'wrong-password',
      }),
    ).rejects.toMatchObject({
      statusCode: 401,
      errorCode: 'INVALID_PASSWORD',
    });
  });

  it('executes two-phase deletion, archives creator groups, revokes codes, and marks DELETED', async () => {
    const ctx = setup();
    ctx.taskGroupMapper.listByCreator.mockResolvedValue([
      createTaskGroup({ id: 'grp-sub', status: 'PUBLISHED', subscriber_count: 3 }),
      createTaskGroup({ id: 'grp-pub', status: 'PUBLISHED', subscriber_count: 0 }),
      createTaskGroup({ id: 'grp-drf', status: 'DRAFT', subscriber_count: 0 }),
    ]);

    const res = await ctx.service.requestAccountDeletion({
      accountId: 'acc123456789',
      password: 'correct-password',
    });

    expect(res).toEqual({
      status: 'DELETED',
      archivedGroupCount: 2,
      readonlyGroupCount: 1,
    });
    expect(ctx.userProfileMapper.updateAccountStatus).toHaveBeenNthCalledWith(
      1,
      'acc123456789',
      'DELETING',
      expect.anything(),
    );
    expect(ctx.userProfileMapper.updateAccountStatus).toHaveBeenNthCalledWith(
      2,
      'acc123456789',
      'DELETED',
      expect.anything(),
    );
    expect(ctx.subscriptionCodeMapper.revokeAllActiveByGroup).toHaveBeenCalledTimes(3);
    expect(ctx.taskGroupMapper.updateStatus).toHaveBeenCalledWith(
      'grp-sub',
      'TAKEDOWN',
      'ACCOUNT_DELETED',
      expect.anything(),
    );
    expect(ctx.authDeactivator.deactivateAndReleasePhone).toHaveBeenCalledWith(
      'acc123456789',
      { releasePhone: true },
    );
    expect(ctx.complianceAuditLogMapper.insert).toHaveBeenCalledTimes(2);
  });

  it('leaves DELETING on phase 2 failure and completes cleanly via compensatePendingDeletions', async () => {
    const ctx = setup();
    ctx.authDeactivator.deactivateAndReleasePhone.mockRejectedValueOnce(
      new Error('auth-core temporary timeout'),
    );

    const first = await ctx.service.requestAccountDeletion({
      accountId: 'acc123456789',
      password: 'super-secret-password',
    });

    expect(first.status).toBe('DELETING');
    expect(ctx.logger.warn).toHaveBeenCalledTimes(1);
    const serializedLog = JSON.stringify(ctx.logger.warn.mock.calls[0]);
    expect(serializedLog).not.toContain('super-secret-password');

    ctx.userProfileMapper.listByAccountStatus.mockResolvedValueOnce([
      createUserProfile({ account_id: 'acc123456789', account_status: 'DELETING' }),
    ]);

    const comp = await ctx.service.compensatePendingDeletions(50);
    expect(comp).toEqual({ scanned: 1, completed: 1, failed: 0 });
    expect(ctx.userProfileMapper.updateAccountStatus).toHaveBeenLastCalledWith(
      'acc123456789',
      'DELETED',
      expect.anything(),
    );
  });
});
