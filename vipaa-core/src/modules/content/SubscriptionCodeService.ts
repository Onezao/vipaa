/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { randomInt } from 'node:crypto';
import { ApiError, type DatabaseService } from '@topeetop/shared-core';
import type { DbClient } from '../../db/BaseMapper.js';
import type { ComplianceAuditLogMapper } from '../../db/ComplianceAuditLogMapper.js';
import type { SubscriptionCodeMapper } from '../../db/SubscriptionCodeMapper.js';
import type { SubscriptionMapper } from '../../db/SubscriptionMapper.js';
import type { TaskGroupMapper } from '../../db/TaskGroupMapper.js';
import type { UserProfileMapper } from '../../db/UserProfileMapper.js';
import type {
  SubscriptionCodeRow,
  SubscriptionCodeType,
  TaskGroupRow,
} from '../../types/index.js';
import { isActivePermanentRootAdmin } from './contentPermissions.utils.js';

export const SUBSCRIPTION_CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
export const SUBSCRIPTION_CODE_LENGTH = 8;
export const MAX_ACTIVE_CODES_PER_GROUP = 20;
export const MAX_SHARED_CODE_USES = 1000;
const MAX_CODE_GENERATION_RETRIES = 5;
const SUBSCRIPTION_CODE_REGEX = /^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{8}$/;

export function normalizeSubscriptionCode(rawCode: string): string {
  return rawCode.replace(/\s+/g, '').toUpperCase();
}

export function generateSubscriptionCode(): string {
  let code = '';
  for (let i = 0; i < SUBSCRIPTION_CODE_LENGTH; i += 1) {
    code += SUBSCRIPTION_CODE_ALPHABET[randomInt(0, SUBSCRIPTION_CODE_ALPHABET.length)];
  }
  return code;
}

function isUniqueViolationError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }
  const err = error as { code?: unknown; message?: unknown };
  if (err.code === '23505') {
    return true;
  }
  return typeof err.message === 'string' && /duplicate key|unique constraint/i.test(err.message);
}

export interface SubscriptionCodeServiceDeps {
  db: Pick<DatabaseService, 'executeTx'>;
  taskGroupMapper: TaskGroupMapper;
  subscriptionCodeMapper: SubscriptionCodeMapper;
  subscriptionMapper: SubscriptionMapper;
  complianceAuditLogMapper: ComplianceAuditLogMapper;
  userProfileMapper?: UserProfileMapper;
}

export interface GenerateCodeInput {
  creatorAccountId: string;
  taskGroupId: string;
  codeType: SubscriptionCodeType;
  maxUses?: number;
  expiresAt?: string | Date | null;
}

export interface RevokeCodeInput {
  creatorAccountId: string;
  taskGroupId: string;
  codeId: string;
}

export interface ListCodesInput {
  creatorAccountId: string;
  taskGroupId: string;
}

export interface RedeemCodeInput {
  accountId: string;
  rawCode: string;
}

export interface RedeemCodeResult {
  taskGroupId: string;
  title: string;
  isNewSubscription: boolean;
  isRestored: boolean;
}

export class SubscriptionCodeService {
  private readonly db: Pick<DatabaseService, 'executeTx'>;
  private readonly taskGroupMapper: TaskGroupMapper;
  private readonly subscriptionCodeMapper: SubscriptionCodeMapper;
  private readonly subscriptionMapper: SubscriptionMapper;
  private readonly complianceAuditLogMapper: ComplianceAuditLogMapper;
  private readonly userProfileMapper?: UserProfileMapper;

  constructor(deps: SubscriptionCodeServiceDeps) {
    this.db = deps.db;
    this.taskGroupMapper = deps.taskGroupMapper;
    this.subscriptionCodeMapper = deps.subscriptionCodeMapper;
    this.subscriptionMapper = deps.subscriptionMapper;
    this.complianceAuditLogMapper = deps.complianceAuditLogMapper;
    this.userProfileMapper = deps.userProfileMapper;
  }

  private async assertGroupOwnership(
    taskGroupId: string,
    creatorAccountId: string,
    client?: DbClient,
  ): Promise<TaskGroupRow> {
    const group = await this.taskGroupMapper.findById(taskGroupId, client);
    if (!group) {
      throw new ApiError('Task group not found', 404, 'TASK_GROUP_NOT_FOUND');
    }
    if (group.creator_account_id !== creatorAccountId) {
      const isAllowedAdmin =
        group.is_official_starter === true &&
        (await isActivePermanentRootAdmin(this.userProfileMapper, creatorAccountId, client));
      if (!isAllowedAdmin) {
        throw new ApiError('Forbidden task group access', 403, 'TASK_GROUP_FORBIDDEN');
      }
    }
    return group;
  }

  async generateCode(input: GenerateCodeInput): Promise<SubscriptionCodeRow> {
    const group = await this.assertGroupOwnership(input.taskGroupId, input.creatorAccountId);
    if (group.status !== 'PUBLISHED') {
      throw new ApiError(
        'Subscription codes can only be generated for published task groups',
        409,
        'TASK_GROUP_NOT_PUBLISHED',
      );
    }

    let resolvedMaxUses: number;
    if (input.codeType === 'SINGLE_USE') {
      resolvedMaxUses = 1;
    } else if (
      typeof input.maxUses === 'number' &&
      Number.isInteger(input.maxUses) &&
      input.maxUses >= 1 &&
      input.maxUses <= MAX_SHARED_CODE_USES
    ) {
      resolvedMaxUses = input.maxUses;
    } else {
      throw new ApiError(
        'maxUses must be an integer between 1 and 1000 for LIMITED_SHARED codes',
        400,
        'INVALID_CODE_MAX_USES',
      );
    }

    let expiresAtDate: Date | null = null;
    if (input.expiresAt !== undefined && input.expiresAt !== null) {
      const parsed =
        input.expiresAt instanceof Date ? input.expiresAt : new Date(input.expiresAt);
      if (Number.isNaN(parsed.getTime()) || parsed.getTime() <= Date.now()) {
        throw new ApiError(
          'expiresAt must be a valid future timestamp',
          400,
          'INVALID_CODE_EXPIRES_AT',
        );
      }
      expiresAtDate = parsed;
    }

    await this.subscriptionCodeMapper.expireOverdueByGroup(input.taskGroupId);
    const activeCount = await this.subscriptionCodeMapper.countActiveByGroup(input.taskGroupId);
    if (activeCount >= MAX_ACTIVE_CODES_PER_GROUP) {
      throw new ApiError(
        'Active subscription code limit exceeded for this task group',
        409,
        'ACTIVE_CODES_LIMIT_EXCEEDED',
      );
    }

    let created: SubscriptionCodeRow | null = null;
    for (let attempt = 0; attempt < MAX_CODE_GENERATION_RETRIES; attempt += 1) {
      const candidateCode = generateSubscriptionCode();
      try {
        created = await this.subscriptionCodeMapper.create({
          taskGroupId: input.taskGroupId,
          creatorAccountId: input.creatorAccountId,
          code: candidateCode,
          codeType: input.codeType,
          maxUses: resolvedMaxUses,
          expiresAt: expiresAtDate,
        });
        break;
      } catch (error) {
        if (isUniqueViolationError(error)) {
          continue;
        }
        throw error;
      }
    }

    if (!created) {
      throw new ApiError(
        'Failed to generate unique subscription code after retries',
        500,
        'SUBSCRIPTION_CODE_GENERATION_FAILED',
      );
    }

    await this.complianceAuditLogMapper.insert({
      accountId: input.creatorAccountId,
      actorId: input.creatorAccountId,
      eventType: 'SUBSCRIPTION_CODE_CREATED',
      payload: {
        taskGroupId: input.taskGroupId,
        codeId: created.id,
        codeType: created.code_type,
        maxUses: created.max_uses,
      },
    });

    return created;
  }

  async revokeCode(input: RevokeCodeInput): Promise<SubscriptionCodeRow> {
    await this.assertGroupOwnership(input.taskGroupId, input.creatorAccountId);

    const revoked = await this.subscriptionCodeMapper.revokeByGroupAndId(
      input.taskGroupId,
      input.codeId,
    );
    if (!revoked) {
      throw new ApiError(
        'Active subscription code not found',
        404,
        'SUBSCRIPTION_CODE_NOT_FOUND',
      );
    }

    await this.complianceAuditLogMapper.insert({
      accountId: input.creatorAccountId,
      actorId: input.creatorAccountId,
      eventType: 'SUBSCRIPTION_CODE_REVOKED',
      payload: {
        taskGroupId: input.taskGroupId,
        codeId: revoked.id,
      },
    });

    return revoked;
  }

  async listCodes(input: ListCodesInput): Promise<SubscriptionCodeRow[]> {
    const group = await this.assertGroupOwnership(input.taskGroupId, input.creatorAccountId);
    await this.subscriptionCodeMapper.expireOverdueByGroup(input.taskGroupId);
    const isRootAdminViewingStarterGroup =
      group.is_official_starter === true &&
      (await isActivePermanentRootAdmin(this.userProfileMapper, input.creatorAccountId));
    if (isRootAdminViewingStarterGroup) {
      return this.subscriptionCodeMapper.listByGroup(input.taskGroupId);
    }
    return this.subscriptionCodeMapper.listByGroupAndCreator(
      input.taskGroupId,
      input.creatorAccountId,
    );
  }

  async redeemCode(input: RedeemCodeInput): Promise<RedeemCodeResult> {
    const normalizedCode = normalizeSubscriptionCode(input.rawCode);
    if (!SUBSCRIPTION_CODE_REGEX.test(normalizedCode)) {
      throw new ApiError(
        'Invalid subscription code format',
        400,
        'INVALID_SUBSCRIPTION_CODE',
      );
    }

    return this.db.executeTx<RedeemCodeResult>(async (client: DbClient) => {
      const codeRow = await this.subscriptionCodeMapper.findByCode(normalizedCode, client);
      if (!codeRow) {
        throw new ApiError('Subscription code not found', 404, 'SUBSCRIPTION_CODE_NOT_FOUND');
      }

      const group = await this.taskGroupMapper.findById(codeRow.task_group_id, client);
      if (!group || group.status !== 'PUBLISHED') {
        throw new ApiError('Task group is not published', 409, 'TASK_GROUP_NOT_PUBLISHED');
      }

      if (codeRow.status === 'REVOKED') {
        throw new ApiError('Subscription code has been revoked', 409, 'SUBSCRIPTION_CODE_REVOKED');
      }

      if (
        codeRow.status === 'EXPIRED' ||
        (codeRow.expires_at !== null && new Date(codeRow.expires_at).getTime() <= Date.now())
      ) {
        throw new ApiError('Subscription code has expired', 409, 'SUBSCRIPTION_CODE_EXPIRED');
      }

      if (codeRow.status === 'EXHAUSTED') {
        throw new ApiError(
          'Subscription code has been exhausted',
          409,
          'SUBSCRIPTION_CODE_EXHAUSTED',
        );
      }

      const existingSubscription = await this.subscriptionMapper.findByAccountAndGroup(
        input.accountId,
        codeRow.task_group_id,
        client,
      );
      if (existingSubscription && existingSubscription.status === 'SUBSCRIBED') {
        throw new ApiError(
          'Already subscribed to this task group',
          409,
          'ALREADY_SUBSCRIBED',
        );
      }

      const redeemedCode = await this.subscriptionCodeMapper.redeemAtomically(codeRow.id, client);
      if (!redeemedCode) {
        throw new ApiError(
          'Subscription code has been exhausted',
          409,
          'SUBSCRIPTION_CODE_EXHAUSTED',
        );
      }

      const subscription = await this.subscriptionMapper.upsertSubscribe(
        {
          accountId: input.accountId,
          taskGroupId: codeRow.task_group_id,
          sourceCodeId: codeRow.id,
        },
        client,
      );

      if (subscription.is_new_insert) {
        await this.taskGroupMapper.incrementSubscriberCount(codeRow.task_group_id, 1, client);
      }

      return {
        taskGroupId: group.id,
        title: group.title,
        isNewSubscription: subscription.is_new_insert,
        isRestored: !subscription.is_new_insert,
      };
    });
  }
}
