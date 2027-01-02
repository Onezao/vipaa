/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError } from '@topeetop/shared-core';
import type { DbClient } from '../../db/BaseMapper.js';
import type { DailyAiQuotaMapper } from '../../db/DailyAiQuotaMapper.js';
import type { SubscriptionMapper } from '../../db/SubscriptionMapper.js';
import type { TaskGroupMapper } from '../../db/TaskGroupMapper.js';
import type { TaskMapper } from '../../db/TaskMapper.js';
import type { TaskStepMapper } from '../../db/TaskStepMapper.js';
import type { TtsAudioAssetMapper } from '../../db/TtsAudioAssetMapper.js';
import type { UserProfileMapper } from '../../db/UserProfileMapper.js';
import type {
  CanonicalTtsStatus,
  TaskGroupRow,
  TaskRow,
  TaskStepRow,
  TtsAudioAssetRow,
  TtsLocale,
} from '../../types/index.js';
import { getBeijingDate } from '../shared/date.utils.js';
import type { QuotaAndBreakerService } from '../shared/QuotaAndBreakerService.js';
import type {
  SharedTtsService,
  TtsJobCompletionHook,
  TtsJobFailedContext,
  TtsJobSucceededContext,
} from '../tts/SharedTtsService.js';
import { normalizeTtsStatus } from '../tts/ttsHash.utils.js';
import { listEnabledVoices, type TtsVoiceCatalogEntry } from '../tts/voiceCatalog.js';
import { isActivePermanentRootAdmin } from './contentPermissions.utils.js';

export const TTS_SOURCE_MODULE_M1 = 'M1_CONTENT';

const SUB_CATEGORY_LOCALE_MAP: Readonly<Record<string, TtsLocale>> = {
  ANCIENT_POETRY_RECITE: 'zh-CN',
  ENGLISH_RECITE: 'en-US',
};

export function resolveTtsLocaleBySubCategory(
  subCategory: string | null | undefined,
): TtsLocale | null {
  if (!subCategory) {
    return null;
  }
  return SUB_CATEGORY_LOCALE_MAP[subCategory] ?? null;
}

export function assertTtsLocaleBySubCategory(
  subCategory: string | null | undefined,
): TtsLocale {
  const locale = resolveTtsLocaleBySubCategory(subCategory);
  if (!locale) {
    throw new ApiError(
      'TTS audio is not supported for this task group sub-category',
      400,
      'TTS_UNSUPPORTED_SUBCATEGORY',
    );
  }
  return locale;
}

export function extractTtsReferenceText(
  payload: Record<string, unknown> | null | undefined,
): string {
  if (!payload) {
    return '';
  }
  if (typeof payload.reference_text === 'string') {
    return payload.reference_text;
  }
  if (typeof payload.text === 'string') {
    return payload.text;
  }
  return '';
}

export interface TtsQuotaSummary {
  used_count: number;
  daily_limit: number;
  remaining_count: number;
}

export interface ListVoicesWithQuotaResult {
  voices: TtsVoiceCatalogEntry[];
  quota: TtsQuotaSummary;
}

export interface TaskStepTtsStatusItem {
  taskId: string;
  stepId: string;
  ttsStatus: CanonicalTtsStatus;
  hasAudio: boolean;
  ttsVoiceCode: string | null;
  ttsAudioDurationMs: number | null;
  ttsAudioStale: boolean;
}

export interface TaskStepWithAudioMeta extends TaskStepRow {
  tts_status: CanonicalTtsStatus;
  has_audio: boolean;
  tts_voice_code: string | null;
  tts_audio_duration_ms: number | null;
  tts_audio_stale: boolean;
}

export interface CreatorTaskWithAudio extends TaskRow {
  tts_status: CanonicalTtsStatus;
  has_audio: boolean;
  tts_voice_code: string | null;
  tts_audio_duration_ms: number | null;
  tts_audio_stale: boolean;
  steps: TaskStepWithAudioMeta[];
}

export interface ListCreatorGroupTasksWithAudioResult {
  taskGroup: TaskGroupRow;
  tasks: CreatorTaskWithAudio[];
}

export interface RequestTaskStepAudioInput {
  accountId: string;
  taskId: string;
  stepId: string;
  voiceCode?: string | null;
}

export type RequestTaskStepAudioResult =
  | {
      mode: 'CACHE_HIT';
      taskId: string;
      stepId: string;
      ttsStatus: 'READY';
      assetId: string;
      jobId: string;
      voiceCode: string;
      audioDurationMs: number | null;
      hasAudio: true;
    }
  | {
      mode: 'SYNTHESIZING';
      taskId: string;
      stepId: string;
      ttsStatus: 'GENERATING';
      assetId: string;
      jobId: string;
      voiceCode: string;
      expiresAt: Date;
      hasAudio: boolean;
    };

export interface TaskStepPlaybackUrlResult {
  status: CanonicalTtsStatus;
  audioUrl: string | null;
  durationMs: number | null;
  voiceCode: string | null;
}

export interface TaskAudioServiceDeps {
  taskGroupMapper: Pick<TaskGroupMapper, 'findById'>;
  taskMapper: Pick<TaskMapper, 'findById' | 'listActiveByGroup'>;
  taskStepMapper: Pick<
    TaskStepMapper,
    | 'findById'
    | 'listByTaskIds'
    | 'bindReadyAsset'
    | 'setPendingJob'
    | 'completePendingJobCas'
    | 'clearPendingJobOnFailure'
  >;
  subscriptionMapper: Pick<SubscriptionMapper, 'findByAccountAndGroup'>;
  ttsAudioAssetMapper: Pick<TtsAudioAssetMapper, 'findById' | 'findByIds'>;
  dailyAiQuotaMapper: Pick<DailyAiQuotaMapper, 'findByAccountAndDate'>;
  quotaAndBreakerService: Pick<QuotaAndBreakerService, 'getSystemConfig'>;
  sharedTtsService: Pick<
    SharedTtsService,
    'requestManualSynthesis' | 'reclaimExpiredJob' | 'issuePlaybackUrl'
  >;
  userProfileMapper?: UserProfileMapper;
  clock?: () => Date;
}

export class TaskAudioService {
  private readonly taskGroupMapper: TaskAudioServiceDeps['taskGroupMapper'];
  private readonly taskMapper: TaskAudioServiceDeps['taskMapper'];
  private readonly taskStepMapper: TaskAudioServiceDeps['taskStepMapper'];
  private readonly subscriptionMapper: TaskAudioServiceDeps['subscriptionMapper'];
  private readonly ttsAudioAssetMapper: TaskAudioServiceDeps['ttsAudioAssetMapper'];
  private readonly dailyAiQuotaMapper: TaskAudioServiceDeps['dailyAiQuotaMapper'];
  private readonly quotaAndBreakerService: TaskAudioServiceDeps['quotaAndBreakerService'];
  private readonly sharedTtsService: TaskAudioServiceDeps['sharedTtsService'];
  private readonly userProfileMapper?: UserProfileMapper;
  private readonly clock: () => Date;

  constructor(deps: TaskAudioServiceDeps) {
    this.taskGroupMapper = deps.taskGroupMapper;
    this.taskMapper = deps.taskMapper;
    this.taskStepMapper = deps.taskStepMapper;
    this.subscriptionMapper = deps.subscriptionMapper;
    this.ttsAudioAssetMapper = deps.ttsAudioAssetMapper;
    this.dailyAiQuotaMapper = deps.dailyAiQuotaMapper;
    this.quotaAndBreakerService = deps.quotaAndBreakerService;
    this.sharedTtsService = deps.sharedTtsService;
    this.userProfileMapper = deps.userProfileMapper;
    this.clock = deps.clock ?? (() => new Date());
  }

  private async isCreatorAllowed(
    group: TaskGroupRow,
    accountId: string,
  ): Promise<boolean> {
    if (group.creator_account_id === accountId) {
      return true;
    }
    return (
      group.is_official_starter === true &&
      (await isActivePermanentRootAdmin(this.userProfileMapper, accountId))
    );
  }

  private async assertCreatorAccess(
    group: TaskGroupRow,
    accountId: string,
  ): Promise<void> {
    const allowed = await this.isCreatorAllowed(group, accountId);
    if (!allowed) {
      throw new ApiError('Forbidden task group access', 403, 'TASK_GROUP_FORBIDDEN');
    }
  }

  private async assertPlaybackAccess(
    group: TaskGroupRow,
    accountId: string,
  ): Promise<void> {
    if (await this.isCreatorAllowed(group, accountId)) {
      return;
    }
    const subscription = await this.subscriptionMapper.findByAccountAndGroup(
      accountId,
      group.id,
    );
    if (!subscription || subscription.status !== 'SUBSCRIBED') {
      throw new ApiError(
        'Account does not have access to this task audio',
        403,
        'FORBIDDEN',
      );
    }
  }

  private async loadAssetsByIds(
    assetIds: Array<string | null | undefined>,
  ): Promise<Map<string, TtsAudioAssetRow>> {
    const uniqueIds = Array.from(
      new Set(assetIds.filter((id): id is string => typeof id === 'string' && id.length > 0)),
    );
    const assetMap = new Map<string, TtsAudioAssetRow>();
    if (uniqueIds.length === 0) {
      return assetMap;
    }
    const rows = await this.ttsAudioAssetMapper.findByIds(uniqueIds);
    for (const row of rows) {
      assetMap.set(row.id, row);
    }
    return assetMap;
  }

  async listVoicesWithQuota(
    accountId: string,
    locale: TtsLocale,
  ): Promise<ListVoicesWithQuotaResult> {
    const now = this.clock();
    const statDate = getBeijingDate(now);
    const [config, quotaRow] = await Promise.all([
      this.quotaAndBreakerService.getSystemConfig(),
      this.dailyAiQuotaMapper.findByAccountAndDate(accountId, statDate),
    ]);

    const usedCount = quotaRow?.tts_generated_count ?? 0;
    const dailyLimit = config.creatorTtsLimit;
    const remainingCount = Math.max(0, dailyLimit - usedCount);

    return {
      voices: listEnabledVoices(locale),
      quota: {
        used_count: usedCount,
        daily_limit: dailyLimit,
        remaining_count: remainingCount,
      },
    };
  }

  async listGroupTasksTtsStatus(
    accountId: string,
    groupId: string,
  ): Promise<TaskStepTtsStatusItem[]> {
    const group = await this.taskGroupMapper.findById(groupId);
    if (!group) {
      throw new ApiError('Task group not found', 404, 'TASK_GROUP_NOT_FOUND');
    }
    await this.assertCreatorAccess(group, accountId);
    assertTtsLocaleBySubCategory(group.sub_category);

    const activeTasks = await this.taskMapper.listActiveByGroup(groupId);
    if (activeTasks.length === 0) {
      return [];
    }

    const steps = await this.taskStepMapper.listByTaskIds(
      activeTasks.map((task) => task.id),
    );
    const assetsById = await this.loadAssetsByIds(
      steps.map((step) => step.tts_audio_asset_id),
    );

    const items: TaskStepTtsStatusItem[] = [];
    for (const step of steps) {
      let currentStatus = normalizeTtsStatus(step.tts_status);
      if (step.tts_pending_job_id) {
        const reclaimed = await this.sharedTtsService.reclaimExpiredJob(
          step.tts_pending_job_id,
        );
        if (reclaimed.reclaimed) {
          currentStatus = 'FAILED';
        }
      }
      const asset = step.tts_audio_asset_id
        ? assetsById.get(step.tts_audio_asset_id)
        : undefined;
      const hasAudio = Boolean(step.tts_audio_asset_id);

      items.push({
        taskId: step.task_id,
        stepId: step.id,
        ttsStatus: currentStatus,
        hasAudio,
        ttsVoiceCode: asset?.voice_code ?? null,
        ttsAudioDurationMs: asset?.audio_duration_ms ?? null,
        ttsAudioStale: Boolean(step.tts_audio_stale),
      });
    }

    return items;
  }

  async listCreatorGroupTasksWithAudio(
    accountId: string,
    groupId: string,
  ): Promise<ListCreatorGroupTasksWithAudioResult> {
    const taskGroup = await this.taskGroupMapper.findById(groupId);
    if (!taskGroup) {
      throw new ApiError('Task group not found', 404, 'TASK_GROUP_NOT_FOUND');
    }
    await this.assertCreatorAccess(taskGroup, accountId);

    const tasks = await this.taskMapper.listActiveByGroup(groupId);
    if (tasks.length === 0) {
      return { taskGroup, tasks: [] };
    }

    const steps = await this.taskStepMapper.listByTaskIds(tasks.map((task) => task.id));
    const assetsById = await this.loadAssetsByIds(
      steps.map((step) => step.tts_audio_asset_id),
    );

    const stepsByTaskId = new Map<string, TaskStepWithAudioMeta[]>();
    for (const step of steps) {
      const asset = step.tts_audio_asset_id
        ? assetsById.get(step.tts_audio_asset_id)
        : undefined;
      const enriched: TaskStepWithAudioMeta = {
        ...step,
        tts_status: normalizeTtsStatus(step.tts_status),
        has_audio: Boolean(step.tts_audio_asset_id),
        tts_voice_code: asset?.voice_code ?? null,
        tts_audio_duration_ms: asset?.audio_duration_ms ?? null,
        tts_audio_stale: Boolean(step.tts_audio_stale),
      };
      const existing = stepsByTaskId.get(step.task_id);
      if (existing) {
        existing.push(enriched);
      } else {
        stepsByTaskId.set(step.task_id, [enriched]);
      }
    }

    for (const taskSteps of stepsByTaskId.values()) {
      taskSteps.sort((a, b) => a.step_order - b.step_order);
    }

    return {
      taskGroup,
      tasks: tasks.map((task) => {
        const taskSteps = stepsByTaskId.get(task.id) ?? [];
        const primary = taskSteps[0];
        return {
          ...task,
          tts_status: primary?.tts_status ?? 'NONE',
          has_audio: primary?.has_audio ?? false,
          tts_voice_code: primary?.tts_voice_code ?? null,
          tts_audio_duration_ms: primary?.tts_audio_duration_ms ?? null,
          tts_audio_stale: primary?.tts_audio_stale ?? false,
          steps: taskSteps,
        };
      }),
    };
  }

  async requestTaskStepAudio(
    input: RequestTaskStepAudioInput,
  ): Promise<RequestTaskStepAudioResult> {
    const task = await this.taskMapper.findById(input.taskId);
    if (!task) {
      throw new ApiError('Task not found', 404, 'TASK_NOT_FOUND');
    }

    const group = await this.taskGroupMapper.findById(task.task_group_id);
    if (!group) {
      throw new ApiError('Task group not found', 404, 'TASK_GROUP_NOT_FOUND');
    }

    await this.assertCreatorAccess(group, input.accountId);
    const locale = assertTtsLocaleBySubCategory(group.sub_category);

    let step = await this.taskStepMapper.findById(input.stepId);
    if (!step || step.task_id !== task.id) {
      throw new ApiError('Task step not found', 404, 'TASK_STEP_NOT_FOUND');
    }

    if (step.tts_pending_job_id) {
      const reclaimResult = await this.sharedTtsService.reclaimExpiredJob(
        step.tts_pending_job_id,
      );
      if (reclaimResult.reclaimed) {
        step = {
          ...step,
          tts_pending_job_id: null,
          tts_status: 'FAILED',
        };
      }
    }

    if (
      normalizeTtsStatus(step.tts_status) === 'GENERATING' &&
      step.tts_pending_job_id !== null
    ) {
      throw new ApiError(
        'TTS audio generation is already in progress for this step',
        409,
        'TTS_GENERATION_IN_PROGRESS',
      );
    }

    const referenceText = extractTtsReferenceText(step.payload);
    const profile = this.userProfileMapper
      ? await this.userProfileMapper.findByAccountId(input.accountId)
      : null;

    const synthesisResult = await this.sharedTtsService.requestManualSynthesis({
      sourceModule: TTS_SOURCE_MODULE_M1,
      sourceObjectId: step.id,
      triggeredByAccountId: input.accountId,
      text: referenceText,
      locale,
      voiceCode: input.voiceCode,
      currentBoundAssetId: step.tts_audio_asset_id,
      isWhitelisted: Boolean(profile?.is_creator_whitelisted),
      now: this.clock(),
    });

    if (synthesisResult.mode === 'CACHE_HIT') {
      await this.taskStepMapper.bindReadyAsset(step.id, synthesisResult.assetId, {
        clearStale: true,
      });
      return {
        mode: 'CACHE_HIT',
        taskId: task.id,
        stepId: step.id,
        ttsStatus: 'READY',
        assetId: synthesisResult.assetId,
        jobId: synthesisResult.jobId,
        voiceCode: synthesisResult.voiceCode,
        audioDurationMs: synthesisResult.audioDurationMs,
        hasAudio: true,
      };
    }

    await this.taskStepMapper.setPendingJob(step.id, synthesisResult.jobId);
    return {
      mode: 'SYNTHESIZING',
      taskId: task.id,
      stepId: step.id,
      ttsStatus: 'GENERATING',
      assetId: synthesisResult.assetId,
      jobId: synthesisResult.jobId,
      voiceCode: synthesisResult.voiceCode,
      expiresAt: synthesisResult.expiresAt,
      hasAudio: step.tts_audio_asset_id !== null,
    };
  }

  async getTaskStepPlaybackUrl(
    accountId: string,
    taskId: string,
    stepId: string,
  ): Promise<TaskStepPlaybackUrlResult> {
    const task = await this.taskMapper.findById(taskId);
    if (!task) {
      throw new ApiError('Task not found', 404, 'TASK_NOT_FOUND');
    }

    const group = await this.taskGroupMapper.findById(task.task_group_id);
    if (!group) {
      throw new ApiError('Task group not found', 404, 'TASK_GROUP_NOT_FOUND');
    }

    await this.assertPlaybackAccess(group, accountId);
    assertTtsLocaleBySubCategory(group.sub_category);

    const step = await this.taskStepMapper.findById(stepId);
    if (!step || step.task_id !== task.id) {
      throw new ApiError('Task step not found', 404, 'TASK_STEP_NOT_FOUND');
    }

    const normalizedStatus = normalizeTtsStatus(step.tts_status);
    if (!step.tts_audio_asset_id) {
      return {
        status: normalizedStatus,
        audioUrl: null,
        durationMs: null,
        voiceCode: null,
      };
    }

    const asset = await this.ttsAudioAssetMapper.findById(step.tts_audio_asset_id);
    if (!asset || asset.status !== 'READY' || !asset.audio_key) {
      return {
        status: normalizedStatus,
        audioUrl: null,
        durationMs: null,
        voiceCode: null,
      };
    }

    const audioUrl = await this.sharedTtsService.issuePlaybackUrl(
      step.tts_audio_asset_id,
    );
    return {
      status: normalizedStatus,
      audioUrl,
      durationMs: asset.audio_duration_ms,
      voiceCode: asset.voice_code,
    };
  }

  createCompletionHook(): TtsJobCompletionHook {
    return {
      onSucceeded: async (
        tx: DbClient,
        context: TtsJobSucceededContext,
      ): Promise<void> => {
        await this.taskStepMapper.completePendingJobCas(
          context.sourceObjectId,
          context.job.id,
          context.asset.id,
          tx,
        );
      },
      onFailed: async (
        tx: DbClient,
        context: TtsJobFailedContext,
      ): Promise<void> => {
        await this.taskStepMapper.clearPendingJobOnFailure(
          context.sourceObjectId,
          context.job.id,
          tx,
        );
      },
    };
  }
}
