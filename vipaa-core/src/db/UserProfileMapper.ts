/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { DatabaseService } from '@topeetop/shared-core';
import type { AccountStatus, LocaleCode, UserProfileRow } from '../types/index.js';
import { BaseMapper, type DbClient } from './BaseMapper.js';

export interface CreateUserProfileInput {
  accountId: string;
  accountStatus?: AccountStatus;
  nickname?: string | null;
  avatarKey?: string | null;
  bio?: string | null;
  gender?: string | null;
  locale?: LocaleCode;
  dailyNewLimit?: number;
  dailyReviewLimit?: number;
  fuzzyPinyinEnabled?: boolean;
  isCreatorWhitelisted?: boolean;
  isPermanentRootAdmin?: boolean;
}

export interface UpdateUserProfileInput {
  nickname?: string | null;
  avatarKey?: string | null;
  bio?: string | null;
  gender?: string | null;
  locale?: LocaleCode;
}

export interface UpdateStudySettingsInput {
  dailyNewLimit?: number;
  dailyReviewLimit?: number;
  fuzzyPinyinEnabled?: boolean;
}

export class UserProfileMapper extends BaseMapper {
  constructor(db?: DatabaseService) {
    super(db);
  }

  async findByAccountId(accountId: string, client?: DbClient): Promise<UserProfileRow | null> {
    return this.queryOne<UserProfileRow>(
      `SELECT *
       FROM vipaa.user_profiles
       WHERE account_id = $1`,
      [accountId],
      client,
    );
  }

  async create(input: CreateUserProfileInput, client?: DbClient): Promise<UserProfileRow> {
    const row = await this.queryOne<UserProfileRow>(
      `INSERT INTO vipaa.user_profiles (
         account_id,
         account_status,
         nickname,
         avatar_key,
         bio,
         gender,
         locale,
         daily_new_limit,
         daily_review_limit,
         fuzzy_pinyin_enabled,
         is_creator_whitelisted,
         is_permanent_root_admin
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       RETURNING *`,
      [
        input.accountId,
        input.accountStatus ?? 'ACTIVE',
        input.nickname ?? null,
        input.avatarKey ?? null,
        input.bio ?? null,
        input.gender ?? null,
        input.locale ?? 'zh-CN',
        input.dailyNewLimit ?? 2,
        input.dailyReviewLimit ?? 5,
        input.fuzzyPinyinEnabled ?? false,
        input.isCreatorWhitelisted ?? false,
        input.isPermanentRootAdmin ?? false,
      ],
      client,
    );
    if (!row) {
      throw new Error('USER_PROFILE_CREATE_FAILED');
    }
    return row;
  }

  async ensureExists(accountId: string, client?: DbClient): Promise<UserProfileRow> {
    const existing = await this.findByAccountId(accountId, client);
    if (existing) {
      return existing;
    }

    const inserted = await this.queryOne<UserProfileRow>(
      `INSERT INTO vipaa.user_profiles (account_id)
       VALUES ($1)
       ON CONFLICT (account_id) DO NOTHING
       RETURNING *`,
      [accountId],
      client,
    );
    if (inserted) {
      return inserted;
    }

    const refetched = await this.findByAccountId(accountId, client);
    if (!refetched) {
      throw new Error('USER_PROFILE_CREATE_FAILED');
    }
    return refetched;
  }

  async updateProfile(
    accountId: string,
    input: UpdateUserProfileInput,
    client?: DbClient,
  ): Promise<UserProfileRow | null> {
    const setClauses: string[] = [];
    const params: unknown[] = [accountId];

    if (input.nickname !== undefined) {
      params.push(input.nickname);
      setClauses.push(`nickname = $${params.length}`);
    }
    if (input.avatarKey !== undefined) {
      params.push(input.avatarKey);
      setClauses.push(`avatar_key = $${params.length}`);
    }
    if (input.bio !== undefined) {
      params.push(input.bio);
      setClauses.push(`bio = $${params.length}`);
    }
    if (input.gender !== undefined) {
      params.push(input.gender);
      setClauses.push(`gender = $${params.length}`);
    }
    if (input.locale !== undefined) {
      params.push(input.locale);
      setClauses.push(`locale = $${params.length}`);
    }

    if (setClauses.length === 0) {
      return this.findByAccountId(accountId, client);
    }

    setClauses.push('updated_at = NOW()');

    return this.queryOne<UserProfileRow>(
      `UPDATE vipaa.user_profiles
       SET ${setClauses.join(', ')}
       WHERE account_id = $1
       RETURNING *`,
      params,
      client,
    );
  }

  async updateStudySettings(
    accountId: string,
    input: UpdateStudySettingsInput,
    client?: DbClient,
  ): Promise<UserProfileRow | null> {
    const setClauses: string[] = [];
    const params: unknown[] = [accountId];

    if (input.dailyNewLimit !== undefined) {
      params.push(input.dailyNewLimit);
      setClauses.push(`daily_new_limit = $${params.length}`);
    }
    if (input.dailyReviewLimit !== undefined) {
      params.push(input.dailyReviewLimit);
      setClauses.push(`daily_review_limit = $${params.length}`);
    }
    if (input.fuzzyPinyinEnabled !== undefined) {
      params.push(input.fuzzyPinyinEnabled);
      setClauses.push(`fuzzy_pinyin_enabled = $${params.length}`);
    }

    if (setClauses.length === 0) {
      return this.findByAccountId(accountId, client);
    }

    setClauses.push('updated_at = NOW()');

    return this.queryOne<UserProfileRow>(
      `UPDATE vipaa.user_profiles
       SET ${setClauses.join(', ')}
       WHERE account_id = $1
       RETURNING *`,
      params,
      client,
    );
  }

  async updateAccountStatus(
    accountId: string,
    status: AccountStatus,
    client?: DbClient,
  ): Promise<UserProfileRow | null> {
    return this.queryOne<UserProfileRow>(
      `UPDATE vipaa.user_profiles
       SET account_status = $2,
           updated_at = NOW()
       WHERE account_id = $1
       RETURNING *`,
      [accountId, status],
      client,
    );
  }

  async listByAccountStatus(
    status: AccountStatus,
    limit = 100,
    client?: DbClient,
  ): Promise<UserProfileRow[]> {
    return this.queryRows<UserProfileRow>(
      `SELECT *
       FROM vipaa.user_profiles
       WHERE account_status = $1
       ORDER BY updated_at ASC, account_id ASC
       LIMIT $2`,
      [status, limit],
      client,
    );
  }
}
