/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import {
  ApiError,
  generateShortUuid,
  type DatabaseService,
} from '@topeetop/shared-core';
import type { AttemptMediaMapper } from '../../db/AttemptMediaMapper.js';
import type { AttemptRecordMapper } from '../../db/AttemptRecordMapper.js';
import type { DbClient } from '../../db/BaseMapper.js';
import type { DailyAiQuotaMapper } from '../../db/DailyAiQuotaMapper.js';
import type { GradingIdempotencyRecordMapper } from '../../db/GradingIdempotencyRecordMapper.js';
import type {
  AttemptMediaRow,
  AttemptStatus,
  CapabilityKey,
  LocaleCode,
  PracticeMode,
} from '../../types/index.js';
import { getBeijingDate } from '../shared/date.utils.js';
import type {
  CapabilityEvaluationContext,
  CapabilityRegistry,
} from './CapabilityRegistry.js';
import type { MediaService } from '../shared/MediaService.js';
import type { QuotaAndBreakerService } from '../shared/QuotaAndBreakerService.js';

export interface AttemptCompletedHookParams {
  accountId: string;
  taskGroupId: string;
  taskId: string;
  stepId: string;
  practiceMode: PracticeMode;
  status: AttemptStatus;
  passed: boolean;
  hasMistakes: boolean;
  attemptDate: string;
  attemptId: string;
}

export type AttemptCompletedHook = (
  params: AttemptCompletedHookParams,
  client: DbClient,
) => Promise<Record<string, unknown> | void>;

export interface GradingOrchestratorServiceDeps {
  db: Pick<DatabaseService, 'executeTx'>;
  registry: CapabilityRegistry;
  gradingIdempotencyMapper: GradingIdempotencyRecordMapper;
  attemptRecordMapper: AttemptRecordMapper;
  attemptMediaMapper: AttemptMediaMapper;
  dailyAiQuotaMapper: DailyAiQuotaMapper;
  quotaAndBreakerService: QuotaAndBreakerService;
  mediaService: Pick<MediaService, 'presignReadUrl' | 'getObjectBytes'>;
  onAttemptCompleted?: AttemptCompletedHook;
  clock?: () => Date;
}

export interface SubmitGradingInput {
  accountId: string;
  taskGroupId: string;
  taskId: string;
  stepId: string;
  capabilityKey: CapabilityKey;
  practiceMode: PracticeMode;
  locale: LocaleCode;
  idempotencyKey: string;
  stepPayload: Record<string, unknown>;
  taskContentSnapshot: Record<string, unknown>;
  mediaKeys: string[];
  fuzzyPinyinEnabled?: boolean;
}

export interface SubmitGradingResult {
  httpStatus: 200 | 422;
  replayed: boolean;
  body: Record<string, unknown>;
}

export interface ApplyManualOverrideInput {
  accountId: string;
  attemptId: string;
  reason: string;
}

export interface ApplyManualOverrideResult {
  attemptId: string;
  status: 'MANUAL_PASSED';
  manualOverride: true;
}

export interface SubmitSelfCheckInput {
  accountId: string;
  taskGroupId: string;
  taskId: string;
  stepId: string;
  capabilityKey: CapabilityKey;
  practiceMode: PracticeMode;
  idempotencyKey: string;
  taskContentSnapshot: Record<string, unknown>;
}

export interface SubmitSelfCheckResult {
  attemptId: string;
  replayed: boolean;
  status: 'SELF_CHECKED';
}

type ShortTxOneOutcome =
  | { kind: 'REPLAY'; result: SubmitGradingResult }
  | { kind: 'PROCEED'; pendingMedia: AttemptMediaRow[] };

const IN_FLIGHT_LOCK_TTL_MS = 50 * 1000;
const IDEMPOTENCY_RECORD_TTL_MS = 24 * 60 * 60 * 1000;
const READ_URL_EXPIRES_IN_SEC = 180;
const DAY_MS = 24 * 60 * 60 * 1000;
const CLEAN_PASS_RETENTION_MS = 90 * DAY_MS;
const MISTAKE_OR_FAIL_RETENTION_MS = 180 * DAY_MS;
const MANUAL_OVERRIDE_MIN_SCORE = 20;
const MANUAL_OVERRIDE_MAX_SCORE_EXCLUSIVE = 85;

export class GradingOrchestratorService {
  private readonly db: Pick<DatabaseService, 'executeTx'>;
  private readonly registry: CapabilityRegistry;
  private readonly gradingIdempotencyMapper: GradingIdempotencyRecordMapper;
  private readonly attemptRecordMapper: AttemptRecordMapper;
  private readonly attemptMediaMapper: AttemptMediaMapper;
  private readonly dailyAiQuotaMapper: DailyAiQuotaMapper;
  private readonly quotaAndBreakerService: QuotaAndBreakerService;
  private readonly mediaService: Pick<MediaService, 'presignReadUrl' | 'getObjectBytes'>;
  private readonly onAttemptCompleted?: AttemptCompletedHook;
  private readonly clock: () => Date;

  constructor(deps: GradingOrchestratorServiceDeps) {
    this.db = deps.db;
    this.registry = deps.registry;
    this.gradingIdempotencyMapper = deps.gradingIdempotencyMapper;
    this.attemptRecordMapper = deps.attemptRecordMapper;
    this.attemptMediaMapper = deps.attemptMediaMapper;
    this.dailyAiQuotaMapper = deps.dailyAiQuotaMapper;
    this.quotaAndBreakerService = deps.quotaAndBreakerService;
    this.mediaService = deps.mediaService;
    this.onAttemptCompleted = deps.onAttemptCompleted;
    this.clock = deps.clock ?? (() => new Date());
  }

  async submitGrading(input: SubmitGradingInput): Promise<SubmitGradingResult> {
    const handler = this.registry.get(input.capabilityKey);
    const validatedPayload = handler.validateStepPayload(input.stepPayload);
    const now = this.clock();

    // Short Tx 1: idempotency replay check, quota/breaker guard, media ownership check, IN_FLIGHT lock
    const txOneOutcome = await this.db.executeTx<ShortTxOneOutcome>(
      async (client: DbClient) => {
        await this.gradingIdempotencyMapper.releaseExpiredInFlightLocks(
          input.accountId,
          client,
        );

        const existing = await this.gradingIdempotencyMapper.findByAccountAndKey(
          input.accountId,
          input.idempotencyKey,
          client,
        );
        if (existing) {
          if (existing.state === 'SUCCEEDED') {
            return {
              kind: 'REPLAY',
              result: {
                httpStatus: 200,
                replayed: true,
                body: existing.response_snapshot ?? {},
              },
            };
          }
          if (existing.state === 'REJECTED_BLURRY') {
            return {
              kind: 'REPLAY',
              result: {
                httpStatus: 422,
                replayed: true,
                body: existing.response_snapshot ?? {},
              },
            };
          }
          if (existing.state === 'IN_FLIGHT') {
            throw new ApiError(
              'Grading request already in flight',
              409,
              'GRADING_IN_FLIGHT',
            );
          }
        }

        if (
          handler.quotaResource === 'VOICE_SECONDS' ||
          handler.quotaResource === 'PHOTO_COUNT'
        ) {
          const requiredUnits =
            handler.quotaResource === 'PHOTO_COUNT'
              ? Math.max(1, input.mediaKeys.length)
              : 1;
          const resolution = await this.quotaAndBreakerService.checkLearnerQuota(
            input.accountId,
            handler.quotaResource,
            requiredUnits,
            now,
            client,
          );
          if (!resolution.allowed) {
            if (resolution.reason === 'CIRCUIT_OPEN') {
              throw new ApiError(
                'AI grading service is temporarily unavailable',
                503,
                'AI_CIRCUIT_BREAKER_OPEN',
              );
            }
            throw new ApiError(
              'Daily AI grading quota exceeded',
              429,
              'AI_DAILY_QUOTA_EXCEEDED',
            );
          }
        }

        if (
          (handler.quotaResource === 'VOICE_SECONDS' ||
            handler.quotaResource === 'PHOTO_COUNT') &&
          input.mediaKeys.length === 0
        ) {
          throw new ApiError(
            'At least one media key is required',
            400,
            'MEDIA_KEYS_REQUIRED',
          );
        }
        if (new Set(input.mediaKeys).size !== input.mediaKeys.length) {
          throw new ApiError(
            'Duplicate media keys are not allowed',
            400,
            'DUPLICATE_MEDIA_KEY',
          );
        }

        const pendingMedia =
          await this.attemptMediaMapper.findPendingByAccountAndKeys(
            input.accountId,
            input.mediaKeys,
            client,
          );
        if (pendingMedia.length !== input.mediaKeys.length) {
          throw new ApiError(
            'One or more media keys are invalid or already used',
            409,
            'MEDIA_KEY_INVALID_OR_USED',
          );
        }

        const lockExpiresAt = new Date(now.getTime() + IN_FLIGHT_LOCK_TTL_MS);
        const expiresAt = new Date(now.getTime() + IDEMPOTENCY_RECORD_TTL_MS);
        const locked = await this.gradingIdempotencyMapper.acquireInFlightLock(
          {
            id: generateShortUuid(),
            accountId: input.accountId,
            idempotencyKey: input.idempotencyKey,
            lockExpiresAt,
            expiresAt,
          },
          client,
        );
        if (!locked) {
          throw new ApiError(
            'Grading request already in flight',
            409,
            'GRADING_IN_FLIGHT',
          );
        }

        return { kind: 'PROCEED', pendingMedia };
      },
    );

    if (txOneOutcome.kind === 'REPLAY') {
      return txOneOutcome.result;
    }

    // Outside DB transaction: presign temporary GET URLs and invoke capability handler
    let evaluationResult;
    try {
      const mediaUrls = await Promise.all(
        txOneOutcome.pendingMedia.map(async (item) => {
          const [url, bytes] = await Promise.all([
            this.mediaService.presignReadUrl(
              item.media_key,
              READ_URL_EXPIRES_IN_SEC,
            ),
            item.media_type === 'AUDIO'
              ? this.mediaService.getObjectBytes(item.media_key)
              : Promise.resolve(undefined),
          ]);
          return {
            mediaKey: item.media_key,
            mediaType: item.media_type,
            url,
            sortOrder: item.sort_order,
            ...(bytes !== undefined ? { bytes } : {}),
          };
        }),
      );

      const snapshotTitle = input.taskContentSnapshot.title;
      const taskTitle = typeof snapshotTitle === 'string' ? snapshotTitle : undefined;
      const context: CapabilityEvaluationContext = {
        accountId: input.accountId,
        taskId: input.taskId,
        stepId: input.stepId,
        capabilityKey: input.capabilityKey,
        stepPayload: validatedPayload,
        mediaUrls,
        practiceMode: input.practiceMode,
        locale: input.locale,
        ...(taskTitle !== undefined ? { taskTitle } : {}),
        ...(input.fuzzyPinyinEnabled !== undefined
          ? { fuzzyPinyinEnabled: input.fuzzyPinyinEnabled }
          : {}),
      };

      evaluationResult = await handler.evaluate(context);
    } catch (error: unknown) {
      await this.db.executeTx<void>(async (client: DbClient) => {
        await this.gradingIdempotencyMapper.markFailedRetryable(
          input.accountId,
          input.idempotencyKey,
          null,
          null,
          client,
        );
      });
      throw error;
    }

    // Short Tx 2: commit terminal outcome atomically and release IN_FLIGHT lock
    const finishNow = this.clock();
    const attemptDate = getBeijingDate(finishNow);

    return this.db.executeTx<SubmitGradingResult>(async (client: DbClient) => {
      if (evaluationResult.outcome === 'UNREADABLE_BLURRY') {
        await this.quotaAndBreakerService.recordBlurryPhotoUsage(
          input.accountId,
          evaluationResult.blurryCount,
          finishNow,
          client,
        );
        await this.quotaAndBreakerService.recordGlobalAiCost(
          {
            vlmUsedImagesDelta: evaluationResult.blurryCount,
            estimatedCostFenDelta: evaluationResult.estimatedCostFen,
          },
          finishNow,
          client,
        );

        const body: Record<string, unknown> = {
          error: {
            code: 'IMAGE_UNREADABLE_BLURRY',
            message: evaluationResult.message,
            details: {
              unreadableIndices: evaluationResult.unreadableIndices,
              blurryCount: evaluationResult.blurryCount,
            },
          },
        };

        await this.gradingIdempotencyMapper.markRejectedBlurry(
          input.accountId,
          input.idempotencyKey,
          body,
          client,
        );

        return {
          httpStatus: 422,
          replayed: false,
          body,
        };
      }

      const attemptStatus: AttemptStatus = evaluationResult.passed
        ? 'PASSED'
        : 'FAILED';
      const attemptId = generateShortUuid();

      await this.attemptRecordMapper.insert(
        {
          id: attemptId,
          accountId: input.accountId,
          taskGroupId: input.taskGroupId,
          taskId: input.taskId,
          stepId: input.stepId,
          capabilityKey: input.capabilityKey,
          practiceMode: input.practiceMode,
          status: attemptStatus,
          aiScore: evaluationResult.score,
          aiPassed: evaluationResult.passed,
          hasMistakes: evaluationResult.hasMistakes,
          aiRawResult: evaluationResult.rawResult,
          taskContentSnapshot: input.taskContentSnapshot,
          audioDurationSec: evaluationResult.audioDurationSec ?? null,
          photoCount: evaluationResult.photoCount ?? null,
          quotaSource: 'DAILY_FREE',
          idempotencyKey: input.idempotencyKey,
        },
        client,
      );

      const retentionMs =
        evaluationResult.passed && !evaluationResult.hasMistakes
          ? CLEAN_PASS_RETENTION_MS
          : MISTAKE_OR_FAIL_RETENTION_MS;
      const mediaExpiresAt = new Date(finishNow.getTime() + retentionMs);
      await this.attemptMediaMapper.bindToAttempt(
        input.accountId,
        input.mediaKeys,
        attemptId,
        mediaExpiresAt,
        client,
      );

      if (handler.quotaResource === 'VOICE_SECONDS') {
        if (evaluationResult.consumptionAmount > 0) {
          await this.dailyAiQuotaMapper.incrementVoiceSec(
            generateShortUuid(),
            input.accountId,
            attemptDate,
            evaluationResult.consumptionAmount,
            client,
          );
        }
        await this.quotaAndBreakerService.recordGlobalAiCost(
          {
            asrUsedSecDelta: evaluationResult.consumptionAmount,
            estimatedCostFenDelta: evaluationResult.estimatedCostFen,
          },
          finishNow,
          client,
        );
      } else if (handler.quotaResource === 'PHOTO_COUNT') {
        if (evaluationResult.consumptionAmount > 0) {
          await this.dailyAiQuotaMapper.incrementPhotoCount(
            generateShortUuid(),
            input.accountId,
            attemptDate,
            evaluationResult.consumptionAmount,
            client,
          );
        }
        await this.quotaAndBreakerService.recordGlobalAiCost(
          {
            vlmUsedImagesDelta: evaluationResult.consumptionAmount,
            estimatedCostFenDelta: evaluationResult.estimatedCostFen,
          },
          finishNow,
          client,
        );
      } else if (evaluationResult.estimatedCostFen > 0) {
        await this.quotaAndBreakerService.recordGlobalAiCost(
          {
            estimatedCostFenDelta: evaluationResult.estimatedCostFen,
          },
          finishNow,
          client,
        );
      }

      const hookResult = this.onAttemptCompleted
        ? await this.onAttemptCompleted(
            {
              accountId: input.accountId,
              taskGroupId: input.taskGroupId,
              taskId: input.taskId,
              stepId: input.stepId,
              practiceMode: input.practiceMode,
              status: attemptStatus,
              passed: evaluationResult.passed,
              hasMistakes: evaluationResult.hasMistakes,
              attemptDate,
              attemptId,
            },
            client,
          )
        : undefined;

      const body: Record<string, unknown> = {
        attemptId,
        status: attemptStatus,
        score: evaluationResult.score,
        passed: evaluationResult.passed,
        hasMistakes: evaluationResult.hasMistakes,
        wrongItems: evaluationResult.wrongItems,
        rawResult: evaluationResult.rawResult,
        consumptionAmount: evaluationResult.consumptionAmount,
        ...(hookResult ? { progress: hookResult } : {}),
      };

      await this.gradingIdempotencyMapper.markSucceeded(
        input.accountId,
        input.idempotencyKey,
        body,
        client,
      );

      return {
        httpStatus: 200,
        replayed: false,
        body,
      };
    });
  }

  async applyManualOverride(
    input: ApplyManualOverrideInput,
  ): Promise<ApplyManualOverrideResult> {
    const now = this.clock();
    const todayDateKey = getBeijingDate(now);

    return this.db.executeTx<ApplyManualOverrideResult>(
      async (client: DbClient) => {
        const attempt = await this.attemptRecordMapper.findByIdAndAccount(
          input.attemptId,
          input.accountId,
          client,
        );
        if (!attempt) {
          throw new ApiError('Attempt record not found', 404, 'ATTEMPT_NOT_FOUND');
        }

        if (attempt.status !== 'FAILED') {
          throw new ApiError(
            'Only failed attempts can be manually overridden',
            409,
            'ATTEMPT_NOT_OVERRIDABLE',
          );
        }

        if (
          attempt.ai_score === null ||
          attempt.ai_score < MANUAL_OVERRIDE_MIN_SCORE ||
          attempt.ai_score >= MANUAL_OVERRIDE_MAX_SCORE_EXCLUSIVE
        ) {
          throw new ApiError(
            'Attempt score is outside the manual override range',
            409,
            'MANUAL_OVERRIDE_SCORE_OUT_OF_RANGE',
          );
        }

        const attemptDateKey = getBeijingDate(new Date(attempt.created_at));
        if (attemptDateKey !== todayDateKey) {
          throw new ApiError(
            'Manual override is only allowed on the same Beijing calendar day',
            409,
            'MANUAL_OVERRIDE_EXPIRED_DAY',
          );
        }

        const latestAttempt =
          await this.attemptRecordMapper.findLatestByAccountAndTask(
            input.accountId,
            attempt.task_id,
            client,
          );
        if (!latestAttempt || latestAttempt.id !== attempt.id) {
          throw new ApiError(
            'Manual override is only allowed on the latest attempt for this task',
            409,
            'MANUAL_OVERRIDE_NOT_LATEST_ATTEMPT',
          );
        }

        const updated = await this.attemptRecordMapper.applyManualOverride(
          attempt.id,
          input.accountId,
          input.reason,
          now,
          client,
        );
        if (!updated) {
          throw new ApiError(
            'Manual override could not be applied',
            409,
            'ATTEMPT_NOT_OVERRIDABLE',
          );
        }

        const extendedExpiresAt = new Date(
          now.getTime() + MISTAKE_OR_FAIL_RETENTION_MS,
        );
        await this.attemptMediaMapper.extendExpiryByAttemptId(
          input.accountId,
          attempt.id,
          extendedExpiresAt,
          client,
        );

        if (this.onAttemptCompleted) {
          await this.onAttemptCompleted(
            {
              accountId: input.accountId,
              taskGroupId: attempt.task_group_id,
              taskId: attempt.task_id,
              stepId: attempt.step_id,
              practiceMode: attempt.practice_mode,
              status: 'MANUAL_PASSED',
              passed: true,
              hasMistakes: attempt.has_mistakes,
              attemptDate: todayDateKey,
              attemptId: updated.id,
            },
            client,
          );
        }

        return {
          attemptId: updated.id,
          status: 'MANUAL_PASSED',
          manualOverride: true,
        };
      },
    );
  }

  async submitSelfCheck(
    input: SubmitSelfCheckInput,
  ): Promise<SubmitSelfCheckResult> {
    const now = this.clock();
    const attemptDate = getBeijingDate(now);

    return this.db.executeTx<SubmitSelfCheckResult>(
      async (client: DbClient) => {
        const existing =
          await this.attemptRecordMapper.findByAccountAndIdempotencyKey(
            input.accountId,
            input.idempotencyKey,
            client,
          );
        if (existing) {
          return {
            attemptId: existing.id,
            replayed: true,
            status: 'SELF_CHECKED',
          };
        }

        const attemptId = generateShortUuid();
        const inserted = await this.attemptRecordMapper.insert(
          {
            id: attemptId,
            accountId: input.accountId,
            taskGroupId: input.taskGroupId,
            taskId: input.taskId,
            stepId: input.stepId,
            capabilityKey: input.capabilityKey,
            practiceMode: input.practiceMode,
            status: 'SELF_CHECKED',
            aiScore: null,
            aiPassed: null,
            hasMistakes: false,
            aiRawResult: null,
            taskContentSnapshot: input.taskContentSnapshot,
            audioDurationSec: null,
            photoCount: null,
            quotaSource: 'NONE',
            idempotencyKey: input.idempotencyKey,
          },
          client,
        );

        if (this.onAttemptCompleted) {
          await this.onAttemptCompleted(
            {
              accountId: input.accountId,
              taskGroupId: input.taskGroupId,
              taskId: input.taskId,
              stepId: input.stepId,
              practiceMode: input.practiceMode,
              status: 'SELF_CHECKED',
              passed: true,
              hasMistakes: false,
              attemptDate,
              attemptId: inserted.id,
            },
            client,
          );
        }

        return {
          attemptId: inserted.id,
          replayed: false,
          status: 'SELF_CHECKED',
        };
      },
    );
  }
}
