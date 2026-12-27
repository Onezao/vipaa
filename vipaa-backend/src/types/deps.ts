/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import type {
  AccountLifecycleService,
  GradingOrchestratorService,
  MediaService,
  QuotaAndBreakerService,
  StudyHeartbeatService,
  StudyQueueService,
  StudyRecordQueryService,
  StudyStatsService,
  SubscriptionCodeService,
  SubscriptionLibraryService,
  TaskGroupService,
  TaskProgressService,
} from '@topeetop/vipaa-core';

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
}

export interface BackendDeps {
  verifyAccessToken?: AccessTokenVerifier;
  /** Optional @topeetop/auth-core Fastify plugin mounted at /api/auth/v1 per auth_integration_guide.md */
  authCorePlugin?: FastifyPluginAsync;
  /** Optional @topeetop/auth-core JWKS plugin mounted at /api/auth/.well-known */
  jwksPlugin?: FastifyPluginAsync;
  loadGradingStepContext?: (input: {
    accountId: string;
    taskId: string;
    stepId: string;
  }) => Promise<GradingStepContext>;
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

declare module 'fastify' {
  interface FastifyRequest {
    authAccountId?: string;
  }
}
