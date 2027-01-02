/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError } from '@topeetop/shared-core';
import type { DbClient } from '../../src/db/BaseMapper.js';
import type { DailyAiQuotaMapper } from '../../src/db/DailyAiQuotaMapper.js';
import type { SubscriptionMapper } from '../../src/db/SubscriptionMapper.js';
import type { TaskGroupMapper } from '../../src/db/TaskGroupMapper.js';
import type { TaskMapper } from '../../src/db/TaskMapper.js';
import type { TaskStepMapper } from '../../src/db/TaskStepMapper.js';
import type { TtsAudioAssetMapper } from '../../src/db/TtsAudioAssetMapper.js';
import type { UserProfileMapper } from '../../src/db/UserProfileMapper.js';
import {
  TTS_SOURCE_MODULE_M1,
  TaskAudioService,
  assertTtsLocaleBySubCategory,
  extractTtsReferenceText,
  resolveTtsLocaleBySubCategory,
} from '../../src/modules/content/TaskAudioService.js';
import type { QuotaAndBreakerService } from '../../src/modules/shared/QuotaAndBreakerService.js';
import type { SharedTtsService } from '../../src/modules/tts/SharedTtsService.js';
import type {
  DailyAiQuotaRow,
  SubscriptionRow,
  TaskGroupRow,
  TaskRow,
  TaskStepRow,
  TtsAudioAssetRow,
  TtsGenerationJobRow,
  UserProfileRow,
} from '../../src/types/index.js';

const NOW = new Date('2027-01-02T04:00:00.000Z');

function makeGroup(overrides: Partial<TaskGroupRow> = {}): TaskGroupRow {
  return {
    id: 'grp000000001',
    creator_account_id: 'cre000000001',
    title: 'Ancient Poems',
    category: 'SPACED_REPETITION',
    sub_category: 'ANCIENT_POETRY_RECITE',
    subject: 'CHINESE',
    group_type: 'recitation',
    visibility: 'PRIVATE',
    min_review_rounds: 5,
    step_template_key: 'SINGLE_STEP',
    status: 'PUBLISHED',
    takedown_reason: null,
    subscriber_count: 1,
    active_task_count: 1,
    is_official_starter: false,
    latest_task_added_at: NOW,
    created_at: NOW,
    updated_at: NOW,
    ...overrides,
  };
}

function makeTask(overrides: Partial<TaskRow> = {}): TaskRow {
  return {
    id: 'tsk000000001',
    task_group_id: 'grp000000001',
    sort_order: 0,
    title: 'Quiet Night Thought',
    estimated_duration_sec: 60,
    status: 'ACTIVE',
    content_dedupe_hash: null,
    removed_at: null,
    created_at: NOW,
    updated_at: NOW,
    ...overrides,
  };
}

function makeStep(overrides: Partial<TaskStepRow> = {}): TaskStepRow {
  return {
    id: 'stp000000001',
    task_id: 'tsk000000001',
    step_order: 1,
    step_role: 'LEARN',
    capability_key: 'voice_recite',
    payload: { reference_text: 'Moonlight before my bed' },
    tts_audio_key: null,
    tts_text_hash: null,
    tts_audio_asset_id: null,
    tts_pending_job_id: null,
    tts_audio_stale: false,
    tts_status: 'NONE',
    tts_retry_hour: null,
    tts_retry_count: 0,
    created_at: NOW,
    updated_at: NOW,
    ...overrides,
  };
}

function makeAsset(overrides: Partial<TtsAudioAssetRow> = {}): TtsAudioAssetRow {
  return {
    id: 'ast000000001',
    content_hash: 'a'.repeat(64),
    locale: 'zh-CN',
    voice_code: 'ZH_FEMALE_STANDARD',
    normalized_text: 'Moonlight before my bed',
    char_count: 23,
    status: 'READY',
    audio_key: 'tts/shared/' + 'a'.repeat(64) + '.mp3',
    audio_duration_ms: 4200,
    last_error_code: null,
    last_accessed_at: NOW,
    created_at: NOW,
    updated_at: NOW,
    ...overrides,
  };
}

function makeJob(overrides: Partial<TtsGenerationJobRow> = {}): TtsGenerationJobRow {
  return {
    id: 'job000000001',
    asset_id: 'ast000000001',
    content_hash: 'a'.repeat(64),
    source_module: TTS_SOURCE_MODULE_M1,
    source_object_id: 'stp000000001',
    triggered_by_account_id: 'cre000000001',
    trigger_mode: 'MANUAL_GENERATE',
    outcome_type: 'SYNTHESIZING',
    status: 'SYNTHESIZING',
    locale: 'zh-CN',
    voice_code: 'ZH_FEMALE_STANDARD',
    char_count: 23,
    quota_consumed: true,
    estimated_cost_fen: 0,
    error_code: null,
    stat_date: '2027-01-02',
    started_at: NOW,
    expires_at: new Date(NOW.getTime() + 180_000),
    completed_at: null,
    duration_ms: null,
    created_at: NOW,
    ...overrides,
  };
}

function makeProfile(overrides: Partial<UserProfileRow> = {}): UserProfileRow {
  return {
    account_id: 'cre000000001',
    account_status: 'ACTIVE',
    nickname: 'Creator',
    avatar_key: null,
    bio: null,
    gender: null,
    locale: 'zh-CN',
    daily_new_limit: 5,
    daily_review_limit: 20,
    fuzzy_pinyin_enabled: false,
    is_creator_whitelisted: false,
    is_permanent_root_admin: false,
    created_at: NOW,
    updated_at: NOW,
    ...overrides,
  };
}

function setup() {
  const taskGroupMapper = {
    findById: jest.fn(),
  } as unknown as jest.Mocked<Pick<TaskGroupMapper, 'findById'>>;
  const taskMapper = {
    findById: jest.fn(),
    listActiveByGroup: jest.fn().mockResolvedValue([]),
  } as unknown as jest.Mocked<Pick<TaskMapper, 'findById' | 'listActiveByGroup'>>;
  const taskStepMapper = {
    findById: jest.fn(),
    listByTaskIds: jest.fn().mockResolvedValue([]),
    bindReadyAsset: jest.fn().mockResolvedValue(makeStep({ tts_status: 'READY' })),
    setPendingJob: jest.fn().mockResolvedValue(makeStep({ tts_status: 'GENERATING' })),
    completePendingJobCas: jest.fn().mockResolvedValue(null),
    clearPendingJobOnFailure: jest.fn().mockResolvedValue(null),
  } as unknown as jest.Mocked<
    Pick<
      TaskStepMapper,
      | 'findById'
      | 'listByTaskIds'
      | 'bindReadyAsset'
      | 'setPendingJob'
      | 'completePendingJobCas'
      | 'clearPendingJobOnFailure'
    >
  >;
  const subscriptionMapper = {
    findByAccountAndGroup: jest.fn().mockResolvedValue(null),
  } as unknown as jest.Mocked<Pick<SubscriptionMapper, 'findByAccountAndGroup'>>;
  const ttsAudioAssetMapper = {
    findById: jest.fn().mockResolvedValue(null),
    findByIds: jest.fn().mockResolvedValue([]),
  } as unknown as jest.Mocked<Pick<TtsAudioAssetMapper, 'findById' | 'findByIds'>>;
  const dailyAiQuotaMapper = {
    findByAccountAndDate: jest.fn().mockResolvedValue(null),
  } as unknown as jest.Mocked<Pick<DailyAiQuotaMapper, 'findByAccountAndDate'>>;
  const quotaAndBreakerService = {
    getSystemConfig: jest.fn().mockResolvedValue({
      registrationEnabled: true,
      manualCircuitBreaker: false,
      dailyCostLimitFen: 5000,
      warnRatio: 0.7,
      voiceSecLimit: 300,
      photoCountLimit: 12,
      blurryFreeLimit: 5,
      creatorTtsLimit: 50,
    }),
  } as unknown as jest.Mocked<Pick<QuotaAndBreakerService, 'getSystemConfig'>>;
  const sharedTtsService = {
    requestManualSynthesis: jest.fn(),
    reclaimExpiredJob: jest.fn().mockResolvedValue({ reclaimed: false, job: null }),
    issuePlaybackUrl: jest.fn().mockResolvedValue('https://signed.example/audio.mp3'),
  } as unknown as jest.Mocked<
    Pick<
      SharedTtsService,
      'requestManualSynthesis' | 'reclaimExpiredJob' | 'issuePlaybackUrl'
    >
  >;
  const userProfileMapper = {
    findByAccountId: jest.fn().mockResolvedValue(makeProfile()),
  } as unknown as jest.Mocked<UserProfileMapper>;

  const service = new TaskAudioService({
    taskGroupMapper,
    taskMapper,
    taskStepMapper,
    subscriptionMapper,
    ttsAudioAssetMapper,
    dailyAiQuotaMapper,
    quotaAndBreakerService,
    sharedTtsService,
    userProfileMapper,
    clock: () => NOW,
  });

  return {
    service,
    taskGroupMapper,
    taskMapper,
    taskStepMapper,
    subscriptionMapper,
    ttsAudioAssetMapper,
    dailyAiQuotaMapper,
    quotaAndBreakerService,
    sharedTtsService,
    userProfileMapper,
  };
}

describe('TaskAudioService', () => {
  it('maps supported recitation sub-categories and rejects unsupported ones', () => {
    expect(resolveTtsLocaleBySubCategory('ANCIENT_POETRY_RECITE')).toBe('zh-CN');
    expect(resolveTtsLocaleBySubCategory('ENGLISH_RECITE')).toBe('en-US');
    expect(resolveTtsLocaleBySubCategory('MATH_DRILL')).toBeNull();
    expect(resolveTtsLocaleBySubCategory(null)).toBeNull();

    expect(assertTtsLocaleBySubCategory('ANCIENT_POETRY_RECITE')).toBe('zh-CN');
    expect(assertTtsLocaleBySubCategory('ENGLISH_RECITE')).toBe('en-US');
    expect(() => assertTtsLocaleBySubCategory('DICTATION')).toThrow(
      expect.objectContaining<Partial<ApiError>>({
        statusCode: 400,
        errorCode: 'TTS_UNSUPPORTED_SUBCATEGORY',
      }),
    );
  });

  it('extracts reference_text or text from step payload', () => {
    expect(extractTtsReferenceText({ reference_text: 'A' })).toBe('A');
    expect(extractTtsReferenceText({ text: 'B' })).toBe('B');
    expect(extractTtsReferenceText({})).toBe('');
    expect(extractTtsReferenceText(null)).toBe('');
  });

  it('lists enabled voices with daily quota summary', async () => {
    const { service, dailyAiQuotaMapper } = setup();
    dailyAiQuotaMapper.findByAccountAndDate.mockResolvedValueOnce({
      tts_generated_count: 12,
    } as DailyAiQuotaRow);

    const result = await service.listVoicesWithQuota('cre000000001', 'zh-CN');
    expect(result.voices.length).toBeGreaterThan(0);
    expect(result.voices.every((v) => v.locale === 'zh-CN' && v.enabled)).toBe(true);
    expect(result.quota).toEqual({
      used_count: 12,
      daily_limit: 50,
      remaining_count: 38,
    });
  });

  it('returns lightweight TTS status for ACTIVE tasks only and lazily reclaims expired jobs', async () => {
    const {
      service,
      taskGroupMapper,
      taskMapper,
      taskStepMapper,
      ttsAudioAssetMapper,
      sharedTtsService,
    } = setup();

    taskGroupMapper.findById.mockResolvedValueOnce(makeGroup());
    taskMapper.listActiveByGroup.mockResolvedValueOnce([makeTask()]);
    taskStepMapper.listByTaskIds.mockResolvedValueOnce([
      makeStep({
        tts_audio_asset_id: 'ast000000001',
        tts_pending_job_id: 'job_expired1',
        tts_status: 'GENERATING',
        tts_audio_stale: true,
        payload: { reference_text: 'A'.repeat(1500) },
      }),
    ]);
    ttsAudioAssetMapper.findByIds.mockResolvedValueOnce([makeAsset()]);
    sharedTtsService.reclaimExpiredJob.mockResolvedValueOnce({
      reclaimed: true,
      job: makeJob({ id: 'job_expired1', status: 'FAILED' }),
    });

    const items = await service.listGroupTasksTtsStatus('cre000000001', 'grp000000001');
    expect(sharedTtsService.reclaimExpiredJob).toHaveBeenCalledWith('job_expired1');
    expect(items).toEqual([
      {
        taskId: 'tsk000000001',
        stepId: 'stp000000001',
        ttsStatus: 'FAILED',
        hasAudio: true,
        ttsVoiceCode: 'ZH_FEMALE_STANDARD',
        ttsAudioDurationMs: 4200,
        ttsAudioStale: true,
      },
    ]);
    expect(items[0]).not.toHaveProperty('payload');
    expect(items[0]).not.toHaveProperty('reference_text');
  });

  it('allows permanent root admin to access official starter groups in creator methods', async () => {
    const { service, taskGroupMapper, taskMapper, userProfileMapper } = setup();
    taskGroupMapper.findById.mockResolvedValueOnce(
      makeGroup({ creator_account_id: 'SYSSTARTER01', is_official_starter: true }),
    );
    userProfileMapper.findByAccountId.mockResolvedValueOnce(
      makeProfile({ account_id: 'admin0000001', is_permanent_root_admin: true }),
    );
    taskMapper.listActiveByGroup.mockResolvedValueOnce([]);

    await expect(
      service.listCreatorGroupTasksWithAudio('admin0000001', 'grp000000001'),
    ).resolves.toEqual({
      taskGroup: expect.objectContaining({ id: 'grp000000001' }),
      tasks: [],
    });
  });

  it('enriches listCreatorGroupTasksWithAudio with snake_case audio metadata', async () => {
    const {
      service,
      taskGroupMapper,
      taskMapper,
      taskStepMapper,
      ttsAudioAssetMapper,
    } = setup();

    taskGroupMapper.findById.mockResolvedValueOnce(makeGroup());
    taskMapper.listActiveByGroup.mockResolvedValueOnce([makeTask()]);
    taskStepMapper.listByTaskIds.mockResolvedValueOnce([
      makeStep({
        tts_audio_asset_id: 'ast000000001',
        tts_status: 'PENDING',
        tts_audio_stale: false,
      }),
    ]);
    ttsAudioAssetMapper.findByIds.mockResolvedValueOnce([makeAsset()]);

    const result = await service.listCreatorGroupTasksWithAudio(
      'cre000000001',
      'grp000000001',
    );
    expect(result.tasks[0]).toEqual(
      expect.objectContaining({
        id: 'tsk000000001',
        tts_status: 'GENERATING',
        has_audio: true,
        tts_voice_code: 'ZH_FEMALE_STANDARD',
        tts_audio_duration_ms: 4200,
        tts_audio_stale: false,
      }),
    );
    expect(result.tasks[0].steps[0]).toEqual(
      expect.objectContaining({
        tts_status: 'GENERATING',
        has_audio: true,
        tts_voice_code: 'ZH_FEMALE_STANDARD',
        tts_audio_duration_ms: 4200,
      }),
    );
  });

  it('binds ready asset immediately on CACHE_HIT during requestTaskStepAudio', async () => {
    const { service, taskMapper, taskGroupMapper, taskStepMapper, sharedTtsService } =
      setup();

    taskMapper.findById.mockResolvedValueOnce(makeTask());
    taskGroupMapper.findById.mockResolvedValueOnce(makeGroup());
    taskStepMapper.findById.mockResolvedValueOnce(
      makeStep({ tts_audio_stale: true, tts_audio_asset_id: 'ast_old00001' }),
    );
    sharedTtsService.requestManualSynthesis.mockResolvedValueOnce({
      mode: 'CACHE_HIT',
      assetId: 'ast_new00001',
      jobId: 'job_hit00001',
      contentHash: 'b'.repeat(64),
      voiceCode: 'ZH_FEMALE_STANDARD',
      audioDurationMs: 3100,
    });

    const result = await service.requestTaskStepAudio({
      accountId: 'cre000000001',
      taskId: 'tsk000000001',
      stepId: 'stp000000001',
      voiceCode: 'ZH_FEMALE_STANDARD',
    });

    expect(sharedTtsService.requestManualSynthesis).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceModule: TTS_SOURCE_MODULE_M1,
        sourceObjectId: 'stp000000001',
        currentBoundAssetId: 'ast_old00001',
        locale: 'zh-CN',
      }),
    );
    expect(taskStepMapper.bindReadyAsset).toHaveBeenCalledWith(
      'stp000000001',
      'ast_new00001',
      { clearStale: true },
    );
    expect(result).toEqual({
      mode: 'CACHE_HIT',
      taskId: 'tsk000000001',
      stepId: 'stp000000001',
      ttsStatus: 'READY',
      assetId: 'ast_new00001',
      jobId: 'job_hit00001',
      voiceCode: 'ZH_FEMALE_STANDARD',
      audioDurationMs: 3100,
      hasAudio: true,
    });
  });

  it('sets pending job without clearing old audio on SYNTHESIZING', async () => {
    const { service, taskMapper, taskGroupMapper, taskStepMapper, sharedTtsService } =
      setup();

    taskMapper.findById.mockResolvedValueOnce(makeTask());
    taskGroupMapper.findById.mockResolvedValueOnce(makeGroup());
    taskStepMapper.findById.mockResolvedValueOnce(
      makeStep({ tts_audio_asset_id: 'ast_old00001', tts_status: 'READY' }),
    );
    const expiresAt = new Date(NOW.getTime() + 180_000);
    sharedTtsService.requestManualSynthesis.mockResolvedValueOnce({
      mode: 'SYNTHESIZING',
      assetId: 'ast_new00001',
      jobId: 'job_syn00001',
      contentHash: 'c'.repeat(64),
      voiceCode: 'ZH_FEMALE_STANDARD',
      providerModel: 'qwen-audio-3.1-tts-flash',
      providerVoice: 'longanhuan_v3.1',
      expiresAt,
    });

    const result = await service.requestTaskStepAudio({
      accountId: 'cre000000001',
      taskId: 'tsk000000001',
      stepId: 'stp000000001',
    });

    expect(taskStepMapper.setPendingJob).toHaveBeenCalledWith(
      'stp000000001',
      'job_syn00001',
    );
    expect(result).toEqual({
      mode: 'SYNTHESIZING',
      taskId: 'tsk000000001',
      stepId: 'stp000000001',
      ttsStatus: 'GENERATING',
      assetId: 'ast_new00001',
      jobId: 'job_syn00001',
      voiceCode: 'ZH_FEMALE_STANDARD',
      expiresAt,
      hasAudio: true,
    });
  });

  it('rejects concurrent request with 409 TTS_GENERATION_IN_PROGRESS when pending job is active', async () => {
    const { service, taskMapper, taskGroupMapper, taskStepMapper, sharedTtsService } =
      setup();

    taskMapper.findById.mockResolvedValueOnce(makeTask());
    taskGroupMapper.findById.mockResolvedValueOnce(makeGroup());
    taskStepMapper.findById.mockResolvedValueOnce(
      makeStep({ tts_status: 'GENERATING', tts_pending_job_id: 'job_active01' }),
    );
    sharedTtsService.reclaimExpiredJob.mockResolvedValueOnce({
      reclaimed: false,
      job: null,
    });

    await expect(
      service.requestTaskStepAudio({
        accountId: 'cre000000001',
        taskId: 'tsk000000001',
        stepId: 'stp000000001',
      }),
    ).rejects.toMatchObject<Partial<ApiError>>({
      statusCode: 409,
      errorCode: 'TTS_GENERATION_IN_PROGRESS',
    });
    expect(sharedTtsService.requestManualSynthesis).not.toHaveBeenCalled();
  });

  it('enforces playback permissions and handles missing audio gracefully', async () => {
    const {
      service,
      taskMapper,
      taskGroupMapper,
      taskStepMapper,
      subscriptionMapper,
      ttsAudioAssetMapper,
      sharedTtsService,
    } = setup();

    // Stranger denied
    taskMapper.findById.mockResolvedValueOnce(makeTask());
    taskGroupMapper.findById.mockResolvedValueOnce(makeGroup());
    subscriptionMapper.findByAccountAndGroup.mockResolvedValueOnce(null);
    await expect(
      service.getTaskStepPlaybackUrl('stranger0001', 'tsk000000001', 'stp000000001'),
    ).rejects.toMatchObject<Partial<ApiError>>({
      statusCode: 403,
      errorCode: 'FORBIDDEN',
    });

    // Unsupported sub-category rejected with 400 TTS_UNSUPPORTED_SUBCATEGORY
    taskMapper.findById.mockResolvedValueOnce(makeTask());
    taskGroupMapper.findById.mockResolvedValueOnce(
      makeGroup({ sub_category: 'MATH_DRILL' }),
    );
    await expect(
      service.getTaskStepPlaybackUrl('cre000000001', 'tsk000000001', 'stp000000001'),
    ).rejects.toMatchObject<Partial<ApiError>>({
      statusCode: 400,
      errorCode: 'TTS_UNSUPPORTED_SUBCATEGORY',
    });

    // Active subscriber with no audio returns null url (allows skipping audio)
    taskMapper.findById.mockResolvedValueOnce(makeTask());
    taskGroupMapper.findById.mockResolvedValueOnce(makeGroup());
    subscriptionMapper.findByAccountAndGroup.mockResolvedValueOnce({
      status: 'SUBSCRIBED',
    } as SubscriptionRow);
    taskStepMapper.findById.mockResolvedValueOnce(makeStep({ tts_audio_asset_id: null }));
    await expect(
      service.getTaskStepPlaybackUrl('sub000000001', 'tsk000000001', 'stp000000001'),
    ).resolves.toEqual({
      status: 'NONE',
      audioUrl: null,
      durationMs: null,
      voiceCode: null,
    });

    // Creator with bound READY asset gets signed URL
    taskMapper.findById.mockResolvedValueOnce(makeTask());
    taskGroupMapper.findById.mockResolvedValueOnce(makeGroup());
    taskStepMapper.findById.mockResolvedValueOnce(
      makeStep({ tts_audio_asset_id: 'ast000000001', tts_status: 'READY' }),
    );
    ttsAudioAssetMapper.findById.mockResolvedValueOnce(makeAsset());
    const playback = await service.getTaskStepPlaybackUrl(
      'cre000000001',
      'tsk000000001',
      'stp000000001',
    );
    expect(sharedTtsService.issuePlaybackUrl).toHaveBeenCalledWith('ast000000001');
    expect(playback).toEqual({
      status: 'READY',
      audioUrl: 'https://signed.example/audio.mp3',
      durationMs: 4200,
      voiceCode: 'ZH_FEMALE_STANDARD',
    });
  });

  it('completion hook executes CAS updates and silently tolerates 0 affected rows', async () => {
    const { service, taskStepMapper } = setup();
    const hook = service.createCompletionHook();
    const tx = { query: jest.fn() } as unknown as DbClient;
    const job = makeJob();
    const asset = makeAsset();

    taskStepMapper.completePendingJobCas.mockResolvedValueOnce(null);
    await expect(
      hook.onSucceeded(tx, {
        job,
        asset,
        sourceModule: TTS_SOURCE_MODULE_M1,
        sourceObjectId: 'stp_deleted1',
        audioKey: asset.audio_key ?? 'key',
        audioDurationMs: 4200,
      }),
    ).resolves.toBeUndefined();
    expect(taskStepMapper.completePendingJobCas).toHaveBeenCalledWith(
      'stp_deleted1',
      job.id,
      asset.id,
      tx,
    );

    taskStepMapper.clearPendingJobOnFailure.mockResolvedValueOnce(null);
    await expect(
      hook.onFailed(tx, {
        job,
        assetId: asset.id,
        sourceModule: TTS_SOURCE_MODULE_M1,
        sourceObjectId: 'stp_deleted1',
        errorCode: 'TTS_SYNTH_ERROR',
      }),
    ).resolves.toBeUndefined();
    expect(taskStepMapper.clearPendingJobOnFailure).toHaveBeenCalledWith(
      'stp_deleted1',
      job.id,
      tx,
    );
  });
});
