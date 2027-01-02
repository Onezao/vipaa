/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

export {
  MAX_TASK_GROUP_PAYLOAD_BYTES,
  parseTaskGroupPayload,
  type ParsedTaskGroupPayload,
  type ParsedTaskItem,
  type TaskGroupValidationIssue,
} from './taskGroupParser.utils.js';
export {
  SUBJECT_CODES,
  DEFAULT_SUBJECT_CODE,
  isValidSubjectCode,
  normalizeSubjectCode,
  type SubjectCode,
} from './subjectCatalog.utils.js';
export {
  TaskGroupService,
  assertValidSubjectCode,
  computeContentDedupeHash,
  computeEditDistanceRatio,
  computeTtsTextHash,
  type ListGroupTasksResult,
  type TaskWithSteps,
  type UpdateTaskGroupMetaInput,
} from './TaskGroupService.js';
export {
  SubscriptionCodeService,
  SUBSCRIPTION_CODE_ALPHABET,
  normalizeSubscriptionCode,
} from './SubscriptionCodeService.js';
export { SubscriptionLibraryService } from './SubscriptionLibraryService.js';
export {
  TaskAudioService,
  TTS_SOURCE_MODULE_M1,
  assertTtsLocaleBySubCategory,
  extractTtsReferenceText,
  resolveTtsLocaleBySubCategory,
  type CreatorTaskWithAudio,
  type ListCreatorGroupTasksWithAudioResult,
  type ListVoicesWithQuotaResult,
  type RequestTaskStepAudioInput,
  type RequestTaskStepAudioResult,
  type TaskAudioServiceDeps,
  type TaskStepPlaybackUrlResult,
  type TaskStepTtsStatusItem,
  type TaskStepWithAudioMeta,
  type TtsQuotaSummary,
} from './TaskAudioService.js';
