/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { DeleteObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { ApiError, DatabaseService, generateShortUuid } from '@topeetop/shared-core';
import { AttemptMediaMapper } from '../../db/AttemptMediaMapper.js';
import { AttemptRecordMapper } from '../../db/AttemptRecordMapper.js';
import { ComplianceAuditLogMapper } from '../../db/ComplianceAuditLogMapper.js';
import { DailyAiQuotaMapper } from '../../db/DailyAiQuotaMapper.js';
import { DailyGlobalAiCostMapper } from '../../db/DailyGlobalAiCostMapper.js';
import { DailyStudyStatMapper } from '../../db/DailyStudyStatMapper.js';
import { GradingIdempotencyRecordMapper } from '../../db/GradingIdempotencyRecordMapper.js';
import { SubscriptionCodeMapper } from '../../db/SubscriptionCodeMapper.js';
import { SubscriptionMapper } from '../../db/SubscriptionMapper.js';
import { SystemConfigMapper } from '../../db/SystemConfigMapper.js';
import { TaskGroupMapper } from '../../db/TaskGroupMapper.js';
import { TaskMapper } from '../../db/TaskMapper.js';
import { TaskProgressMapper } from '../../db/TaskProgressMapper.js';
import { TaskStepMapper } from '../../db/TaskStepMapper.js';
import { TtsAudioAssetMapper } from '../../db/TtsAudioAssetMapper.js';
import { TtsGenerationJobMapper } from '../../db/TtsGenerationJobMapper.js';
import {
  UserProfileMapper,
  type UpdateUserProfileInput,
} from '../../db/UserProfileMapper.js';
import {
  AccountLifecycleService,
  type AuthAccountDeactivator,
} from '../account/AccountLifecycleService.js';
import {
  CapabilityRegistry,
  type CapabilityHandler,
} from '../grading/CapabilityRegistry.js';
import type {
  CapabilityKey,
  TaskGroupCategory,
  TaskStepRow,
  UserProfileRow,
} from '../../types/index.js';
import {
  GradingOrchestratorService,
  type AttemptCompletedHook,
} from '../grading/GradingOrchestratorService.js';
import { getBeijingDate } from '../shared/date.utils.js';
import { MediaService } from '../shared/MediaService.js';
import { QuotaAndBreakerService } from '../shared/QuotaAndBreakerService.js';
import { StudyHeartbeatService } from '../study/StudyHeartbeatService.js';
import { StudyQueueService } from '../study/StudyQueueService.js';
import { StudyRecordQueryService } from '../stats/StudyRecordQueryService.js';
import { StudyStatsService } from '../stats/StudyStatsService.js';
import { SubscriptionCodeService } from '../content/SubscriptionCodeService.js';
import { SubscriptionLibraryService } from '../content/SubscriptionLibraryService.js';
import { TTS_SOURCE_MODULE_M1, TaskAudioService } from '../content/TaskAudioService.js';
import { TaskGroupService } from '../content/TaskGroupService.js';
import {
  SharedTtsService,
  type CompleteSynthesisJobInput,
  type FailSynthesisJobInput,
  type TtsJobEnqueuer,
} from '../tts/SharedTtsService.js';
import {
  TaskProgressService,
  computeHeatmapLevel,
} from '../study/TaskProgressService.js';

export interface VipaaRuntimeConfig {
  dbUrl: string;
  s3Bucket?: string;
  s3Region?: string;
  s3Endpoint?: string;
  s3AccessKeyId?: string;
  s3SecretAccessKey?: string;
  authDeactivator?: AuthAccountDeactivator;
  capabilityHandlers?: CapabilityHandler[];
  ttsJobEnqueuer?: TtsJobEnqueuer;
}

export interface GradingStepContextInput {
  accountId: string;
  taskId: string;
  stepId: string;
}

export interface GradingStepContext {
  taskGroupId: string;
  taskId: string;
  stepId: string;
  stepPayload: Record<string, unknown>;
  taskContentSnapshot: Record<string, unknown>;
  fuzzyPinyinEnabled: boolean;
}

export interface StudyTaskDetail {
  taskId: string;
  taskGroupId: string;
  taskGroupTitle: string;
  taskTitle: string;
  category: TaskGroupCategory;
  capabilityKey: CapabilityKey;
  stepId: string;
  stepOrder: number;
  promptText: string;
}

export interface VipaaRuntime {
  db: DatabaseService;
  capabilityRegistry: CapabilityRegistry;
  quotaAndBreakerService: QuotaAndBreakerService;
  mediaService: MediaService;
  gradingOrchestratorService: GradingOrchestratorService;
  accountLifecycleService: AccountLifecycleService;
  sharedTtsService: SharedTtsService;
  taskAudioService: TaskAudioService;
  taskGroupService: TaskGroupService;
  subscriptionCodeService: SubscriptionCodeService;
  subscriptionLibraryService: SubscriptionLibraryService;
  taskProgressService: TaskProgressService;
  studyQueueService: StudyQueueService;
  studyHeartbeatService: StudyHeartbeatService;
  studyStatsService: StudyStatsService;
  studyRecordQueryService: StudyRecordQueryService;
  cleanupExpiredIdempotency(limit?: number): Promise<number>;
  claimDeferredTtsSteps(limit?: number): Promise<TaskStepRow[]>;
  uploadObject(objectKey: string, body: Buffer, contentType?: string): Promise<void>;
  deleteObject(objectKey: string): Promise<void>;
  completeSharedTtsJob(
    input: CompleteSynthesisJobInput,
  ): ReturnType<SharedTtsService['completeSynthesisJob']>;
  failSharedTtsJob(
    input: FailSynthesisJobInput,
  ): ReturnType<SharedTtsService['failSynthesisJob']>;
  completeTtsIfHashMatches(input: {
    stepId: string;
    ttsTextHash: string;
    audioKey: string;
  }): Promise<boolean>;
  markTtsFailed(input: { stepId: string; ttsTextHash: string }): Promise<void>;
  recordGlobalTtsCost(input: {
    costDate?: string;
    ttsUsedCharsDelta: number;
    estimatedCostFenDelta: number;
  }): Promise<void>;
  loadGradingStepContext(input: GradingStepContextInput): Promise<GradingStepContext>;
  loadStudyTaskDetail(input: {
    accountId: string;
    taskId: string;
  }): Promise<StudyTaskDetail>;
  getUserProfile(accountId: string): Promise<UserProfileRow | null>;
  updateUserProfile(
    accountId: string,
    input: UpdateUserProfileInput,
  ): Promise<UserProfileRow | null>;
  close(): Promise<void>;
}

function derivePromptText(
  payload: Record<string, unknown> | null | undefined,
  fallbackTitle: string,
): string {
  const source = payload ?? {};
  const prompt = source.prompt;
  if (typeof prompt === 'string' && prompt.trim().length > 0) {
    return prompt;
  }
  const referenceText = source.reference_text;
  if (typeof referenceText === 'string' && referenceText.trim().length > 0) {
    return referenceText;
  }
  return fallbackTitle;
}

const unconfiguredAuthDeactivator: AuthAccountDeactivator = {
  async verifyPassword(): Promise<boolean> {
    throw new Error('AUTH_DEACTIVATOR_NOT_CONFIGURED');
  },
  async deactivateAndReleasePhone(): Promise<void> {
    throw new Error('AUTH_DEACTIVATOR_NOT_CONFIGURED');
  },
};

const unconfiguredTtsJobEnqueuer: TtsJobEnqueuer = async () => {
  throw new ApiError(
    'TTS job enqueuer is not configured',
    503,
    'TTS_ENQUEUER_NOT_CONFIGURED',
  );
};

export interface AttemptCompletedHookDeps {
  taskGroupMapper: Pick<TaskGroupMapper, 'findById'>;
  taskProgressService: Pick<TaskProgressService, 'advance'>;
  dailyStudyStatMapper: Pick<DailyStudyStatMapper, 'recordAttemptCompletion'>;
  studyQueueService: Pick<StudyQueueService, 'buildTodayQueue'>;
}

export function createAttemptCompletedHook(
  deps: AttemptCompletedHookDeps,
): AttemptCompletedHook {
  return async (params, client) => {
    if (params.status !== 'FAILED' && !params.passed) {
      return undefined;
    }
    const group = await deps.taskGroupMapper.findById(
      params.taskGroupId,
      client,
    );
    if (!group) {
      return undefined;
    }
    const isManualOverride = params.status === 'MANUAL_PASSED';
    const outcome = await deps.taskProgressService.advance(
      {
        accountId: params.accountId,
        taskGroupId: params.taskGroupId,
        taskId: params.taskId,
        category: group.category,
        minReviewRounds: group.min_review_rounds,
        passed: params.passed,
        isManualOverride,
        isFreePractice: params.practiceMode === 'FREE',
        today: params.attemptDate,
      },
      client,
    );

    const attemptDelta = isManualOverride ? 0 : 1;
    const plannedCompletedDelta = outcome.countsTowardPlan ? 1 : 0;
    const plannedReviewCompletedDelta =
      outcome.countsTowardPlan && outcome.planBucket === 'REVIEW' ? 1 : 0;
    const plannedNewCompletedDelta =
      outcome.countsTowardPlan && outcome.planBucket === 'NEW' ? 1 : 0;

    const statAfterIncrement =
      await deps.dailyStudyStatMapper.recordAttemptCompletion(
        {
          id: generateShortUuid(),
          accountId: params.accountId,
          studyDate: params.attemptDate,
          attemptDelta,
          plannedCompletedDelta,
          plannedReviewCompletedDelta,
          plannedNewCompletedDelta,
          allPlannedCleared: false,
          heatmapLevel: 0,
        },
        client,
      );

    if (outcome.countsTowardPlan && !statAfterIncrement.all_planned_cleared) {
      const queue = await deps.studyQueueService.buildTodayQueue(
        {
          accountId: params.accountId,
          now: new Date(`${params.attemptDate}T04:00:00.000Z`),
        },
        client,
      );
      if (queue.reviewItems.length === 0 && queue.newItems.length === 0) {
        const heatmapLevel = computeHeatmapLevel(
          statAfterIncrement.effective_study_sec,
          true,
        );
        await deps.dailyStudyStatMapper.recordAttemptCompletion(
          {
            id: generateShortUuid(),
            accountId: params.accountId,
            studyDate: params.attemptDate,
            attemptDelta: 0,
            plannedCompletedDelta: 0,
            plannedReviewCompletedDelta: 0,
            plannedNewCompletedDelta: 0,
            allPlannedCleared: true,
            heatmapLevel,
          },
          client,
        );
      }
    }

    return { progressOutcome: outcome };
  };
}

export function createVipaaRuntime(config: VipaaRuntimeConfig): VipaaRuntime {
  const db = new DatabaseService({ connectionString: config.dbUrl });

  const userProfileMapper = new UserProfileMapper(db);
  const complianceAuditLogMapper = new ComplianceAuditLogMapper(db);
  const taskGroupMapper = new TaskGroupMapper(db);
  const taskMapper = new TaskMapper(db);
  const taskStepMapper = new TaskStepMapper(db);
  const subscriptionCodeMapper = new SubscriptionCodeMapper(db);
  const subscriptionMapper = new SubscriptionMapper(db);
  const taskProgressMapper = new TaskProgressMapper(db);
  const attemptRecordMapper = new AttemptRecordMapper(db);
  const attemptMediaMapper = new AttemptMediaMapper(db);
  const dailyAiQuotaMapper = new DailyAiQuotaMapper(db);
  const dailyStudyStatMapper = new DailyStudyStatMapper(db);
  const systemConfigMapper = new SystemConfigMapper(db);
  const dailyGlobalAiCostMapper = new DailyGlobalAiCostMapper(db);
  const gradingIdempotencyMapper = new GradingIdempotencyRecordMapper(db);
  const ttsAudioAssetMapper = new TtsAudioAssetMapper(db);
  const ttsGenerationJobMapper = new TtsGenerationJobMapper(db);

  const s3Client = new S3Client({
    region: config.s3Region ?? 'cn-shanghai',
    ...(config.s3Endpoint ? { endpoint: config.s3Endpoint } : {}),
    ...(config.s3AccessKeyId && config.s3SecretAccessKey
      ? {
          credentials: {
            accessKeyId: config.s3AccessKeyId,
            secretAccessKey: config.s3SecretAccessKey,
          },
        }
      : {}),
  });

  const capabilityRegistry = new CapabilityRegistry();
  if (config.capabilityHandlers) {
    for (const handler of config.capabilityHandlers) {
      capabilityRegistry.register(handler);
    }
  }
  const quotaAndBreakerService = new QuotaAndBreakerService({
    systemConfigMapper,
    dailyAiQuotaMapper,
    dailyGlobalAiCostMapper,
  });
  const s3Bucket = config.s3Bucket ?? 'vipaa-private-unconfigured';
  const mediaService = new MediaService({
    attemptMediaMapper,
    s3Client,
    bucket: s3Bucket,
  });
  const taskProgressService = new TaskProgressService({
    db,
    taskProgressMapper,
    attemptRecordMapper,
    taskMapper,
    taskGroupMapper,
    subscriptionMapper,
    complianceAuditLogMapper,
  });
  const studyQueueService = new StudyQueueService({
    db,
    userProfileMapper,
    subscriptionMapper,
    taskGroupMapper,
    taskMapper,
    taskProgressMapper,
    dailyStudyStatMapper,
    complianceAuditLogMapper,
  });
  const gradingOrchestratorService = new GradingOrchestratorService({
    db,
    registry: capabilityRegistry,
    gradingIdempotencyMapper,
    attemptRecordMapper,
    attemptMediaMapper,
    dailyAiQuotaMapper,
    quotaAndBreakerService,
    mediaService,
    onAttemptCompleted: createAttemptCompletedHook({
      taskGroupMapper,
      taskProgressService,
      dailyStudyStatMapper,
      studyQueueService,
    }),
  });
  const accountLifecycleService = new AccountLifecycleService({
    db,
    userProfileMapper,
    taskGroupMapper,
    complianceAuditLogMapper,
    subscriptionCodeMapper,
    authDeactivator: config.authDeactivator ?? unconfiguredAuthDeactivator,
  });
  const sharedTtsService = new SharedTtsService({
    db,
    ttsAudioAssetMapper,
    ttsGenerationJobMapper,
    dailyAiQuotaMapper,
    quotaAndBreakerService,
    mediaService,
    enqueuer: config.ttsJobEnqueuer ?? unconfiguredTtsJobEnqueuer,
  });
  const taskAudioService = new TaskAudioService({
    taskGroupMapper,
    taskMapper,
    taskStepMapper,
    subscriptionMapper,
    ttsAudioAssetMapper,
    dailyAiQuotaMapper,
    quotaAndBreakerService,
    sharedTtsService,
    userProfileMapper,
  });
  sharedTtsService.registerCompletionHook(
    TTS_SOURCE_MODULE_M1,
    taskAudioService.createCompletionHook(),
  );
  const taskGroupService = new TaskGroupService({
    db,
    taskGroupMapper,
    taskMapper,
    taskProgressMapper,
    taskStepMapper,
    subscriptionMapper,
    subscriptionCodeMapper,
    userProfileMapper,
    complianceAuditLogMapper,
    sharedTtsService,
  });
  const subscriptionCodeService = new SubscriptionCodeService({
    db,
    taskGroupMapper,
    subscriptionCodeMapper,
    subscriptionMapper,
    complianceAuditLogMapper,
    userProfileMapper,
  });
  const subscriptionLibraryService = new SubscriptionLibraryService({
    db,
    taskGroupMapper,
    taskMapper,
    subscriptionMapper,
    taskProgressMapper,
  });
  const studyHeartbeatService = new StudyHeartbeatService({
    dailyStudyStatMapper,
  });
  const studyStatsService = new StudyStatsService({
    dailyStudyStatMapper,
    attemptRecordMapper,
  });
  const studyRecordQueryService = new StudyRecordQueryService({
    attemptRecordMapper,
    attemptMediaMapper,
    taskMapper,
    taskGroupMapper,
    subscriptionMapper,
    mediaService,
  });

  async function assertGroupAccess(
    accountId: string,
    group: { id: string; creator_account_id: string },
  ): Promise<void> {
    if (group.creator_account_id === accountId) {
      return;
    }
    const subscription = await subscriptionMapper.findByAccountAndGroup(
      accountId,
      group.id,
    );
    if (!subscription || subscription.status !== 'SUBSCRIBED') {
      throw new ApiError(
        'Account does not have access to this task',
        403,
        'FORBIDDEN',
      );
    }
  }

  return {
    db,
    capabilityRegistry,
    quotaAndBreakerService,
    mediaService,
    gradingOrchestratorService,
    accountLifecycleService,
    sharedTtsService,
    taskAudioService,
    taskGroupService,
    subscriptionCodeService,
    subscriptionLibraryService,
    taskProgressService,
    studyQueueService,
    studyHeartbeatService,
    studyStatsService,
    studyRecordQueryService,
    async cleanupExpiredIdempotency(limit?: number): Promise<number> {
      return gradingIdempotencyMapper.deleteExpired(limit ?? 500);
    },
    async claimDeferredTtsSteps(limit?: number): Promise<TaskStepRow[]> {
      return taskStepMapper.claimDeferredTtsSteps(limit ?? 50);
    },
    async uploadObject(objectKey: string, body: Buffer, contentType?: string): Promise<void> {
      await s3Client.send(
        new PutObjectCommand({
          Bucket: s3Bucket,
          Key: objectKey,
          Body: body,
          ...(contentType ? { ContentType: contentType } : {}),
        }),
      );
    },
    async deleteObject(objectKey: string): Promise<void> {
      await s3Client.send(
        new DeleteObjectCommand({
          Bucket: s3Bucket,
          Key: objectKey,
        }),
      );
    },
    async completeSharedTtsJob(
      input: CompleteSynthesisJobInput,
    ): ReturnType<SharedTtsService['completeSynthesisJob']> {
      return sharedTtsService.completeSynthesisJob(input);
    },
    async failSharedTtsJob(
      input: FailSynthesisJobInput,
    ): ReturnType<SharedTtsService['failSynthesisJob']> {
      return sharedTtsService.failSynthesisJob(input);
    },
    async completeTtsIfHashMatches(input: {
      stepId: string;
      ttsTextHash: string;
      audioKey: string;
    }): Promise<boolean> {
      const updated = await taskStepMapper.completeTtsIfHashMatches(
        input.stepId,
        input.ttsTextHash,
        input.audioKey,
      );
      return updated !== null;
    },
    async markTtsFailed(input: { stepId: string; ttsTextHash: string }): Promise<void> {
      const step = await taskStepMapper.findById(input.stepId);
      if (!step || step.tts_text_hash !== input.ttsTextHash) {
        return;
      }
      await taskStepMapper.updateTtsStatus(input.stepId, {
        ttsStatus: 'FAILED',
      });
    },
    async recordGlobalTtsCost(input: {
      costDate?: string;
      ttsUsedCharsDelta: number;
      estimatedCostFenDelta: number;
    }): Promise<void> {
      await dailyGlobalAiCostMapper.incrementCost({
        costDate: input.costDate ?? getBeijingDate(),
        ttsUsedCharsDelta: input.ttsUsedCharsDelta,
        estimatedCostFenDelta: input.estimatedCostFenDelta,
      });
    },
    async loadGradingStepContext(
      input: GradingStepContextInput,
    ): Promise<GradingStepContext> {
      const task = await taskMapper.findById(input.taskId);
      if (!task) {
        throw new ApiError('Task not found', 404, 'TASK_NOT_FOUND');
      }

      const group = await taskGroupMapper.findById(task.task_group_id);
      if (!group) {
        throw new ApiError('Task group not found', 404, 'TASK_GROUP_NOT_FOUND');
      }

      await assertGroupAccess(input.accountId, group);

      const step = await taskStepMapper.findById(input.stepId);
      if (!step || step.task_id !== task.id) {
        throw new ApiError('Task step not found', 404, 'TASK_STEP_NOT_FOUND');
      }

      const profile = await userProfileMapper.ensureExists(input.accountId);

      return {
        taskGroupId: group.id,
        taskId: task.id,
        stepId: step.id,
        stepPayload: step.payload,
        taskContentSnapshot: {
          title: task.title,
          ...((step.payload ?? {}) as Record<string, unknown>),
        },
        fuzzyPinyinEnabled: profile.fuzzy_pinyin_enabled === true,
      };
    },
    async loadStudyTaskDetail(input: {
      accountId: string;
      taskId: string;
    }): Promise<StudyTaskDetail> {
      const task = await taskMapper.findById(input.taskId);
      if (!task || task.status !== 'ACTIVE') {
        throw new ApiError('Task not found', 404, 'TASK_NOT_FOUND');
      }

      const group = await taskGroupMapper.findById(task.task_group_id);
      if (!group) {
        throw new ApiError('Task group not found', 404, 'TASK_GROUP_NOT_FOUND');
      }

      await assertGroupAccess(input.accountId, group);

      const steps = await taskStepMapper.listByTaskIds([task.id]);
      const step = steps[0];
      if (!step) {
        throw new ApiError('Task step not found', 404, 'TASK_STEP_NOT_FOUND');
      }

      return {
        taskId: task.id,
        taskGroupId: group.id,
        taskGroupTitle: group.title,
        taskTitle: task.title,
        category: group.category,
        capabilityKey: step.capability_key,
        stepId: step.id,
        stepOrder: step.step_order,
        promptText: derivePromptText(step.payload, task.title),
      };
    },
    async getUserProfile(accountId: string): Promise<UserProfileRow | null> {
      return userProfileMapper.ensureExists(accountId);
    },
    async updateUserProfile(
      accountId: string,
      input: UpdateUserProfileInput,
    ): Promise<UserProfileRow | null> {
      await userProfileMapper.ensureExists(accountId);
      return userProfileMapper.updateProfile(accountId, input);
    },
    async close(): Promise<void> {
      await db.close();
    },
  };
}
