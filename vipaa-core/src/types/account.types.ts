/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

export type AccountStatus = 'ACTIVE' | 'BANNED' | 'DELETING' | 'DELETED';
export type LocaleCode = 'zh-CN' | 'en-US';

export interface UserProfileRow {
  account_id: string;
  account_status: AccountStatus;
  nickname: string | null;
  avatar_key: string | null;
  bio: string | null;
  gender: string | null;
  locale: LocaleCode;
  daily_new_limit: number;
  daily_review_limit: number;
  fuzzy_pinyin_enabled: boolean;
  is_creator_whitelisted: boolean;
  is_permanent_root_admin: boolean;
  created_at: Date;
  updated_at: Date;
}

export interface ComplianceAuditLogRow {
  id: string;
  account_id: string;
  actor_id: string | null;
  event_type: string;
  payload: Record<string, unknown>;
  created_at: Date;
}
