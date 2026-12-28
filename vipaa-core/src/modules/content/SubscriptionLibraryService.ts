/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError, type DatabaseService } from '@topeetop/shared-core';
import type { DbClient } from '../../db/BaseMapper.js';
import type { SubscriptionMapper } from '../../db/SubscriptionMapper.js';
import type { TaskGroupMapper } from '../../db/TaskGroupMapper.js';
import type { TaskMapper } from '../../db/TaskMapper.js';
import type { TaskProgressMapper } from '../../db/TaskProgressMapper.js';
import type {
  SubscriptionRow,
  TakedownReason,
  TaskGroupCategory,
  TaskGroupRow,
  TaskGroupStatus,
} from '../../types/index.js';

export const MAX_PINNED_GROUPS = 2;

export interface SubscriptionLibraryServiceDeps {
  db: Pick<DatabaseService, 'executeTx'>;
  taskGroupMapper: TaskGroupMapper;
  taskMapper: TaskMapper;
  subscriptionMapper: SubscriptionMapper;
  taskProgressMapper: TaskProgressMapper;
}

export interface JoinStarterGroupInput {
  accountId: string;
  taskGroupId: string;
}

export interface JoinStarterGroupResult {
  taskGroupId: string;
  firstTaskId: string | null;
  isNewSubscription: boolean;
}

export interface SelfSubscribeInput {
  creatorAccountId: string;
  taskGroupId: string;
}

export interface SelfSubscribeResult {
  taskGroupId: string;
  isNewSubscription: boolean;
}

export interface LibraryShelfItem {
  taskGroupId: string;
  title: string;
  category: TaskGroupCategory;
  subCategory: string | null;
  subject: string | null;
  groupType: string | null;
  status: TaskGroupStatus;
  takedownReason: TakedownReason | null;
  activeTaskCount: number;
  masteredCount: number;
  isPinned: boolean;
  pinnedAt: Date | null;
  hasUnreadNew: boolean;
  latestTaskAddedAt: Date | null;
  lastViewedNewAt: Date | null;
}

export interface LibraryShelfResult {
  active: LibraryShelfItem[];
  unsubscribed: LibraryShelfItem[];
}

export interface TogglePinInput {
  accountId: string;
  taskGroupId: string;
  pinned: boolean;
}

export interface AccountGroupInput {
  accountId: string;
  taskGroupId: string;
}

function hasUnreadNewTasks(
  latestTaskAddedAt: Date | null,
  lastViewedNewAt: Date | null,
): boolean {
  if (!latestTaskAddedAt) {
    return false;
  }
  if (!lastViewedNewAt) {
    return true;
  }
  return new Date(latestTaskAddedAt).getTime() > new Date(lastViewedNewAt).getTime();
}

export class SubscriptionLibraryService {
  private readonly db: Pick<DatabaseService, 'executeTx'>;
  private readonly taskGroupMapper: TaskGroupMapper;
  private readonly taskMapper: TaskMapper;
  private readonly subscriptionMapper: SubscriptionMapper;
  private readonly taskProgressMapper: TaskProgressMapper;

  constructor(deps: SubscriptionLibraryServiceDeps) {
    this.db = deps.db;
    this.taskGroupMapper = deps.taskGroupMapper;
    this.taskMapper = deps.taskMapper;
    this.subscriptionMapper = deps.subscriptionMapper;
    this.taskProgressMapper = deps.taskProgressMapper;
  }

  async listOfficialStarterGroups(): Promise<TaskGroupRow[]> {
    return this.taskGroupMapper.listOfficialStarterGroups();
  }

  async joinStarterGroup(input: JoinStarterGroupInput): Promise<JoinStarterGroupResult> {
    return this.db.executeTx<JoinStarterGroupResult>(async (client: DbClient) => {
      const group = await this.taskGroupMapper.findById(input.taskGroupId, client);
      if (!group) {
        throw new ApiError('Task group not found', 404, 'TASK_GROUP_NOT_FOUND');
      }
      if (!group.is_official_starter || group.status !== 'PUBLISHED') {
        throw new ApiError(
          'Starter task group is not available',
          409,
          'STARTER_GROUP_NOT_AVAILABLE',
        );
      }

      const subscription = await this.subscriptionMapper.upsertSubscribe(
        {
          accountId: input.accountId,
          taskGroupId: input.taskGroupId,
        },
        client,
      );

      if (subscription.is_new_insert) {
        await this.taskGroupMapper.incrementSubscriberCount(input.taskGroupId, 1, client);
      }

      const activeTasks = await this.taskMapper.listActiveByGroup(input.taskGroupId, client);
      return {
        taskGroupId: input.taskGroupId,
        firstTaskId: activeTasks[0]?.id ?? null,
        isNewSubscription: subscription.is_new_insert,
      };
    });
  }

  async selfSubscribe(input: SelfSubscribeInput): Promise<SelfSubscribeResult> {
    return this.db.executeTx<SelfSubscribeResult>(async (client: DbClient) => {
      const group = await this.taskGroupMapper.findById(input.taskGroupId, client);
      if (!group) {
        throw new ApiError('Task group not found', 404, 'TASK_GROUP_NOT_FOUND');
      }
      if (group.creator_account_id !== input.creatorAccountId) {
        throw new ApiError('Forbidden task group access', 403, 'TASK_GROUP_FORBIDDEN');
      }
      if (group.status !== 'PUBLISHED') {
        throw new ApiError(
          'Task group must be published before subscribing',
          409,
          'TASK_GROUP_NOT_PUBLISHED',
        );
      }

      const subscription = await this.subscriptionMapper.upsertSubscribe(
        {
          accountId: input.creatorAccountId,
          taskGroupId: input.taskGroupId,
        },
        client,
      );

      if (subscription.is_new_insert) {
        await this.taskGroupMapper.incrementSubscriberCount(input.taskGroupId, 1, client);
      }

      return {
        taskGroupId: input.taskGroupId,
        isNewSubscription: subscription.is_new_insert,
      };
    });
  }

  async getLibraryShelf(input: { accountId: string }): Promise<LibraryShelfResult> {
    const subscriptions = await this.subscriptionMapper.listByAccount(input.accountId);
    const active: LibraryShelfItem[] = [];
    const unsubscribed: LibraryShelfItem[] = [];

    for (const subscription of subscriptions) {
      const group = await this.taskGroupMapper.findById(subscription.task_group_id);
      if (!group) {
        continue;
      }

      const masteredCount =
        subscription.status === 'SUBSCRIBED'
          ? await this.taskProgressMapper.countMasteredActiveByGroup(
              input.accountId,
              group.id,
            )
          : 0;

      const item: LibraryShelfItem = {
        taskGroupId: group.id,
        title: group.title,
        category: group.category,
        subCategory: group.sub_category,
        subject: group.subject,
        groupType: group.group_type,
        status: group.status,
        takedownReason: group.takedown_reason,
        activeTaskCount: group.active_task_count,
        masteredCount,
        isPinned: subscription.is_pinned,
        pinnedAt: subscription.pinned_at,
        hasUnreadNew: hasUnreadNewTasks(
          group.latest_task_added_at,
          subscription.last_viewed_new_at,
        ),
        latestTaskAddedAt: group.latest_task_added_at,
        lastViewedNewAt: subscription.last_viewed_new_at,
      };

      if (subscription.status === 'SUBSCRIBED') {
        active.push(item);
      } else {
        unsubscribed.push(item);
      }
    }

    return { active, unsubscribed };
  }

  async togglePin(input: TogglePinInput): Promise<SubscriptionRow> {
    return this.db.executeTx<SubscriptionRow>(async (client: DbClient) => {
      const existing = await this.subscriptionMapper.findByAccountAndGroup(
        input.accountId,
        input.taskGroupId,
        client,
      );
      if (!existing || existing.status !== 'SUBSCRIBED') {
        throw new ApiError('Active subscription not found', 404, 'SUBSCRIPTION_NOT_FOUND');
      }

      if (input.pinned && !existing.is_pinned) {
        const pinnedCount = await this.subscriptionMapper.countPinnedByAccount(
          input.accountId,
          client,
        );
        if (pinnedCount >= MAX_PINNED_GROUPS) {
          throw new ApiError(
            'Maximum number of pinned task groups exceeded',
            409,
            'PINNED_GROUPS_LIMIT_EXCEEDED',
          );
        }
      }

      const updated = await this.subscriptionMapper.updatePinned(
        input.accountId,
        input.taskGroupId,
        input.pinned,
        client,
      );
      if (!updated) {
        throw new ApiError('Active subscription not found', 404, 'SUBSCRIPTION_NOT_FOUND');
      }
      return updated;
    });
  }

  async ackNewTasks(input: AccountGroupInput): Promise<SubscriptionRow> {
    const updated = await this.subscriptionMapper.updateLastViewedNewAt(
      input.accountId,
      input.taskGroupId,
      new Date(),
    );
    if (!updated) {
      throw new ApiError('Subscription not found', 404, 'SUBSCRIPTION_NOT_FOUND');
    }
    return updated;
  }

  async unsubscribe(input: AccountGroupInput): Promise<SubscriptionRow> {
    const updated = await this.subscriptionMapper.unsubscribe(
      input.accountId,
      input.taskGroupId,
    );
    if (!updated) {
      throw new ApiError('Active subscription not found', 404, 'SUBSCRIPTION_NOT_FOUND');
    }
    return updated;
  }

  async restoreSubscription(input: AccountGroupInput): Promise<SubscriptionRow> {
    return this.db.executeTx<SubscriptionRow>(async (client: DbClient) => {
      const existing = await this.subscriptionMapper.findByAccountAndGroup(
        input.accountId,
        input.taskGroupId,
        client,
      );
      if (!existing) {
        throw new ApiError('Subscription not found', 404, 'SUBSCRIPTION_NOT_FOUND');
      }
      if (existing.status === 'SUBSCRIBED') {
        return existing;
      }

      return this.subscriptionMapper.upsertSubscribe(
        {
          accountId: input.accountId,
          taskGroupId: input.taskGroupId,
        },
        client,
      );
    });
  }
}
