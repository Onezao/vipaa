/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

export { BaseMapper, type DbClient } from './db/BaseMapper.js';
export { UserProfileMapper } from './db/UserProfileMapper.js';
export { ComplianceAuditLogMapper } from './db/ComplianceAuditLogMapper.js';
export { TaskGroupMapper } from './db/TaskGroupMapper.js';
export { TaskMapper } from './db/TaskMapper.js';
export { TaskStepMapper } from './db/TaskStepMapper.js';
export { SubscriptionCodeMapper } from './db/SubscriptionCodeMapper.js';
export { SubscriptionMapper } from './db/SubscriptionMapper.js';
export { TaskProgressMapper } from './db/TaskProgressMapper.js';
export { AttemptRecordMapper } from './db/AttemptRecordMapper.js';
export { AttemptMediaMapper } from './db/AttemptMediaMapper.js';
export { DailyAiQuotaMapper } from './db/DailyAiQuotaMapper.js';
export { DailyStudyStatMapper } from './db/DailyStudyStatMapper.js';
export { SystemConfigMapper } from './db/SystemConfigMapper.js';
export { DailyGlobalAiCostMapper } from './db/DailyGlobalAiCostMapper.js';
export { GradingIdempotencyRecordMapper } from './db/GradingIdempotencyRecordMapper.js';
export {
  BEIJING_TIMEZONE,
  addDaysToDateKey,
  getBeijingDate,
  getBeijingDateUtcRange,
  getBeijingHourKey,
} from './utils/dateUtils.js';
export type {
  AccountStatus,
  AttemptMediaRow,
  AttemptRecordRow,
  AttemptStatus,
  CapabilityKey,
  ComplianceAuditLogRow,
  DailyAiQuotaRow,
  DailyGlobalAiCostRow,
  DailyStudyStatRow,
  GradingIdempotencyRecordRow,
  GradingIdempotencyState,
  HeatmapLevel,
  LocaleCode,
  MediaBindingStatus,
  MediaType,
  PracticeMode,
  QuotaSource,
  StepRole,
  SubscriptionCodeRow,
  SubscriptionCodeStatus,
  SubscriptionCodeType,
  SubscriptionRow,
  SubscriptionStatus,
  SystemConfigRow,
  TakedownReason,
  TaskGroupCategory,
  TaskGroupRow,
  TaskGroupStatus,
  TaskGroupVisibility,
  TaskProgressRow,
  TaskProgressStatus,
  TaskRow,
  TaskStatus,
  TaskStepRow,
  TtsStatus,
  UserProfileRow,
} from './types/schema.js';

export const VIPAA_SCHEMA = 'vipaa';
export const DEFAULT_REVIEW_INTERVAL_DAYS = [1, 3, 10, 30, 60] as const;
export const DEFAULT_PASS_ACCURACY_THRESHOLD = 0.85;
