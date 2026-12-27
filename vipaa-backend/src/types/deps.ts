/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyReply, FastifyRequest } from 'fastify';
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

export interface BackendDeps {
  verifyAccessToken?: AccessTokenVerifier;
  quotaAndBreakerService?: Pick<
    QuotaAndBreakerService,
    'checkLearnerQuota' | 'isCircuitBreakerOpen' | 'getSystemConfig'
  >;
  mediaService?: Pick<MediaService, 'presignUpload' | 'presignReadUrl'>;
  gradingOrchestratorService?: Pick<
    GradingOrchestratorService,
    'applyManualOverride' | 'submitSelfCheck'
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
