/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError } from '@topeetop/shared-core';
import type { CapabilityHandler } from '../../src/modules/grading/CapabilityRegistry.js';
import type { DbClient } from '../../src/db/BaseMapper.js';
import type { AttemptCompletedHookParams } from '../../src/modules/grading/GradingOrchestratorService.js';
import type { AdvanceTaskProgressResult } from '../../src/modules/study/TaskProgressService.js';
import type {
  DailyStudyStatRow,
  SubscriptionRow,
  TaskGroupRow,
  TaskProgressRow,
  TaskRow,
  TaskStepRow,
  UserProfileRow,
} from '../../src/types/index.js';

const mockExecuteQuery = jest.fn<Promise<unknown[]>, [string, unknown[]?]>();
const mockExecuteTx = jest.fn();
const mockClose = jest.fn<Promise<void>, []>(async () => undefined);

jest.mock('@topeetop/shared-core', () => {
  const actual = jest.requireActual<typeof import('@topeetop/shared-core')>(
    '@topeetop/shared-core',
  );
  return {
    ...actual,
    DatabaseService: jest.fn().mockImplementation(() => ({
      executeQuery: mockExecuteQuery,
      executeTx: mockExecuteTx,
      close: mockClose,
    })),
  };
});

import {
  createAttemptCompletedHook,
  createVipaaRuntime,
} from '../../src/modules/workflows/VipaaRuntime.js';

const NOW = new Date('2026-12-27T04:00:00.000Z');

function createTaskRow(overrides: Partial<TaskRow> = {}): TaskRow {
  return {
    id: 'task00000001',
    task_group_id: 'grp000000001',
    sort_order: 1,
    title: 'Unit 1 Recite',
    estimated_duration_sec: 120,
    status: 'ACTIVE',
    content_dedupe_hash: null,
    removed_at: null,
    created_at: NOW,
    updated_at: NOW,
    ...overrides,
  };
}

function createTaskGroupRow(overrides: Partial<TaskGroupRow> = {}): TaskGroupRow {
  return {
    id: 'grp000000001',
    creator_account_id: 'owner0000001',
    title: 'Chinese Poems',
    category: 'SPACED_REPETITION',
    sub_category: null,
    subject: null,
    group_type: null,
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

function createSubscriptionRow(
  overrides: Partial<SubscriptionRow> = {},
): SubscriptionRow {
  return {
    id: 'sub000000001',
    account_id: 'subsc0000001',
    task_group_id: 'grp000000001',
    source_code_id: null,
    status: 'SUBSCRIBED',
    is_pinned: false,
    pinned_at: null,
    last_viewed_new_at: null,
    created_at: NOW,
    updated_at: NOW,
    ...overrides,
  };
}

function createTaskStepRow(overrides: Partial<TaskStepRow> = {}): TaskStepRow {
  return {
    id: 'step00000001',
    task_id: 'task00000001',
    step_order: 1,
    step_role: 'EXAM',
    capability_key: 'voice_recite',
    payload: {
      expected_text: 'Jing ye si',
      language: 'zh-CN',
    },
    tts_audio_key: null,
    tts_text_hash: null,
    tts_audio_asset_id: null,
    tts_pending_job_id: null,
    tts_audio_stale: false,
    tts_status: 'READY',
    tts_retry_hour: null,
    tts_retry_count: 0,
    created_at: NOW,
    updated_at: NOW,
    ...overrides,
  };
}

function createUserProfileRow(
  overrides: Partial<UserProfileRow> = {},
): UserProfileRow {
  return {
    account_id: 'owner0000001',
    account_status: 'ACTIVE',
    nickname: null,
    avatar_key: null,
    bio: null,
    gender: null,
    locale: 'zh-CN',
    daily_new_limit: 2,
    daily_review_limit: 5,
    fuzzy_pinyin_enabled: false,
    is_creator_whitelisted: false,
    is_permanent_root_admin: false,
    created_at: NOW,
    updated_at: NOW,
    ...overrides,
  };
}

function createStubHandler(key: CapabilityHandler['key']): CapabilityHandler {
  return {
    key,
    quotaResource: 'VOICE_SECONDS',
    validateStepPayload: (payload) => payload,
    evaluate: async () => ({
      outcome: 'GRADED',
      score: 1,
      passed: true,
      hasMistakes: false,
      rawResult: {},
      consumptionAmount: 10,
      audioDurationSec: 10,
      estimatedCostFen: 1,
      wrongItems: [],
    }),
  };
}

describe('createVipaaRuntime helpers', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('registers provided capabilityHandlers on capabilityRegistry', () => {
    const handler = createStubHandler('voice_recite');
    const runtime = createVipaaRuntime({
      dbUrl: 'postgres://mock/vipaa',
      capabilityHandlers: [handler],
    });

    expect(runtime.capabilityRegistry.has('voice_recite')).toBe(true);
    expect(runtime.capabilityRegistry.get('voice_recite')).toBe(handler);
    expect(runtime.capabilityRegistry.listKeys()).toEqual(['voice_recite']);
  });

  it('exposes sharedTtsService, taskAudioService, and worker completion/failure helpers', async () => {
    const runtime = createVipaaRuntime({ dbUrl: 'postgres://mock/vipaa' });
    expect(runtime.sharedTtsService).toBeDefined();
    expect(runtime.taskAudioService).toBeDefined();
    expect(typeof runtime.completeSharedTtsJob).toBe('function');
    expect(typeof runtime.failSharedTtsJob).toBe('function');

    const txClient = { query: jest.fn().mockResolvedValue({ rows: [] }) };
    mockExecuteTx.mockImplementationOnce(async (cb: (client: typeof txClient) => Promise<unknown>) =>
      cb(txClient),
    );
    await expect(
      runtime.failSharedTtsJob({ jobId: 'job_missing1', errorCode: 'TTS_ERROR' }),
    ).rejects.toMatchObject({
      statusCode: 404,
      errorCode: 'TTS_JOB_NOT_FOUND',
    });
  });

  it('cleanupExpiredIdempotency delegates to deleteExpired with default and custom limits', async () => {
    const runtime = createVipaaRuntime({ dbUrl: 'postgres://mock/vipaa' });
    mockExecuteQuery.mockResolvedValueOnce([{ '?column?': 1 }, { '?column?': 1 }]);

    const deletedDefault = await runtime.cleanupExpiredIdempotency();
    expect(deletedDefault).toBe(2);
    expect(mockExecuteQuery).toHaveBeenNthCalledWith(
      1,
      expect.stringContaining('DELETE FROM vipaa.grading_idempotency_records'),
      [500],
    );

    mockExecuteQuery.mockResolvedValueOnce([]);
    const deletedCustom = await runtime.cleanupExpiredIdempotency(25);
    expect(deletedCustom).toBe(0);
    expect(mockExecuteQuery).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining('DELETE FROM vipaa.grading_idempotency_records'),
      [25],
    );
  });

  it('claimDeferredTtsSteps delegates to TaskStepMapper with default and custom limits', async () => {
    const runtime = createVipaaRuntime({ dbUrl: 'postgres://mock/vipaa' });
    const step = createTaskStepRow({ tts_status: 'PENDING' });
    mockExecuteQuery.mockResolvedValueOnce([step]);

    const claimedDefault = await runtime.claimDeferredTtsSteps();
    expect(claimedDefault).toEqual([step]);
    expect(mockExecuteQuery).toHaveBeenNthCalledWith(
      1,
      expect.stringContaining('DEFERRED_TOMORROW'),
      [50],
    );

    mockExecuteQuery.mockResolvedValueOnce([]);
    const claimedCustom = await runtime.claimDeferredTtsSteps(10);
    expect(claimedCustom).toEqual([]);
    expect(mockExecuteQuery).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining('DEFERRED_TOMORROW'),
      [10],
    );
  });

  describe('loadGradingStepContext', () => {
    it('returns grading context for task group creator without querying subscriptions', async () => {
      const runtime = createVipaaRuntime({ dbUrl: 'postgres://mock/vipaa' });
      const task = createTaskRow();
      const group = createTaskGroupRow();
      const step = createTaskStepRow();
      const profile = createUserProfileRow();

      mockExecuteQuery
        .mockResolvedValueOnce([task])
        .mockResolvedValueOnce([group])
        .mockResolvedValueOnce([step])
        .mockResolvedValueOnce([profile]);

      const context = await runtime.loadGradingStepContext({
        accountId: 'owner0000001',
        taskId: task.id,
        stepId: step.id,
      });

      expect(context).toEqual({
        taskGroupId: group.id,
        taskId: task.id,
        stepId: step.id,
        stepPayload: step.payload,
        taskContentSnapshot: {
          title: task.title,
          expected_text: 'Jing ye si',
          language: 'zh-CN',
        },
        fuzzyPinyinEnabled: false,
      });
      expect(mockExecuteQuery).toHaveBeenCalledTimes(4);
    });

    it('returns grading context for an active subscriber', async () => {
      const runtime = createVipaaRuntime({ dbUrl: 'postgres://mock/vipaa' });
      const task = createTaskRow();
      const group = createTaskGroupRow();
      const subscription = createSubscriptionRow({ status: 'SUBSCRIBED' });
      const step = createTaskStepRow();
      const profile = createUserProfileRow({ account_id: 'subsc0000001' });

      mockExecuteQuery
        .mockResolvedValueOnce([task])
        .mockResolvedValueOnce([group])
        .mockResolvedValueOnce([subscription])
        .mockResolvedValueOnce([step])
        .mockResolvedValueOnce([profile]);

      const context = await runtime.loadGradingStepContext({
        accountId: 'subsc0000001',
        taskId: task.id,
        stepId: step.id,
      });

      expect(context.taskGroupId).toBe(group.id);
      expect(context.taskId).toBe(task.id);
      expect(context.stepId).toBe(step.id);
      expect(context.stepPayload).toEqual(step.payload);
      expect(context.taskContentSnapshot).toEqual({
        title: task.title,
        expected_text: 'Jing ye si',
        language: 'zh-CN',
      });
      expect(context.fuzzyPinyinEnabled).toBe(false);
      expect(mockExecuteQuery).toHaveBeenCalledTimes(5);
    });

    it('reads fuzzy_pinyin_enabled from the account profile into grading context', async () => {
      const runtime = createVipaaRuntime({ dbUrl: 'postgres://mock/vipaa' });
      const task = createTaskRow();
      const group = createTaskGroupRow();
      const step = createTaskStepRow();
      const profile = createUserProfileRow({ fuzzy_pinyin_enabled: true });

      mockExecuteQuery
        .mockResolvedValueOnce([task])
        .mockResolvedValueOnce([group])
        .mockResolvedValueOnce([step])
        .mockResolvedValueOnce([profile]);

      const context = await runtime.loadGradingStepContext({
        accountId: 'owner0000001',
        taskId: task.id,
        stepId: step.id,
      });

      expect(context.fuzzyPinyinEnabled).toBe(true);
      expect(mockExecuteQuery).toHaveBeenNthCalledWith(
        4,
        expect.stringContaining('FROM vipaa.user_profiles'),
        ['owner0000001'],
      );
    });

    it('throws 404 TASK_NOT_FOUND when task does not exist', async () => {
      const runtime = createVipaaRuntime({ dbUrl: 'postgres://mock/vipaa' });
      mockExecuteQuery.mockResolvedValueOnce([]);

      await expect(
        runtime.loadGradingStepContext({
          accountId: 'owner0000001',
          taskId: 'missing00001',
          stepId: 'step00000001',
        }),
      ).rejects.toMatchObject({
        statusCode: 404,
        errorCode: 'TASK_NOT_FOUND',
      } as Partial<ApiError>);
    });

    it('throws 403 FORBIDDEN when account is neither creator nor active subscriber', async () => {
      const runtime = createVipaaRuntime({ dbUrl: 'postgres://mock/vipaa' });
      const task = createTaskRow();
      const group = createTaskGroupRow();

      mockExecuteQuery
        .mockResolvedValueOnce([task])
        .mockResolvedValueOnce([group])
        .mockResolvedValueOnce([]);

      await expect(
        runtime.loadGradingStepContext({
          accountId: 'stranger0001',
          taskId: task.id,
          stepId: 'step00000001',
        }),
      ).rejects.toMatchObject({
        statusCode: 403,
        errorCode: 'FORBIDDEN',
      } as Partial<ApiError>);
    });

    it('throws 403 FORBIDDEN when subscription exists but is UNSUBSCRIBED', async () => {
      const runtime = createVipaaRuntime({ dbUrl: 'postgres://mock/vipaa' });
      const task = createTaskRow();
      const group = createTaskGroupRow();
      const subscription = createSubscriptionRow({ status: 'UNSUBSCRIBED' });

      mockExecuteQuery
        .mockResolvedValueOnce([task])
        .mockResolvedValueOnce([group])
        .mockResolvedValueOnce([subscription]);

      await expect(
        runtime.loadGradingStepContext({
          accountId: 'subsc0000001',
          taskId: task.id,
          stepId: 'step00000001',
        }),
      ).rejects.toMatchObject({
        statusCode: 403,
        errorCode: 'FORBIDDEN',
      } as Partial<ApiError>);
    });

    it('throws 404 TASK_STEP_NOT_FOUND when step does not belong to the task', async () => {
      const runtime = createVipaaRuntime({ dbUrl: 'postgres://mock/vipaa' });
      const task = createTaskRow();
      const group = createTaskGroupRow();
      const mismatchedStep = createTaskStepRow({ task_id: 'otherTask001' });

      mockExecuteQuery
        .mockResolvedValueOnce([task])
        .mockResolvedValueOnce([group])
        .mockResolvedValueOnce([mismatchedStep]);

      await expect(
        runtime.loadGradingStepContext({
          accountId: 'owner0000001',
          taskId: task.id,
          stepId: mismatchedStep.id,
        }),
      ).rejects.toMatchObject({
        statusCode: 404,
        errorCode: 'TASK_STEP_NOT_FOUND',
      } as Partial<ApiError>);
    });
  });

  describe('loadStudyTaskDetail', () => {
    it('returns task detail for task group creator without querying subscriptions', async () => {
      const runtime = createVipaaRuntime({ dbUrl: 'postgres://mock/vipaa' });
      const task = createTaskRow({ title: 'Wang Lu Shan Pu Bu' });
      const group = createTaskGroupRow({
        title: 'Primary school poems',
        category: 'SPACED_REPETITION',
      });
      const step = createTaskStepRow({
        step_order: 1,
        capability_key: 'voice_recite',
        payload: {
          reference_text: 'Zhao xiang lu sheng zi yan',
          language: 'zh-CN',
        },
      });

      mockExecuteQuery
        .mockResolvedValueOnce([task])
        .mockResolvedValueOnce([group])
        .mockResolvedValueOnce([step]);

      const detail = await runtime.loadStudyTaskDetail({
        accountId: 'owner0000001',
        taskId: task.id,
      });

      expect(detail).toEqual({
        taskId: task.id,
        taskGroupId: group.id,
        taskGroupTitle: 'Primary school poems',
        taskTitle: 'Wang Lu Shan Pu Bu',
        category: 'SPACED_REPETITION',
        capabilityKey: 'voice_recite',
        stepId: step.id,
        stepOrder: 1,
        promptText: 'Zhao xiang lu sheng zi yan',
      });
      expect(mockExecuteQuery).toHaveBeenCalledTimes(3);
      expect(mockExecuteQuery).toHaveBeenNthCalledWith(
        3,
        expect.stringContaining('FROM vipaa.task_steps'),
        [[task.id]],
      );
    });

    it('returns task detail for an active subscriber', async () => {
      const runtime = createVipaaRuntime({ dbUrl: 'postgres://mock/vipaa' });
      const task = createTaskRow();
      const group = createTaskGroupRow();
      const subscription = createSubscriptionRow({ status: 'SUBSCRIBED' });
      const step = createTaskStepRow();

      mockExecuteQuery
        .mockResolvedValueOnce([task])
        .mockResolvedValueOnce([group])
        .mockResolvedValueOnce([subscription])
        .mockResolvedValueOnce([step]);

      const detail = await runtime.loadStudyTaskDetail({
        accountId: 'subsc0000001',
        taskId: task.id,
      });

      expect(detail.taskId).toBe(task.id);
      expect(detail.taskGroupId).toBe(group.id);
      expect(detail.stepId).toBe(step.id);
      expect(mockExecuteQuery).toHaveBeenCalledTimes(4);
    });

    it('throws 403 FORBIDDEN when account is neither creator nor subscriber', async () => {
      const runtime = createVipaaRuntime({ dbUrl: 'postgres://mock/vipaa' });
      const task = createTaskRow();
      const group = createTaskGroupRow();

      mockExecuteQuery
        .mockResolvedValueOnce([task])
        .mockResolvedValueOnce([group])
        .mockResolvedValueOnce([]);

      await expect(
        runtime.loadStudyTaskDetail({
          accountId: 'stranger0001',
          taskId: task.id,
        }),
      ).rejects.toMatchObject({
        statusCode: 403,
        errorCode: 'FORBIDDEN',
      } as Partial<ApiError>);
      expect(mockExecuteQuery).toHaveBeenCalledTimes(3);
    });

    it('throws 403 FORBIDDEN when subscription exists but is UNSUBSCRIBED', async () => {
      const runtime = createVipaaRuntime({ dbUrl: 'postgres://mock/vipaa' });
      const task = createTaskRow();
      const group = createTaskGroupRow();
      const subscription = createSubscriptionRow({ status: 'UNSUBSCRIBED' });

      mockExecuteQuery
        .mockResolvedValueOnce([task])
        .mockResolvedValueOnce([group])
        .mockResolvedValueOnce([subscription]);

      await expect(
        runtime.loadStudyTaskDetail({
          accountId: 'subsc0000001',
          taskId: task.id,
        }),
      ).rejects.toMatchObject({
        statusCode: 403,
        errorCode: 'FORBIDDEN',
      } as Partial<ApiError>);
    });

    it('throws 404 TASK_NOT_FOUND when task does not exist', async () => {
      const runtime = createVipaaRuntime({ dbUrl: 'postgres://mock/vipaa' });
      mockExecuteQuery.mockResolvedValueOnce([]);

      await expect(
        runtime.loadStudyTaskDetail({
          accountId: 'owner0000001',
          taskId: 'missing00001',
        }),
      ).rejects.toMatchObject({
        statusCode: 404,
        errorCode: 'TASK_NOT_FOUND',
      } as Partial<ApiError>);
      expect(mockExecuteQuery).toHaveBeenCalledTimes(1);
    });

    it('throws 404 TASK_NOT_FOUND when task status is not ACTIVE', async () => {
      const runtime = createVipaaRuntime({ dbUrl: 'postgres://mock/vipaa' });
      const removedTask = createTaskRow({ status: 'REMOVED' });
      mockExecuteQuery.mockResolvedValueOnce([removedTask]);

      await expect(
        runtime.loadStudyTaskDetail({
          accountId: 'owner0000001',
          taskId: removedTask.id,
        }),
      ).rejects.toMatchObject({
        statusCode: 404,
        errorCode: 'TASK_NOT_FOUND',
      } as Partial<ApiError>);
      expect(mockExecuteQuery).toHaveBeenCalledTimes(1);
    });

    it('throws 404 TASK_GROUP_NOT_FOUND when task group does not exist', async () => {
      const runtime = createVipaaRuntime({ dbUrl: 'postgres://mock/vipaa' });
      const task = createTaskRow();
      mockExecuteQuery.mockResolvedValueOnce([task]).mockResolvedValueOnce([]);

      await expect(
        runtime.loadStudyTaskDetail({
          accountId: 'owner0000001',
          taskId: task.id,
        }),
      ).rejects.toMatchObject({
        statusCode: 404,
        errorCode: 'TASK_GROUP_NOT_FOUND',
      } as Partial<ApiError>);
      expect(mockExecuteQuery).toHaveBeenCalledTimes(2);
    });

    it('throws 404 TASK_STEP_NOT_FOUND when task has no steps', async () => {
      const runtime = createVipaaRuntime({ dbUrl: 'postgres://mock/vipaa' });
      const task = createTaskRow();
      const group = createTaskGroupRow();
      mockExecuteQuery
        .mockResolvedValueOnce([task])
        .mockResolvedValueOnce([group])
        .mockResolvedValueOnce([]);

      await expect(
        runtime.loadStudyTaskDetail({
          accountId: 'owner0000001',
          taskId: task.id,
        }),
      ).rejects.toMatchObject({
        statusCode: 404,
        errorCode: 'TASK_STEP_NOT_FOUND',
      } as Partial<ApiError>);
      expect(mockExecuteQuery).toHaveBeenCalledTimes(3);
    });

    it('prefers payload.prompt over payload.reference_text and omits answer fields', async () => {
      const runtime = createVipaaRuntime({ dbUrl: 'postgres://mock/vipaa' });
      const task = createTaskRow();
      const group = createTaskGroupRow();
      const step = createTaskStepRow({
        capability_key: 'vision_blanks',
        payload: {
          prompt: 'Fill in the blanks',
          reference_text: 'Reference text',
          blanks: ['correct answer'],
          expected_answers: ['correct answer'],
        },
      });

      mockExecuteQuery
        .mockResolvedValueOnce([task])
        .mockResolvedValueOnce([group])
        .mockResolvedValueOnce([step]);

      const detail = await runtime.loadStudyTaskDetail({
        accountId: 'owner0000001',
        taskId: task.id,
      });

      expect(detail.promptText).toBe('Fill in the blanks');
      expect(detail).not.toHaveProperty('payload');
      expect(detail).not.toHaveProperty('blanks');
      expect(detail).not.toHaveProperty('expected_answers');
      expect(JSON.stringify(detail)).not.toContain('correct answer');
      expect(JSON.stringify(detail)).not.toContain('expected_answers');
    });

    it('falls back to payload.reference_text when payload.prompt is empty', async () => {
      const runtime = createVipaaRuntime({ dbUrl: 'postgres://mock/vipaa' });
      const task = createTaskRow({ title: 'Fallback Title' });
      const group = createTaskGroupRow();
      const step = createTaskStepRow({
        payload: { prompt: '   ', reference_text: 'Reference text' },
      });

      mockExecuteQuery
        .mockResolvedValueOnce([task])
        .mockResolvedValueOnce([group])
        .mockResolvedValueOnce([step]);

      const detail = await runtime.loadStudyTaskDetail({
        accountId: 'owner0000001',
        taskId: task.id,
      });

      expect(detail.promptText).toBe('Reference text');
    });

    it('falls back to task title when payload has no usable prompt text', async () => {
      const runtime = createVipaaRuntime({ dbUrl: 'postgres://mock/vipaa' });
      const task = createTaskRow({ title: 'Fallback Title' });
      const group = createTaskGroupRow();
      const step = createTaskStepRow({
        payload: { prompt: 42, reference_text: '' },
      });

      mockExecuteQuery
        .mockResolvedValueOnce([task])
        .mockResolvedValueOnce([group])
        .mockResolvedValueOnce([step]);

      const detail = await runtime.loadStudyTaskDetail({
        accountId: 'owner0000001',
        taskId: task.id,
      });

      expect(detail.promptText).toBe('Fallback Title');
    });

    it('returns the first step returned by listByTaskIds ordered by step_order', async () => {
      const runtime = createVipaaRuntime({ dbUrl: 'postgres://mock/vipaa' });
      const task = createTaskRow();
      const group = createTaskGroupRow();
      const firstStep = createTaskStepRow({
        id: 'step00000001',
        step_order: 1,
        payload: { prompt: 'First prompt' },
      });
      const secondStep = createTaskStepRow({
        id: 'step00000002',
        step_order: 2,
        payload: { prompt: 'Second prompt' },
      });

      mockExecuteQuery
        .mockResolvedValueOnce([task])
        .mockResolvedValueOnce([group])
        .mockResolvedValueOnce([firstStep, secondStep]);

      const detail = await runtime.loadStudyTaskDetail({
        accountId: 'owner0000001',
        taskId: task.id,
      });

      expect(detail.stepId).toBe(firstStep.id);
      expect(detail.stepOrder).toBe(1);
      expect(detail.promptText).toBe('First prompt');
    });

    it('returns detail even when task group status is TAKEDOWN', async () => {
      const runtime = createVipaaRuntime({ dbUrl: 'postgres://mock/vipaa' });
      const task = createTaskRow();
      const group = createTaskGroupRow({ status: 'TAKEDOWN' });
      const subscription = createSubscriptionRow({ status: 'SUBSCRIBED' });
      const step = createTaskStepRow();

      mockExecuteQuery
        .mockResolvedValueOnce([task])
        .mockResolvedValueOnce([group])
        .mockResolvedValueOnce([subscription])
        .mockResolvedValueOnce([step]);

      const detail = await runtime.loadStudyTaskDetail({
        accountId: 'subsc0000001',
        taskId: task.id,
      });

      expect(detail.taskGroupId).toBe(group.id);
      expect(detail.stepId).toBe(step.id);
    });
  });

  describe('getUserProfile and updateUserProfile', () => {
    it('getUserProfile returns existing profile row without inserting', async () => {
      const runtime = createVipaaRuntime({ dbUrl: 'postgres://mock/vipaa' });
      const profile = {
        account_id: 'acc000000001',
        account_status: 'ACTIVE',
        nickname: 'Alice',
        avatar_key: null,
        bio: null,
        gender: null,
        locale: 'zh-CN',
        daily_new_limit: 2,
        daily_review_limit: 5,
        fuzzy_pinyin_enabled: false,
        is_creator_whitelisted: false,
        is_permanent_root_admin: false,
        created_at: NOW,
        updated_at: NOW,
      };
      mockExecuteQuery.mockResolvedValueOnce([profile]);
      expect(await runtime.getUserProfile('acc000000001')).toEqual(profile);
      expect(mockExecuteQuery).toHaveBeenCalledTimes(1);
      expect(mockExecuteQuery).toHaveBeenCalledWith(
        expect.stringContaining('FROM vipaa.user_profiles'),
        ['acc000000001'],
      );
    });

    it('getUserProfile lazily creates default profile row for first-time tauth account', async () => {
      const runtime = createVipaaRuntime({ dbUrl: 'postgres://mock/vipaa' });
      const created = {
        account_id: 'newuser00001',
        account_status: 'ACTIVE',
        nickname: null,
        avatar_key: null,
        bio: null,
        gender: null,
        locale: 'zh-CN',
        daily_new_limit: 2,
        daily_review_limit: 5,
        fuzzy_pinyin_enabled: false,
        is_creator_whitelisted: false,
        is_permanent_root_admin: false,
        created_at: NOW,
        updated_at: NOW,
      };
      mockExecuteQuery
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([created]);

      expect(await runtime.getUserProfile('newuser00001')).toEqual(created);
      expect(mockExecuteQuery).toHaveBeenCalledTimes(2);
      expect(mockExecuteQuery).toHaveBeenNthCalledWith(
        1,
        expect.stringContaining('FROM vipaa.user_profiles'),
        ['newuser00001'],
      );
      expect(mockExecuteQuery).toHaveBeenNthCalledWith(
        2,
        expect.stringContaining('ON CONFLICT (account_id) DO NOTHING'),
        ['newuser00001'],
      );
    });

    it('getUserProfile re-reads profile on concurrent insert conflict', async () => {
      const runtime = createVipaaRuntime({ dbUrl: 'postgres://mock/vipaa' });
      const concurrentRow = {
        account_id: 'raceusr00001',
        account_status: 'ACTIVE',
        nickname: null,
        avatar_key: null,
        bio: null,
        gender: null,
        locale: 'zh-CN',
        daily_new_limit: 2,
        daily_review_limit: 5,
        fuzzy_pinyin_enabled: false,
        is_creator_whitelisted: false,
        is_permanent_root_admin: false,
        created_at: NOW,
        updated_at: NOW,
      };
      mockExecuteQuery
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([concurrentRow]);

      expect(await runtime.getUserProfile('raceusr00001')).toEqual(concurrentRow);
      expect(mockExecuteQuery).toHaveBeenCalledTimes(3);
      expect(mockExecuteQuery).toHaveBeenNthCalledWith(
        3,
        expect.stringContaining('FROM vipaa.user_profiles'),
        ['raceusr00001'],
      );
    });

    it('updateUserProfile ensures profile exists before updating', async () => {
      const runtime = createVipaaRuntime({ dbUrl: 'postgres://mock/vipaa' });
      const created = {
        account_id: 'newuser00002',
        account_status: 'ACTIVE',
        nickname: null,
        avatar_key: null,
        bio: null,
        gender: null,
        locale: 'zh-CN',
        daily_new_limit: 2,
        daily_review_limit: 5,
        fuzzy_pinyin_enabled: false,
        is_creator_whitelisted: false,
        is_permanent_root_admin: false,
        created_at: NOW,
        updated_at: NOW,
      };
      const updated = {
        ...created,
        nickname: 'Bob',
        bio: 'Hello',
        locale: 'en-US',
      };
      mockExecuteQuery
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([created])
        .mockResolvedValueOnce([updated]);

      const result = await runtime.updateUserProfile('newuser00002', {
        nickname: 'Bob',
        bio: 'Hello',
        locale: 'en-US',
      });
      expect(result).toEqual(updated);
      expect(mockExecuteQuery).toHaveBeenCalledTimes(3);
      expect(mockExecuteQuery).toHaveBeenNthCalledWith(
        1,
        expect.stringContaining('FROM vipaa.user_profiles'),
        ['newuser00002'],
      );
      expect(mockExecuteQuery).toHaveBeenNthCalledWith(
        2,
        expect.stringContaining('ON CONFLICT (account_id) DO NOTHING'),
        ['newuser00002'],
      );
      expect(mockExecuteQuery).toHaveBeenNthCalledWith(
        3,
        expect.stringContaining('UPDATE vipaa.user_profiles'),
        ['newuser00002', 'Bob', 'Hello', 'en-US'],
      );
    });
  });
});

function createDailyStudyStatRow(
  overrides: Partial<DailyStudyStatRow> = {},
): DailyStudyStatRow {
  return {
    id: 'stat00000001',
    account_id: 'learner00001',
    study_date: '2026-12-28',
    effective_study_sec: 0,
    recent_heartbeat_batches: [],
    attempt_count: 1,
    planned_completed_count: 1,
    planned_review_completed_count: 0,
    planned_new_completed_count: 1,
    extra_review_slots: 0,
    extra_new_slots: 0,
    all_planned_cleared: false,
    heatmap_level: 0,
    updated_at: NOW,
    ...overrides,
  };
}

function createAdvanceResult(
  overrides: Partial<AdvanceTaskProgressResult> = {},
): AdvanceTaskProgressResult {
  const progress: TaskProgressRow = {
    id: 'prog00000001',
    account_id: 'learner00001',
    task_group_id: 'grp000000001',
    task_id: 'task00000001',
    current_step_order: 1,
    status: 'LEARNING',
    completed_review_rounds: 0,
    next_due_date: '2026-12-29',
    first_failed_date: null,
    deferred_to_tail_date: null,
    deferred_at: null,
    created_at: NOW,
    updated_at: NOW,
  };
  return {
    progress,
    outcome: 'FIRST_LEARN_DONE',
    nextDueDate: '2026-12-29',
    nextIntervalDays: 1,
    countsTowardPlan: true,
    planBucket: 'NEW',
    canRestartReview: false,
    ...overrides,
  };
}

function createHookParams(
  overrides: Partial<AttemptCompletedHookParams> = {},
): AttemptCompletedHookParams {
  return {
    accountId: 'learner00001',
    taskGroupId: 'grp000000001',
    taskId: 'task00000001',
    stepId: 'step00000001',
    practiceMode: 'PLANNED',
    status: 'PASSED',
    passed: true,
    hasMistakes: false,
    attemptDate: '2026-12-28',
    attemptId: 'att000000001',
    ...overrides,
  };
}

describe('createAttemptCompletedHook', () => {
  const mockClient = {} as DbClient;

  it('increments attempt_count and planned_new_completed_count and marks all_planned_cleared when queue is empty', async () => {
    const taskGroupMapper = {
      findById: jest.fn(async () => createTaskGroupRow()),
    };
    const taskProgressService = {
      advance: jest.fn(async () => createAdvanceResult()),
    };
    const dailyStudyStatMapper = {
      recordAttemptCompletion: jest.fn(async () =>
        createDailyStudyStatRow({
          effective_study_sec: 120,
          all_planned_cleared: false,
        }),
      ),
    };
    const studyQueueService = {
      buildTodayQueue: jest.fn(async () => ({
        studyDate: '2026-12-28',
        reviewItems: [],
        newItems: [],
        completedCount: 1,
        totalCount: 1,
        overflowReviewCount: 0,
        canExtraBatch: false,
        allPlannedCleared: false,
        effectiveStudySec: 120,
        dailyNewLimit: 2,
        dailyReviewLimit: 5,
        extraReviewSlots: 0,
        extraNewSlots: 0,
        totalDueReviewCount: 0,
        totalUnstartedNewCount: 0,
      })),
    };

    const hook = createAttemptCompletedHook({
      taskGroupMapper,
      taskProgressService,
      dailyStudyStatMapper,
      studyQueueService,
    });

    await hook(createHookParams(), mockClient);

    expect(dailyStudyStatMapper.recordAttemptCompletion).toHaveBeenCalledTimes(2);
    expect(dailyStudyStatMapper.recordAttemptCompletion).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        id: expect.stringMatching(/^[A-Za-z0-9_-]{12}$/),
        accountId: 'learner00001',
        studyDate: '2026-12-28',
        attemptDelta: 1,
        plannedCompletedDelta: 1,
        plannedReviewCompletedDelta: 0,
        plannedNewCompletedDelta: 1,
        allPlannedCleared: false,
        heatmapLevel: 0,
      }),
      mockClient,
    );
    expect(studyQueueService.buildTodayQueue).toHaveBeenCalledWith(
      {
        accountId: 'learner00001',
        now: new Date('2026-12-28T04:00:00.000Z'),
      },
      mockClient,
    );
    expect(dailyStudyStatMapper.recordAttemptCompletion).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        id: expect.stringMatching(/^[A-Za-z0-9_-]{12}$/),
        accountId: 'learner00001',
        studyDate: '2026-12-28',
        attemptDelta: 0,
        plannedCompletedDelta: 0,
        plannedReviewCompletedDelta: 0,
        plannedNewCompletedDelta: 0,
        allPlannedCleared: true,
        heatmapLevel: 1,
      }),
      mockClient,
    );
  });

  it('increments attempt_count only for failed attempt and does not trigger all_planned_cleared', async () => {
    const taskGroupMapper = {
      findById: jest.fn(async () => createTaskGroupRow()),
    };
    const taskProgressService = {
      advance: jest.fn(async () =>
        createAdvanceResult({
          outcome: 'NOT_PASSED_RETRY',
          countsTowardPlan: false,
          planBucket: null,
        }),
      ),
    };
    const dailyStudyStatMapper = {
      recordAttemptCompletion: jest.fn(async () =>
        createDailyStudyStatRow({
          planned_completed_count: 0,
          planned_new_completed_count: 0,
        }),
      ),
    };
    const studyQueueService = {
      buildTodayQueue: jest.fn(),
    };

    const hook = createAttemptCompletedHook({
      taskGroupMapper,
      taskProgressService,
      dailyStudyStatMapper,
      studyQueueService,
    });

    await hook(
      createHookParams({ status: 'FAILED', passed: false }),
      mockClient,
    );

    expect(dailyStudyStatMapper.recordAttemptCompletion).toHaveBeenCalledTimes(1);
    expect(dailyStudyStatMapper.recordAttemptCompletion).toHaveBeenCalledWith(
      expect.objectContaining({
        accountId: 'learner00001',
        studyDate: '2026-12-28',
        attemptDelta: 1,
        plannedCompletedDelta: 0,
        plannedReviewCompletedDelta: 0,
        plannedNewCompletedDelta: 0,
        allPlannedCleared: false,
        heatmapLevel: 0,
      }),
      mockClient,
    );
    expect(studyQueueService.buildTodayQueue).not.toHaveBeenCalled();
  });

  it('increments attempt_count only for free-practice attempt not counting toward plan', async () => {
    const taskGroupMapper = {
      findById: jest.fn(async () => createTaskGroupRow()),
    };
    const taskProgressService = {
      advance: jest.fn(async () =>
        createAdvanceResult({
          outcome: 'FREE_PRACTICE_RECORDED',
          countsTowardPlan: false,
          planBucket: null,
        }),
      ),
    };
    const dailyStudyStatMapper = {
      recordAttemptCompletion: jest.fn(async () =>
        createDailyStudyStatRow({
          planned_completed_count: 0,
          planned_new_completed_count: 0,
        }),
      ),
    };
    const studyQueueService = {
      buildTodayQueue: jest.fn(),
    };

    const hook = createAttemptCompletedHook({
      taskGroupMapper,
      taskProgressService,
      dailyStudyStatMapper,
      studyQueueService,
    });

    await hook(
      createHookParams({ practiceMode: 'FREE', status: 'PASSED', passed: true }),
      mockClient,
    );

    expect(dailyStudyStatMapper.recordAttemptCompletion).toHaveBeenCalledTimes(1);
    expect(dailyStudyStatMapper.recordAttemptCompletion).toHaveBeenCalledWith(
      expect.objectContaining({
        attemptDelta: 1,
        plannedCompletedDelta: 0,
        plannedReviewCompletedDelta: 0,
        plannedNewCompletedDelta: 0,
      }),
      mockClient,
    );
    expect(studyQueueService.buildTodayQueue).not.toHaveBeenCalled();
  });

  it('increments planned_review_completed_count for passed review attempt and preserves cleared state', async () => {
    const taskGroupMapper = {
      findById: jest.fn(async () => createTaskGroupRow()),
    };
    const taskProgressService = {
      advance: jest.fn(async () =>
        createAdvanceResult({
          outcome: 'ADVANCED_NEXT_ROUND',
          countsTowardPlan: true,
          planBucket: 'REVIEW',
        }),
      ),
    };
    const dailyStudyStatMapper = {
      recordAttemptCompletion: jest.fn(async () =>
        createDailyStudyStatRow({
          planned_review_completed_count: 1,
          planned_new_completed_count: 0,
          all_planned_cleared: true,
          heatmap_level: 2,
        }),
      ),
    };
    const studyQueueService = {
      buildTodayQueue: jest.fn(),
    };

    const hook = createAttemptCompletedHook({
      taskGroupMapper,
      taskProgressService,
      dailyStudyStatMapper,
      studyQueueService,
    });

    await hook(createHookParams(), mockClient);

    expect(dailyStudyStatMapper.recordAttemptCompletion).toHaveBeenCalledTimes(1);
    expect(dailyStudyStatMapper.recordAttemptCompletion).toHaveBeenCalledWith(
      expect.objectContaining({
        attemptDelta: 1,
        plannedCompletedDelta: 1,
        plannedReviewCompletedDelta: 1,
        plannedNewCompletedDelta: 0,
        allPlannedCleared: false,
        heatmapLevel: 0,
      }),
      mockClient,
    );
    expect(studyQueueService.buildTodayQueue).not.toHaveBeenCalled();
  });

  it('does not double-increment attempt_count on manual override', async () => {
    const taskGroupMapper = {
      findById: jest.fn(async () => createTaskGroupRow()),
    };
    const taskProgressService = {
      advance: jest.fn(async () =>
        createAdvanceResult({
          outcome: 'FIRST_LEARN_DONE',
          countsTowardPlan: true,
          planBucket: 'NEW',
        }),
      ),
    };
    const dailyStudyStatMapper = {
      recordAttemptCompletion: jest.fn(async () =>
        createDailyStudyStatRow({
          effective_study_sec: 400,
          all_planned_cleared: false,
        }),
      ),
    };
    const studyQueueService = {
      buildTodayQueue: jest.fn(async () => ({
        studyDate: '2026-12-28',
        reviewItems: [],
        newItems: [],
        completedCount: 1,
        totalCount: 1,
        overflowReviewCount: 0,
        canExtraBatch: false,
        allPlannedCleared: false,
        effectiveStudySec: 400,
        dailyNewLimit: 2,
        dailyReviewLimit: 5,
        extraReviewSlots: 0,
        extraNewSlots: 0,
        totalDueReviewCount: 0,
        totalUnstartedNewCount: 0,
      })),
    };

    const hook = createAttemptCompletedHook({
      taskGroupMapper,
      taskProgressService,
      dailyStudyStatMapper,
      studyQueueService,
    });

    await hook(
      createHookParams({ status: 'MANUAL_PASSED', passed: true }),
      mockClient,
    );

    expect(dailyStudyStatMapper.recordAttemptCompletion).toHaveBeenCalledTimes(2);
    expect(dailyStudyStatMapper.recordAttemptCompletion).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        attemptDelta: 0,
        plannedCompletedDelta: 1,
        plannedReviewCompletedDelta: 0,
        plannedNewCompletedDelta: 1,
      }),
      mockClient,
    );
    expect(dailyStudyStatMapper.recordAttemptCompletion).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        attemptDelta: 0,
        allPlannedCleared: true,
        heatmapLevel: 2,
      }),
      mockClient,
    );
  });
});
