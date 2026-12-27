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
export {
  maskPhoneNumber,
  redactSignedUrl,
  sanitizeForLog,
} from './utils/masking.js';
export {
  MAX_TASK_GROUP_PAYLOAD_BYTES,
  parseTaskGroupPayload,
  type ParsedTaskGroupPayload,
  type ParsedTaskItem,
  type TaskGroupValidationIssue,
} from './utils/taskGroupParser.js';
export {
  DEFAULT_RUNTIME_SYSTEM_CONFIG,
  QuotaAndBreakerService,
  type QuotaResolution,
  type QuotaResource,
  type RuntimeSystemConfig,
} from './services/QuotaAndBreakerService.js';
export {
  MediaService,
  type MediaUploadPurpose,
  type PresignFn,
} from './services/MediaService.js';
export {
  CapabilityRegistry,
  type CapabilityEvaluationContext,
  type CapabilityEvaluationMediaItem,
  type CapabilityHandler,
  type StandardGradedResult,
  type StandardGradingResult,
  type UnreadableBlurryResult,
} from './services/CapabilityRegistry.js';
export { GradingOrchestratorService } from './services/GradingOrchestratorService.js';
export {
  AccountLifecycleService,
  type AuthAccountDeactivator,
} from './services/AccountLifecycleService.js';
export {
  SubscriptionCodeService,
  SUBSCRIPTION_CODE_ALPHABET,
  normalizeSubscriptionCode,
} from './services/SubscriptionCodeService.js';
export { SubscriptionLibraryService } from './services/SubscriptionLibraryService.js';
export {
  TaskGroupService,
  computeContentDedupeHash,
  computeEditDistanceRatio,
  computeTtsTextHash,
} from './services/TaskGroupService.js';
export {
  REVIEW_INTERVAL_DAYS,
  TaskProgressService,
  computeHeatmapLevel,
} from './services/TaskProgressService.js';
export {
  StudyQueueService,
  computeExtraBatchSlots,
  selectAndOrderNewTasks,
  sortAndTruncateDueReviews,
} from './services/StudyQueueService.js';
export { StudyHeartbeatService } from './services/StudyHeartbeatService.js';
export { StudyStatsService } from './services/StudyStatsService.js';
export {
  StudyRecordQueryService,
  decodeRecordCursor,
  encodeRecordCursor,
  type RecordFilter,
} from './services/StudyRecordQueryService.js';
export {
  alignTokens,
  computeReciteScore,
  evaluateRecitation,
  normalizeReciteText,
  tokenizeReciteText,
  type DiffOp,
  type DiffOpType,
  type EvaluateRecitationResult,
} from './services/capabilities/reciteDiffEngine.js';
export {
  VoiceReciteCapabilityHandler,
  type AsrGateway,
  type AsrTranscriptionRequest,
  type AsrTranscriptionResponse,
  type VoiceReciteCapabilityHandlerOptions,
} from './services/capabilities/VoiceReciteCapabilityHandler.js';
export {
  ANTI_PROMPT_INJECTION_SYSTEM_PROMPT,
  VisionBlanksCapabilityHandler,
  VisionDictationCapabilityHandler,
  recomputeVisionScore,
  type VisionCapabilityHandlerOptions,
  type VisionHandwritingAssessment,
  type VisionHandwritingGrade,
  type VisionMode,
  type VisionModelGateway,
  type VisionModelItem,
  type VisionModelRequest,
  type VisionModelResponse,
  type VisionScoreSummary,
} from './services/capabilities/VisionGradingCapabilityHandler.js';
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

export {
  createVipaaRuntime,
  type VipaaRuntime,
  type VipaaRuntimeConfig,
} from './runtime.js';

export const VIPAA_SCHEMA = 'vipaa';
export const DEFAULT_REVIEW_INTERVAL_DAYS = [1, 3, 10, 30, 60] as const;
export const DEFAULT_PASS_ACCURACY_THRESHOLD = 0.85;
