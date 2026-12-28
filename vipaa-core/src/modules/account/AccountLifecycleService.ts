/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError, type DatabaseService } from '@topeetop/shared-core';
import type { DbClient } from '../../db/BaseMapper.js';
import type { AccountStatus } from '../../types/index.js';
import type { ComplianceAuditLogMapper } from '../../db/ComplianceAuditLogMapper.js';
import type { SubscriptionCodeMapper } from '../../db/SubscriptionCodeMapper.js';
import type { TaskGroupMapper } from '../../db/TaskGroupMapper.js';
import type { UserProfileMapper } from '../../db/UserProfileMapper.js';
import { sanitizeForLog } from '../shared/masking.utils.js';

export interface AuthAccountDeactivator {
  verifyPassword(accountId: string, password: string): Promise<boolean>;
  deactivateAndReleasePhone(
    accountId: string,
    options: { releasePhone: boolean },
  ): Promise<void>;
}

export interface AccountLifecycleLogger {
  warn: (msg: string, ctx?: unknown) => void;
  error: (msg: string, ctx?: unknown) => void;
}

export interface AccountLifecycleServiceDeps {
  db: Pick<DatabaseService, 'executeTx'>;
  userProfileMapper: UserProfileMapper;
  taskGroupMapper: TaskGroupMapper;
  complianceAuditLogMapper: ComplianceAuditLogMapper;
  subscriptionCodeMapper: SubscriptionCodeMapper;
  authDeactivator: AuthAccountDeactivator;
  logger?: AccountLifecycleLogger;
}

export interface RequestAccountDeletionInput {
  accountId: string;
  password: string;
}

export interface RequestAccountDeletionResult {
  status: 'DELETED' | 'DELETING';
  archivedGroupCount: number;
  readonlyGroupCount: number;
}

export interface CompensatePendingDeletionsResult {
  scanned: number;
  completed: number;
  failed: number;
}

export class AccountLifecycleService {
  private readonly db: Pick<DatabaseService, 'executeTx'>;
  private readonly userProfileMapper: UserProfileMapper;
  private readonly taskGroupMapper: TaskGroupMapper;
  private readonly complianceAuditLogMapper: ComplianceAuditLogMapper;
  private readonly subscriptionCodeMapper: SubscriptionCodeMapper;
  private readonly authDeactivator: AuthAccountDeactivator;
  private readonly logger?: AccountLifecycleLogger;

  constructor(deps: AccountLifecycleServiceDeps) {
    this.db = deps.db;
    this.userProfileMapper = deps.userProfileMapper;
    this.taskGroupMapper = deps.taskGroupMapper;
    this.complianceAuditLogMapper = deps.complianceAuditLogMapper;
    this.subscriptionCodeMapper = deps.subscriptionCodeMapper;
    this.authDeactivator = deps.authDeactivator;
    this.logger = deps.logger;
  }

  async getAccountStatus(accountId: string): Promise<AccountStatus | null> {
    const profile = await this.userProfileMapper.findByAccountId(accountId);
    return profile?.account_status ?? null;
  }

  async requestAccountDeletion(
    input: RequestAccountDeletionInput,
  ): Promise<RequestAccountDeletionResult> {
    const profile = await this.userProfileMapper.findByAccountId(input.accountId);
    if (!profile) {
      throw new ApiError('Account not found', 404, 'ACCOUNT_NOT_FOUND');
    }

    if (profile.is_permanent_root_admin) {
      throw new ApiError(
        'Permanent root admin account cannot be self-deleted',
        403,
        'ROOT_ADMIN_DELETE_FORBIDDEN',
      );
    }

    if (profile.account_status === 'BANNED') {
      throw new ApiError(
        'Banned account cannot be self-deleted',
        403,
        'BANNED_ACCOUNT_DELETE_FORBIDDEN',
      );
    }

    if (profile.account_status === 'DELETED') {
      return {
        status: 'DELETED',
        archivedGroupCount: 0,
        readonlyGroupCount: 0,
      };
    }

    let archivedGroupCount = 0;
    let readonlyGroupCount = 0;

    if (profile.account_status === 'ACTIVE') {
      const passwordValid = await this.authDeactivator.verifyPassword(
        input.accountId,
        input.password,
      );
      if (!passwordValid) {
        throw new ApiError('Invalid password', 401, 'INVALID_PASSWORD');
      }

      // Phase 1: short local DB transaction marks account DELETING and archives creator groups
      const phaseOneCounts = await this.db.executeTx<{
        archivedGroupCount: number;
        readonlyGroupCount: number;
      }>(async (client: DbClient) => {
        await this.userProfileMapper.updateAccountStatus(
          input.accountId,
          'DELETING',
          client,
        );

        const groups = await this.taskGroupMapper.listByCreator(
          input.accountId,
          undefined,
          client,
        );

        let localArchived = 0;
        let localReadonly = 0;

        for (const group of groups) {
          if (group.status === 'PUBLISHED' && group.subscriber_count > 0) {
            await this.subscriptionCodeMapper.revokeAllActiveByGroup(
              group.id,
              client,
            );
            await this.taskGroupMapper.updateStatus(
              group.id,
              'TAKEDOWN',
              'ACCOUNT_DELETED',
              client,
            );
            localReadonly += 1;
          } else if (group.status === 'PUBLISHED' || group.status === 'DRAFT') {
            await this.subscriptionCodeMapper.revokeAllActiveByGroup(
              group.id,
              client,
            );
            await this.taskGroupMapper.updateStatus(
              group.id,
              'TAKEDOWN',
              'ACCOUNT_DELETED',
              client,
            );
            localArchived += 1;
          }
        }

        await this.complianceAuditLogMapper.insert(
          {
            accountId: input.accountId,
            actorId: input.accountId,
            eventType: 'ACCOUNT_DELETION_REQUESTED',
            payload: {
              archivedGroupCount: localArchived,
              readonlyGroupCount: localReadonly,
            },
          },
          client,
        );

        return {
          archivedGroupCount: localArchived,
          readonlyGroupCount: localReadonly,
        };
      });

      archivedGroupCount = phaseOneCounts.archivedGroupCount;
      readonlyGroupCount = phaseOneCounts.readonlyGroupCount;
    }

    // Phase 2: external auth-core deactivation and phone release
    try {
      await this.authDeactivator.deactivateAndReleasePhone(input.accountId, {
        releasePhone: true,
      });

      await this.db.executeTx<void>(async (client: DbClient) => {
        await this.userProfileMapper.updateAccountStatus(
          input.accountId,
          'DELETED',
          client,
        );
        await this.complianceAuditLogMapper.insert(
          {
            accountId: input.accountId,
            actorId: input.accountId,
            eventType: 'ACCOUNT_DELETED',
            payload: { releasePhone: true },
          },
          client,
        );
      });

      return {
        status: 'DELETED',
        archivedGroupCount,
        readonlyGroupCount,
      };
    } catch (error: unknown) {
      const errorMessage =
        error instanceof Error ? error.message : 'UNKNOWN_ERROR';
      this.logger?.warn(
        'Account deletion phase 2 failed; leaving DELETING for compensation',
        sanitizeForLog({
          accountId: input.accountId,
          errorMessage,
        }),
      );
      return {
        status: 'DELETING',
        archivedGroupCount,
        readonlyGroupCount,
      };
    }
  }

  async compensatePendingDeletions(
    limit = 50,
  ): Promise<CompensatePendingDeletionsResult> {
    const pendingProfiles = await this.userProfileMapper.listByAccountStatus(
      'DELETING',
      limit,
    );

    let completed = 0;
    let failed = 0;

    for (const profile of pendingProfiles) {
      try {
        await this.authDeactivator.deactivateAndReleasePhone(
          profile.account_id,
          { releasePhone: true },
        );

        await this.db.executeTx<void>(async (client: DbClient) => {
          await this.userProfileMapper.updateAccountStatus(
            profile.account_id,
            'DELETED',
            client,
          );
          await this.complianceAuditLogMapper.insert(
            {
              accountId: profile.account_id,
              actorId: null,
              eventType: 'ACCOUNT_DELETED',
              payload: { releasePhone: true, compensated: true },
            },
            client,
          );
        });
        completed += 1;
      } catch (error: unknown) {
        const errorMessage =
          error instanceof Error ? error.message : 'UNKNOWN_ERROR';
        this.logger?.error(
          'Account deletion compensation failed',
          sanitizeForLog({
            accountId: profile.account_id,
            errorMessage,
          }),
        );
        failed += 1;
      }
    }

    return {
      scanned: pendingProfiles.length,
      completed,
      failed,
    };
  }
}
