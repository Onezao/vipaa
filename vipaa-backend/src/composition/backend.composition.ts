/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import {
  createVipaaRuntime,
  DashScopeAsrGateway,
  DashScopeUnderstandingGateway,
  DashScopeVisionGateway,
  VisionBlanksCapabilityHandler,
  VisionDictationCapabilityHandler,
  VoiceReciteCapabilityHandler,
  type AccountLifecycleService,
  type CapabilityHandler,
  type GradingOrchestratorService,
  type MediaService,
  type QuotaAndBreakerService,
  type StudyHeartbeatService,
  type StudyQueueService,
  type StudyRecordQueryService,
  type StudyStatsService,
  type StudyTaskDetail,
  type SubscriptionCodeService,
  type SubscriptionLibraryService,
  type TaskAudioService,
  type TaskGroupService,
  type TaskProgressService,
  type TtsJobEnqueuer,
  type UpdateUserProfileInput,
  type UserProfileRow,
  type VipaaRuntime,
  type VoiceTranscriptionGateway,
} from '@topeetop/vipaa-core';
import type { JwtTokenProvider } from '@topeetop/security-core';
import {
  createTtsTaskEnqueuer,
  type TtsTaskEnqueuer,
} from '../adapters/taskRelay.adapter.js';
import type { BackendEnvConfig } from '../config/env.config.js';
import { PlainAsrTranscriptionGateway } from '../modules/grading/plainAsrTranscription.gateway.js';
import { buildVoiceRecitePrompt } from '../modules/grading/voiceRecitePrompt.js';

export interface VerifiedTokenPayload {
  accountId: string;
}

export type AccessTokenVerifier = (token: string) => Promise<VerifiedTokenPayload>;

export type AuthPreHandler = (
  request: FastifyRequest,
  reply: FastifyReply,
) => Promise<void>;

export interface GradingStepContext {
  taskGroupId: string;
  taskId: string;
  stepId: string;
  stepPayload: Record<string, unknown>;
  taskContentSnapshot: Record<string, unknown>;
  fuzzyPinyinEnabled: boolean;
}

export interface BackendDeps {
  verifyAccessToken?: AccessTokenVerifier;
  /** Optional JwtTokenProvider decorated onto app.container for JwtAuthHook */
  jwtProvider?: JwtTokenProvider;
  /** Optional TaskRelay enqueuer for async TTS pre-generation jobs */
  ttsTaskEnqueuer?: TtsTaskEnqueuer;
  /** Optional @topeetop/auth-core Fastify plugin mounted at /api/auth/v1 per auth_integration_guide.md */
  authCorePlugin?: FastifyPluginAsync;
  /** Optional @topeetop/auth-core JWKS plugin mounted at /api/auth/.well-known */
  jwksPlugin?: FastifyPluginAsync;
  loadGradingStepContext?: (input: {
    accountId: string;
    taskId: string;
    stepId: string;
  }) => Promise<GradingStepContext>;
  loadStudyTaskDetail?: (input: {
    accountId: string;
    taskId: string;
  }) => Promise<StudyTaskDetail>;
  quotaAndBreakerService?: Pick<
    QuotaAndBreakerService,
    'checkLearnerQuota' | 'isCircuitBreakerOpen' | 'getSystemConfig'
  >;
  mediaService?: Pick<MediaService, 'presignUpload' | 'presignReadUrl'>;
  gradingOrchestratorService?: Pick<
    GradingOrchestratorService,
    'submitGrading' | 'applyManualOverride' | 'submitSelfCheck'
  >;
  accountLifecycleService?: Pick<
    AccountLifecycleService,
    'requestAccountDeletion' | 'getAccountStatus'
  >;
  getUserProfile?: (accountId: string) => Promise<UserProfileRow | null>;
  updateUserProfile?: (
    accountId: string,
    input: UpdateUserProfileInput,
  ) => Promise<UserProfileRow | null>;
  taskAudioService?: Pick<
    TaskAudioService,
    | 'listVoicesWithQuota'
    | 'listGroupTasksTtsStatus'
    | 'listCreatorGroupTasksWithAudio'
    | 'requestTaskStepAudio'
    | 'getTaskStepPlaybackUrl'
  >;
  taskGroupService?: Pick<
    TaskGroupService,
    | 'createTaskGroup'
    | 'publishTaskGroup'
    | 'takedownTaskGroup'
    | 'republishTaskGroup'
    | 'deleteTaskGroup'
    | 'batchAppendTasks'
    | 'hotUpdateTask'
    | 'removeTask'
    | 'reorderTasks'
    | 'listGroupTasks'
    | 'listManagedGroups'
    | 'updateTaskGroupMeta'
  >;
  subscriptionCodeService?: Pick<
    SubscriptionCodeService,
    'generateCode' | 'revokeCode' | 'listCodes' | 'redeemCode'
  >;
  subscriptionLibraryService?: Pick<
    SubscriptionLibraryService,
    | 'listOfficialStarterGroups'
    | 'joinStarterGroup'
    | 'selfSubscribe'
    | 'getLibraryShelf'
    | 'togglePin'
    | 'ackNewTasks'
    | 'unsubscribe'
    | 'restoreSubscription'
  >;
  taskProgressService?: Pick<
    TaskProgressService,
    'restartReview' | 'deferToTail'
  >;
  studyQueueService?: Pick<
    StudyQueueService,
    'buildTodayQueue' | 'requestExtraBatch' | 'updateStudySettings'
  >;
  studyHeartbeatService?: Pick<StudyHeartbeatService, 'recordHeartbeat'>;
  studyStatsService?: Pick<StudyStatsService, 'getOverview'>;
  studyRecordQueryService?: Pick<
    StudyRecordQueryService,
    'listRecords' | 'getRecordDetail'
  >;
}

export function createTtsTaskEnqueuerFromEnv(
  env: BackendEnvConfig,
): TtsTaskEnqueuer | undefined {
  const endpoint = env.TASK_RELAY_ENDPOINT?.trim();
  const psk = env.TASK_RELAY_PSK?.trim();
  const workerCallbackUrl = env.WORKER_TTS_CALLBACK_URL?.trim();

  if (!endpoint || !psk || !workerCallbackUrl) {
    return undefined;
  }

  return createTtsTaskEnqueuer({
    endpoint,
    psk,
    workerCallbackUrl,
    queueName: env.TASK_RELAY_QUEUE_NAME,
  });
}

function yuanToFenPerMillionTokens(yuanPerMillionTokens: number): number {
  return Math.round(yuanPerMillionTokens * 100);
}

function buildVoiceTranscriptionGateway(
  env: BackendEnvConfig,
  apiKey: string,
): VoiceTranscriptionGateway {
  if (env.VOICE_RECITE_TRANSCRIBE_MODE === 'PLAIN_ASR') {
    return new PlainAsrTranscriptionGateway(
      new DashScopeAsrGateway({
        apiKey,
        baseUrl: env.DASHSCOPE_BASE_URL,
        model: env.DASHSCOPE_PLAIN_ASR_MODEL,
      }),
    );
  }

  return new DashScopeUnderstandingGateway({
    apiKey,
    baseUrl: env.DASHSCOPE_BASE_URL,
    model: env.DASHSCOPE_ASR_MODEL,
  });
}

export function createCapabilityHandlersFromEnv(
  env: BackendEnvConfig,
): CapabilityHandler[] {
  const apiKey = env.DASHSCOPE_API_KEY?.trim();
  if (!apiKey) {
    return [];
  }

  const transcriptionGateway = buildVoiceTranscriptionGateway(env, apiKey);
  const visionGateway = new DashScopeVisionGateway({
    apiKey,
    baseUrl: env.DASHSCOPE_BASE_URL,
    model: env.DASHSCOPE_VLM_MODEL,
  });

  return [
    new VoiceReciteCapabilityHandler({
      transcriptionGateway,
      promptBuilder: buildVoiceRecitePrompt,
      inputPricePerMillionTokensFen: yuanToFenPerMillionTokens(
        env.DASHSCOPE_UNDERSTANDING_INPUT_PRICE_PER_M_TOKENS,
      ),
      outputPricePerMillionTokensFen: yuanToFenPerMillionTokens(
        env.DASHSCOPE_UNDERSTANDING_OUTPUT_PRICE_PER_M_TOKENS,
      ),
    }),
    new VisionDictationCapabilityHandler({ gateway: visionGateway }),
    new VisionBlanksCapabilityHandler({ gateway: visionGateway }),
  ];
}

export interface CreateBackendRuntimeOptions {
  ttsJobEnqueuer?: TtsJobEnqueuer;
}

export function createBackendRuntimeFromEnv(
  env: BackendEnvConfig,
  options: CreateBackendRuntimeOptions = {},
): VipaaRuntime | undefined {
  if (!env.DB_URL) {
    return undefined;
  }

  return createVipaaRuntime({
    dbUrl: env.DB_URL,
    s3Bucket: env.S3_BUCKET,
    s3Region: env.S3_REGION,
    s3Endpoint: env.S3_ENDPOINT,
    s3AccessKeyId: env.S3_ACCESS_KEY_ID,
    s3SecretAccessKey: env.S3_SECRET_ACCESS_KEY,
    capabilityHandlers: createCapabilityHandlersFromEnv(env),
    ...(options.ttsJobEnqueuer ? { ttsJobEnqueuer: options.ttsJobEnqueuer } : {}),
  });
}

export function buildBackendDepsFromRuntime(
  runtime: VipaaRuntime,
  overrides: Partial<BackendDeps> = {},
): BackendDeps {
  return {
    quotaAndBreakerService: runtime.quotaAndBreakerService,
    mediaService: runtime.mediaService,
    gradingOrchestratorService: runtime.gradingOrchestratorService,
    accountLifecycleService: runtime.accountLifecycleService,
    getUserProfile: (accountId) => runtime.getUserProfile(accountId),
    updateUserProfile: (accountId, input) =>
      runtime.updateUserProfile(accountId, input),
    taskAudioService: runtime.taskAudioService,
    taskGroupService: runtime.taskGroupService,
    subscriptionCodeService: runtime.subscriptionCodeService,
    subscriptionLibraryService: runtime.subscriptionLibraryService,
    taskProgressService: runtime.taskProgressService,
    studyQueueService: runtime.studyQueueService,
    studyHeartbeatService: runtime.studyHeartbeatService,
    studyStatsService: runtime.studyStatsService,
    studyRecordQueryService: runtime.studyRecordQueryService,
    loadGradingStepContext: (input) => runtime.loadGradingStepContext(input),
    loadStudyTaskDetail: (input) => runtime.loadStudyTaskDetail(input),
    ...overrides,
  };
}
