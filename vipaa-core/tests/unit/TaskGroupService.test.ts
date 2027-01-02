/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError, type DatabaseService } from '@topeetop/shared-core';
import type { DbClient } from '../../src/db/BaseMapper.js';
import type { ComplianceAuditLogMapper } from '../../src/db/ComplianceAuditLogMapper.js';
import type { SubscriptionCodeMapper } from '../../src/db/SubscriptionCodeMapper.js';
import type { SubscriptionMapper } from '../../src/db/SubscriptionMapper.js';
import type { TaskGroupMapper } from '../../src/db/TaskGroupMapper.js';
import type { TaskMapper } from '../../src/db/TaskMapper.js';
import type { TaskProgressMapper } from '../../src/db/TaskProgressMapper.js';
import type { TaskStepMapper } from '../../src/db/TaskStepMapper.js';
import type { UserProfileMapper } from '../../src/db/UserProfileMapper.js';
import type { SharedTtsService } from '../../src/modules/tts/SharedTtsService.js';
import {
  MAX_NON_DELETED_GROUPS,
  MAX_REFERENCE_TEXT_LENGTH,
  MAX_TASKS_PER_GROUP,
  TaskGroupService,
  computeContentDedupeHash,
  computeEditDistanceRatio,
  computeTtsTextHash,
} from '../../src/modules/content/TaskGroupService.js';
import type {
  TaskGroupRow,
  TaskRow,
  TaskStepRow,
  UserProfileRow,
} from '../../src/types/index.js';

const NOW = new Date('2026-12-27T04:00:00.000Z');

function createMockDb() {
  const mockClient: DbClient = {
    query: jest.fn(),
  };
  const executeTx = jest.fn(
    async <T>(callback: (client: DbClient) => Promise<T>): Promise<T> => callback(mockClient),
  );
  return {
    mockClient,
    db: { executeTx: executeTx as DatabaseService['executeTx'] },
  };
}

function makeGroup(overrides: Partial<TaskGroupRow> = {}): TaskGroupRow {
  return {
    id: 'grp123456789',
    creator_account_id: 'cre123456789',
    title: 'Tang Poems',
    category: 'SPACED_REPETITION',
    sub_category: 'chinese',
    subject: 'literature',
    group_type: 'recitation',
    visibility: 'PRIVATE',
    min_review_rounds: 5,
    step_template_key: 'SINGLE_STEP',
    status: 'PUBLISHED',
    takedown_reason: null,
    subscriber_count: 0,
    active_task_count: 2,
    is_official_starter: false,
    latest_task_added_at: NOW,
    created_at: NOW,
    updated_at: NOW,
    ...overrides,
  };
}

function makeTask(overrides: Partial<TaskRow> = {}): TaskRow {
  return {
    id: 'tsk123456789',
    task_group_id: 'grp123456789',
    sort_order: 0,
    title: 'Quiet Night Thought',
    estimated_duration_sec: 60,
    status: 'ACTIVE',
    content_dedupe_hash: computeContentDedupeHash('Quiet Night Thought', 'Moonlight before my bed'),
    removed_at: null,
    created_at: NOW,
    updated_at: NOW,
    ...overrides,
  };
}

function makeStep(overrides: Partial<TaskStepRow> = {}): TaskStepRow {
  return {
    id: 'stp123456789',
    task_id: 'tsk123456789',
    step_order: 1,
    step_role: 'LEARN',
    capability_key: 'voice_recite',
    payload: { reference_text: 'Moonlight before my bed' },
    tts_audio_key: 'tts/grp/tsk/stp_old.mp3',
    tts_text_hash: computeTtsTextHash('Moonlight before my bed'),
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

function makeProfile(overrides: Partial<UserProfileRow> = {}): UserProfileRow {
  return {
    account_id: 'cre123456789',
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

async function expectApiError(
  promise: Promise<unknown>,
  statusCode: number,
  errorCode: string,
): Promise<ApiError> {
  try {
    await promise;
    throw new Error(`Expected ApiError(${statusCode}, ${errorCode}) but resolved`);
  } catch (error) {
    expect(error).toBeInstanceOf(ApiError);
    const apiError = error as ApiError;
    expect(apiError.statusCode).toBe(statusCode);
    expect(apiError.errorCode).toBe(errorCode);
    return apiError;
  }
}

describe('TaskGroupService', () => {
  function setup(
    options: {
      omitUserProfileMapper?: boolean;
      sharedTtsService?: Pick<SharedTtsService, 'tryAutoMatchReadyAssetsBatch'>;
    } = {},
  ) {
    const { db, mockClient } = createMockDb();
    const taskGroupMapper = {
      findById: jest.fn(),
      findByIdForUpdate: jest.fn(),
      listByCreator: jest.fn().mockResolvedValue([]),
      listOfficialStarterGroupsForManagement: jest.fn().mockResolvedValue([]),
      countNonDeletedByCreator: jest.fn().mockResolvedValue(0),
      create: jest.fn(),
      updateMeta: jest.fn(),
      updateStatus: jest.fn(),
      incrementActiveTaskCount: jest.fn(),
      deleteByIdAndCreator: jest.fn(),
    } as unknown as jest.Mocked<TaskGroupMapper>;
    const taskMapper = {
      findByIdAndGroup: jest.fn(),
      listActiveByGroup: jest.fn().mockResolvedValue([]),
      findActiveDedupeHashesByGroup: jest.fn().mockResolvedValue([]),
      createBatch: jest.fn().mockResolvedValue([]),
      updateContentAndHash: jest.fn(),
      reorderBatch: jest.fn().mockResolvedValue(0),
      softRemove: jest.fn(),
      deleteById: jest.fn().mockResolvedValue(true),
      deleteByGroup: jest.fn().mockResolvedValue(0),
    } as unknown as jest.Mocked<TaskMapper>;
    const taskProgressMapper = {
      deleteByGroup: jest.fn().mockResolvedValue(0),
    } as unknown as jest.Mocked<TaskProgressMapper>;
    const taskStepMapper = {
      findById: jest.fn(),
      listByTaskIds: jest.fn().mockResolvedValue([]),
      createBatch: jest.fn().mockResolvedValue([]),
      updatePayloadAndTtsHash: jest.fn(),
      bindReadyAsset: jest.fn().mockResolvedValue(makeStep({ tts_status: 'READY' })),
      clearAudioBindingsByTaskId: jest.fn().mockResolvedValue(0),
      clearAudioBindingsByGroupId: jest.fn().mockResolvedValue(0),
      deleteByTaskGroup: jest.fn().mockResolvedValue(0),
    } as unknown as jest.Mocked<TaskStepMapper>;
    const subscriptionMapper = {
      existsAnyForGroup: jest.fn().mockResolvedValue(false),
    } as unknown as jest.Mocked<SubscriptionMapper>;
    const subscriptionCodeMapper = {
      revokeAllActiveByGroup: jest.fn().mockResolvedValue(0),
      deleteByGroup: jest.fn().mockResolvedValue(0),
    } as unknown as jest.Mocked<SubscriptionCodeMapper>;
    const complianceAuditLogMapper = {
      insert: jest.fn().mockResolvedValue({}),
    } as unknown as jest.Mocked<ComplianceAuditLogMapper>;
    const userProfileMapper = {
      findByAccountId: jest.fn().mockResolvedValue(makeProfile()),
    } as unknown as jest.Mocked<UserProfileMapper>;

    const service = new TaskGroupService({
      db,
      taskGroupMapper,
      taskMapper,
      taskProgressMapper,
      taskStepMapper,
      subscriptionMapper,
      subscriptionCodeMapper,
      complianceAuditLogMapper,
      ...(options.omitUserProfileMapper ? {} : { userProfileMapper }),
      ...(options.sharedTtsService ? { sharedTtsService: options.sharedTtsService } : {}),
    });

    return {
      mockClient,
      service,
      taskGroupMapper,
      taskMapper,
      taskProgressMapper,
      taskStepMapper,
      subscriptionMapper,
      subscriptionCodeMapper,
      complianceAuditLogMapper,
      userProfileMapper,
    };
  }

  it('normalizes NFKC and whitespace in computeContentDedupeHash', () => {
    const hashA = computeContentDedupeHash('  Hello   World  ', 'Line 1\n\t  Line 2');
    const hashB = computeContentDedupeHash('Ｈｅｌｌｏ World', 'Line 1 Line 2');
    expect(hashA).toBe(hashB);
    expect(hashA).toHaveLength(64);
  });

  it('computes edit distance ratio accurately', () => {
    expect(computeEditDistanceRatio('', '')).toBe(0);
    expect(computeEditDistanceRatio('abcdef', 'abcdef')).toBe(0);
    expect(computeEditDistanceRatio('abc', 'xyz')).toBe(1);
    expect(computeEditDistanceRatio('abcd', 'abxy')).toBe(0.5);
    expect(computeEditDistanceRatio('abcd', 'axyy')).toBe(0.75);
  });

  it('deduplicates intra-batch and existing DB hashes in batchAppendTasks', async () => {
    const { service, taskGroupMapper, taskMapper, taskStepMapper } = setup();
    const existingHash = computeContentDedupeHash('Poem 1', 'Existing text');
    taskGroupMapper.findByIdForUpdate.mockResolvedValue(
      makeGroup({ status: 'PUBLISHED', active_task_count: 1 }),
    );
    taskMapper.findActiveDedupeHashesByGroup.mockResolvedValue([existingHash]);
    taskMapper.listActiveByGroup.mockResolvedValue([makeTask({ sort_order: 5 })]);
    taskMapper.createBatch.mockImplementation(async (inputs) =>
      inputs.map((item) => makeTask({ id: item.id ?? 'tsk_new_0001', title: item.title })),
    );

    const result = await service.batchAppendTasks({
      creatorAccountId: 'cre123456789',
      taskGroupId: 'grp123456789',
      tasks: [
        { title: 'Poem 1', payload: { reference_text: 'Existing text' } },
        { title: 'Poem 2', payload: { reference_text: 'Brand new text' } },
        { title: 'Poem 2', payload: { reference_text: '  Brand   new text ' } },
      ],
    });

    expect(result.duplicateCount).toBe(2);
    expect(result.newCount).toBe(1);
    expect(result.appendedIds).toHaveLength(1);
    expect(taskMapper.createBatch).toHaveBeenCalledTimes(1);
    expect(taskStepMapper.createBatch).toHaveBeenCalledTimes(1);
    expect(taskMapper.createBatch.mock.calls[0][0][0].sortOrder).toBe(6);
  });

  it('blocks hotUpdateTask when diff ratio exceeds 50% without confirmLargeDiff and syncs hashes on confirm', async () => {
    const {
      service,
      taskGroupMapper,
      taskMapper,
      taskStepMapper,
      complianceAuditLogMapper,
    } = setup();
    const group = makeGroup({ status: 'PUBLISHED' });
    const task = makeTask();
    const step = makeStep({ payload: { reference_text: 'Old poem text line one' } });
    taskGroupMapper.findByIdForUpdate.mockResolvedValue(group);
    taskMapper.findByIdAndGroup.mockResolvedValue(task);
    taskStepMapper.findById.mockResolvedValue(step);

    const blocked = await expectApiError(
      service.hotUpdateTask({
        creatorAccountId: 'cre123456789',
        taskGroupId: group.id,
        taskId: task.id,
        stepId: step.id,
        title: task.title,
        payload: { reference_text: 'Completely different stanza!' },
      }),
      409,
      'LARGE_CONTENT_DIFF_CONFIRM_REQUIRED',
    );
    expect((blocked.details as { diffRatio: number }).diffRatio).toBeGreaterThan(0.5);

    const newText = 'Completely different stanza!';
    taskStepMapper.updatePayloadAndTtsHash.mockResolvedValue(
      makeStep({
        payload: { reference_text: newText },
        tts_text_hash: computeTtsTextHash(newText),
      }),
    );
    taskMapper.updateContentAndHash.mockResolvedValue(
      makeTask({
        content_dedupe_hash: computeContentDedupeHash(task.title, newText),
      }),
    );

    await service.hotUpdateTask({
      creatorAccountId: 'cre123456789',
      taskGroupId: group.id,
      taskId: task.id,
      stepId: step.id,
      title: task.title,
      payload: { reference_text: newText },
      confirmLargeDiff: true,
    });

    expect(taskMapper.updateContentAndHash).toHaveBeenCalledWith(
      task.id,
      group.id,
      expect.objectContaining({
        contentDedupeHash: computeContentDedupeHash(task.title, newText),
      }),
      expect.anything(),
    );
    expect(taskStepMapper.updatePayloadAndTtsHash).toHaveBeenCalledWith(
      step.id,
      expect.objectContaining({
        ttsTextHash: computeTtsTextHash(newText),
        ttsStatus: step.tts_status,
        ttsAudioKey: step.tts_audio_key,
        ttsAudioAssetId: step.tts_audio_asset_id,
        ttsAudioStale: false,
      }),
      expect.anything(),
    );
    expect(complianceAuditLogMapper.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: 'TASK_HOT_UPDATED',
      }),
      expect.anything(),
    );
  });

  it('blocks removing the last active task of a published group', async () => {
    const { service, taskGroupMapper, taskMapper } = setup();
    taskGroupMapper.findByIdForUpdate.mockResolvedValue(
      makeGroup({ status: 'PUBLISHED', active_task_count: 1 }),
    );
    taskMapper.findByIdAndGroup.mockResolvedValue(makeTask());

    await expectApiError(
      service.removeTask({
        creatorAccountId: 'cre123456789',
        taskGroupId: 'grp123456789',
        taskId: 'tsk123456789',
      }),
      409,
      'LAST_ACTIVE_TASK_CANNOT_REMOVE',
    );
    expect(taskMapper.softRemove).not.toHaveBeenCalled();
  });

  it('blocks deleteTaskGroup when any subscription history exists', async () => {
    const {
      service,
      taskGroupMapper,
      taskMapper,
      taskProgressMapper,
      taskStepMapper,
      subscriptionMapper,
      subscriptionCodeMapper,
    } = setup();
    taskGroupMapper.findByIdForUpdate.mockResolvedValue(
      makeGroup({ status: 'PUBLISHED', subscriber_count: 0 }),
    );
    subscriptionMapper.existsAnyForGroup.mockResolvedValue(true);

    await expectApiError(
      service.deleteTaskGroup({
        creatorAccountId: 'cre123456789',
        taskGroupId: 'grp123456789',
      }),
      409,
      'TASK_GROUP_HAS_SUBSCRIBERS',
    );
    expect(taskProgressMapper.deleteByGroup).not.toHaveBeenCalled();
    expect(taskStepMapper.deleteByTaskGroup).not.toHaveBeenCalled();
    expect(taskMapper.deleteByGroup).not.toHaveBeenCalled();
    expect(subscriptionCodeMapper.deleteByGroup).not.toHaveBeenCalled();
    expect(taskGroupMapper.deleteByIdAndCreator).not.toHaveBeenCalled();
  });

  it('deletes child rows in FK-safe order when deleting a non-empty draft task group', async () => {
    const {
      mockClient,
      service,
      taskGroupMapper,
      taskMapper,
      taskProgressMapper,
      taskStepMapper,
      subscriptionMapper,
      subscriptionCodeMapper,
    } = setup();
    const callOrder: string[] = [];

    taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(
      makeGroup({ status: 'DRAFT', active_task_count: 2 }),
    );
    subscriptionMapper.existsAnyForGroup.mockResolvedValueOnce(false);
    taskProgressMapper.deleteByGroup.mockImplementationOnce(async () => {
      callOrder.push('taskProgress');
      return 1;
    });
    taskStepMapper.clearAudioBindingsByGroupId.mockImplementationOnce(async () => {
      callOrder.push('clearAudioBindings');
      return 2;
    });
    taskStepMapper.deleteByTaskGroup.mockImplementationOnce(async () => {
      callOrder.push('taskSteps');
      return 2;
    });
    taskMapper.deleteByGroup.mockImplementationOnce(async () => {
      callOrder.push('tasks');
      return 2;
    });
    subscriptionCodeMapper.deleteByGroup.mockImplementationOnce(async () => {
      callOrder.push('subscriptionCodes');
      return 1;
    });
    taskGroupMapper.deleteByIdAndCreator.mockImplementationOnce(async () => {
      callOrder.push('taskGroup');
      return true;
    });

    const result = await service.deleteTaskGroup({
      creatorAccountId: 'cre123456789',
      taskGroupId: 'grp123456789',
    });

    expect(result).toEqual({ deleted: true, taskGroupId: 'grp123456789' });
    expect(callOrder).toEqual([
      'taskProgress',
      'clearAudioBindings',
      'taskSteps',
      'tasks',
      'subscriptionCodes',
      'taskGroup',
    ]);
    expect(taskProgressMapper.deleteByGroup).toHaveBeenCalledWith('grp123456789', mockClient);
    expect(taskStepMapper.clearAudioBindingsByGroupId).toHaveBeenCalledWith(
      'grp123456789',
      mockClient,
    );
    expect(taskStepMapper.deleteByTaskGroup).toHaveBeenCalledWith('grp123456789', mockClient);
    expect(taskMapper.deleteByGroup).toHaveBeenCalledWith('grp123456789', mockClient);
    expect(subscriptionCodeMapper.deleteByGroup).toHaveBeenCalledWith('grp123456789', mockClient);
    expect(taskGroupMapper.deleteByIdAndCreator).toHaveBeenCalledWith(
      'grp123456789',
      'cre123456789',
      mockClient,
    );
  });

  it('blocks republishTaskGroup when takedown_reason is ACCOUNT_DELETED', async () => {
    const { service, taskGroupMapper } = setup();
    taskGroupMapper.findByIdForUpdate.mockResolvedValue(
      makeGroup({ status: 'TAKEDOWN', takedown_reason: 'ACCOUNT_DELETED' }),
    );

    await expectApiError(
      service.republishTaskGroup({
        creatorAccountId: 'cre123456789',
        taskGroupId: 'grp123456789',
      }),
      409,
      'REPUBLISH_NOT_ALLOWED',
    );
  });

  it('validates createTaskGroup limits, whitelist visibility, and immediate publish', async () => {
    const {
      service,
      taskGroupMapper,
      taskMapper,
      taskStepMapper,
      complianceAuditLogMapper,
      userProfileMapper,
    } = setup();

    const tooManyTasks = Array.from({ length: MAX_TASKS_PER_GROUP + 1 }, (_, i) => ({
      title: `Task ${i}`,
      payload: { text: `Text ${i}` },
    }));
    await expectApiError(
      service.createTaskGroup({
        creatorAccountId: 'cre123456789',
        title: 'Overflow',
        category: 'SPACED_REPETITION',
        subject: 'CHINESE',
        tasks: tooManyTasks,
      }),
      400,
      'TASK_GROUP_VALIDATION_FAILED',
    );

    await expectApiError(
      service.createTaskGroup({
        creatorAccountId: 'cre123456789',
        title: 'Too Long',
        category: 'SPACED_REPETITION',
        subject: 'CHINESE',
        tasks: [{ title: 'T', payload: { reference_text: 'a'.repeat(MAX_REFERENCE_TEXT_LENGTH + 1) } }],
      }),
      400,
      'TASK_GROUP_VALIDATION_FAILED',
    );

    await expectApiError(
      service.createTaskGroup({
        creatorAccountId: 'cre123456789',
        title: 'Empty Publish',
        category: 'SPACED_REPETITION',
        subject: 'CHINESE',
        publishImmediately: true,
        tasks: [],
      }),
      400,
      'TASK_GROUP_EMPTY',
    );

    taskGroupMapper.countNonDeletedByCreator.mockResolvedValueOnce(MAX_NON_DELETED_GROUPS);
    await expectApiError(
      service.createTaskGroup({
        creatorAccountId: 'cre123456789',
        title: 'Cap Hit',
        category: 'SPACED_REPETITION',
        subject: 'CHINESE',
      }),
      409,
      'TASK_GROUP_LIMIT_EXCEEDED',
    );

    userProfileMapper.findByAccountId.mockResolvedValueOnce(
      makeProfile({ is_creator_whitelisted: true }),
    );
    taskGroupMapper.create.mockResolvedValueOnce(makeGroup({ status: 'PUBLISHED', visibility: 'PUBLIC' }));
    taskMapper.createBatch.mockResolvedValueOnce([
      makeTask({ id: 'tsk_pub_0001' }),
      makeTask({ id: 'tsk_pub_0002' }),
    ]);
    taskGroupMapper.incrementActiveTaskCount.mockResolvedValueOnce(
      makeGroup({ status: 'PUBLISHED', active_task_count: 2 }),
    );

    const created = await service.createTaskGroup({
      creatorAccountId: 'cre123456789',
      title: 'Whitelisted Public',
      category: 'SPACED_REPETITION',
      subject: 'CHINESE',
      visibility: 'PUBLIC',
      publishImmediately: true,
      tasks: [
        { title: 'Recite', payload: { prompt: 'Fill in', blanks: ['sun'] }, capabilityKey: 'vision_blanks' },
        { title: 'Other', payload: { custom: true }, capabilityKey: 'voice_recite' },
      ],
    });

    expect(created.tasks).toHaveLength(2);
    expect(taskGroupMapper.create.mock.calls[0][0].visibility).toBe('PUBLIC');
    expect(taskStepMapper.createBatch.mock.calls[0][0][0].ttsTextHash).toBeNull();
    expect(taskStepMapper.createBatch.mock.calls[0][0][0].ttsStatus).toBe('NONE');
    expect(complianceAuditLogMapper.insert).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: 'TASK_GROUP_PUBLISHED' }),
      expect.anything(),
    );
  });

  it('enforces the controlled subject catalog on createTaskGroup', async () => {
    const { service } = setup();

    const missing = await expectApiError(
      service.createTaskGroup({
        creatorAccountId: 'cre123456789',
        title: 'No Subject',
        category: 'SPACED_REPETITION',
        subject: undefined as never,
      }),
      400,
      'TASK_GROUP_VALIDATION_FAILED',
    );
    expect(missing.details).toEqual({
      issues: [{ itemIndex: null, fieldPath: 'subject', reasonCode: 'REQUIRED' }],
    });

    const invalid = await expectApiError(
      service.createTaskGroup({
        creatorAccountId: 'cre123456789',
        title: 'Legacy Subject',
        category: 'SPACED_REPETITION',
        subject: 'literature' as never,
      }),
      400,
      'TASK_GROUP_VALIDATION_FAILED',
    );
    expect(invalid.details).toEqual({
      issues: [{ itemIndex: null, fieldPath: 'subject', reasonCode: 'INVALID_ENUM' }],
    });
  });

  it('allows DRAFT-only subject updates and keeps title/min_review_rounds editable after publish', async () => {
    const { service, taskGroupMapper, complianceAuditLogMapper } = setup();

    const draft = makeGroup({ status: 'DRAFT', subject: 'CHINESE' });
    taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(draft);
    taskGroupMapper.updateMeta.mockResolvedValueOnce(
      makeGroup({ status: 'DRAFT', subject: 'MATH' }),
    );

    const updated = await service.updateTaskGroupMeta({
      creatorAccountId: 'cre123456789',
      taskGroupId: draft.id,
      subject: 'MATH',
    });
    expect(updated.subject).toBe('MATH');
    expect(taskGroupMapper.updateMeta).toHaveBeenCalledWith(
      draft.id,
      { subject: 'MATH' },
      expect.anything(),
    );
    expect(complianceAuditLogMapper.insert).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: 'TASK_GROUP_META_UPDATED' }),
      expect.anything(),
    );

    const published = makeGroup({ status: 'PUBLISHED', subject: 'CHINESE' });
    taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(published);
    await expectApiError(
      service.updateTaskGroupMeta({
        creatorAccountId: 'cre123456789',
        taskGroupId: published.id,
        subject: 'MATH',
      }),
      409,
      'SUBJECT_LOCKED_AFTER_PUBLISH',
    );

    taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(published);
    taskGroupMapper.updateMeta.mockResolvedValueOnce(
      makeGroup({ status: 'PUBLISHED', title: 'Renamed', min_review_rounds: 3 }),
    );
    const renamed = await service.updateTaskGroupMeta({
      creatorAccountId: 'cre123456789',
      taskGroupId: published.id,
      title: 'Renamed',
      minReviewRounds: 3,
    });
    expect(renamed.title).toBe('Renamed');
    expect(taskGroupMapper.updateMeta).toHaveBeenCalledWith(
      published.id,
      { title: 'Renamed', minReviewRounds: 3 },
      expect.anything(),
    );

    taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(published);
    await expectApiError(
      service.updateTaskGroupMeta({
        creatorAccountId: 'cre123456789',
        taskGroupId: published.id,
        minReviewRounds: 9,
      }),
      400,
      'TASK_GROUP_VALIDATION_FAILED',
    );

    taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(published);
    await expectApiError(
      service.updateTaskGroupMeta({
        creatorAccountId: 'cre123456789',
        taskGroupId: published.id,
        title: '   ',
      }),
      400,
      'TASK_GROUP_VALIDATION_FAILED',
    );

    taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(published);
    const unchanged = await service.updateTaskGroupMeta({
      creatorAccountId: 'cre123456789',
      taskGroupId: published.id,
    });
    expect(unchanged).toBe(published);
  });

  it('covers publish, takedown, republish, and delete state transitions and ownership checks', async () => {
    const {
      service,
      taskGroupMapper,
      subscriptionCodeMapper,
      subscriptionMapper,
      complianceAuditLogMapper,
    } = setup();

    taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(null);
    await expectApiError(
      service.publishTaskGroup({ creatorAccountId: 'cre123456789', taskGroupId: 'grp_missing1' }),
      404,
      'TASK_GROUP_NOT_FOUND',
    );

    taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(
      makeGroup({ creator_account_id: 'other_user_1' }),
    );
    await expectApiError(
      service.publishTaskGroup({ creatorAccountId: 'cre123456789', taskGroupId: 'grp123456789' }),
      403,
      'TASK_GROUP_FORBIDDEN',
    );

    taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(makeGroup({ status: 'PUBLISHED' }));
    await expectApiError(
      service.publishTaskGroup({ creatorAccountId: 'cre123456789', taskGroupId: 'grp123456789' }),
      409,
      'TASK_GROUP_NOT_DRAFT',
    );

    taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(
      makeGroup({ status: 'DRAFT', active_task_count: 0 }),
    );
    await expectApiError(
      service.publishTaskGroup({ creatorAccountId: 'cre123456789', taskGroupId: 'grp123456789' }),
      409,
      'TASK_GROUP_EMPTY',
    );

    taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(
      makeGroup({ status: 'DRAFT', active_task_count: 1 }),
    );
    taskGroupMapper.updateStatus.mockResolvedValueOnce(makeGroup({ status: 'PUBLISHED' }));
    expect(
      (await service.publishTaskGroup({ creatorAccountId: 'cre123456789', taskGroupId: 'grp123456789' }))
        .status,
    ).toBe('PUBLISHED');

    taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(makeGroup({ status: 'DRAFT' }));
    await expectApiError(
      service.takedownTaskGroup({ creatorAccountId: 'cre123456789', taskGroupId: 'grp123456789' }),
      409,
      'TASK_GROUP_NOT_PUBLISHED',
    );

    taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(makeGroup({ status: 'PUBLISHED' }));
    taskGroupMapper.updateStatus.mockResolvedValueOnce(
      makeGroup({ status: 'TAKEDOWN', takedown_reason: 'CREATOR' }),
    );
    const takenDown = await service.takedownTaskGroup({
      creatorAccountId: 'cre123456789',
      taskGroupId: 'grp123456789',
    });
    expect(takenDown.status).toBe('TAKEDOWN');
    expect(subscriptionCodeMapper.revokeAllActiveByGroup).toHaveBeenCalledWith(
      'grp123456789',
      expect.anything(),
    );

    taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(
      makeGroup({ status: 'TAKEDOWN', takedown_reason: 'CREATOR' }),
    );
    taskGroupMapper.updateStatus.mockResolvedValueOnce(makeGroup({ status: 'PUBLISHED' }));
    expect(
      (await service.republishTaskGroup({ creatorAccountId: 'cre123456789', taskGroupId: 'grp123456789' }))
        .status,
    ).toBe('PUBLISHED');
    expect(complianceAuditLogMapper.insert).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: 'TASK_GROUP_REPUBLISHED' }),
      expect.anything(),
    );

    taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(
      makeGroup({ status: 'PUBLISHED', subscriber_count: 2 }),
    );
    await expectApiError(
      service.deleteTaskGroup({ creatorAccountId: 'cre123456789', taskGroupId: 'grp123456789' }),
      409,
      'TASK_GROUP_HAS_SUBSCRIBERS',
    );

    taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(makeGroup({ status: 'DRAFT' }));
    subscriptionMapper.existsAnyForGroup.mockResolvedValueOnce(false);
    taskGroupMapper.deleteByIdAndCreator.mockResolvedValueOnce(false);
    await expectApiError(
      service.deleteTaskGroup({ creatorAccountId: 'cre123456789', taskGroupId: 'grp123456789' }),
      409,
      'TASK_GROUP_HAS_SUBSCRIBERS',
    );

    taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(makeGroup({ status: 'DRAFT' }));
    subscriptionMapper.existsAnyForGroup.mockResolvedValueOnce(false);
    taskGroupMapper.deleteByIdAndCreator.mockResolvedValueOnce(true);
    expect(
      await service.deleteTaskGroup({ creatorAccountId: 'cre123456789', taskGroupId: 'grp123456789' }),
    ).toEqual({ deleted: true, taskGroupId: 'grp123456789' });
  });

  it('covers batchAppendTasks dryRun, limit exceeded, readonly, and draft sort order', async () => {
    const { service, taskGroupMapper, taskMapper } = setup();

    taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(
      makeGroup({ status: 'TAKEDOWN', takedown_reason: 'ACCOUNT_DELETED' }),
    );
    await expectApiError(
      service.batchAppendTasks({
        creatorAccountId: 'cre123456789',
        taskGroupId: 'grp123456789',
        tasks: [{ title: 'A', payload: { text: 'a' } }],
      }),
      409,
      'TASK_GROUP_READONLY',
    );

    taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(
      makeGroup({ status: 'DRAFT', active_task_count: MAX_TASKS_PER_GROUP }),
    );
    await expectApiError(
      service.batchAppendTasks({
        creatorAccountId: 'cre123456789',
        taskGroupId: 'grp123456789',
        tasks: [{ title: 'A', payload: { text: 'a' } }],
      }),
      409,
      'TASK_GROUP_TASK_LIMIT_EXCEEDED',
    );

    taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(
      makeGroup({ status: 'DRAFT', active_task_count: 0 }),
    );
    const dryRunResult = await service.batchAppendTasks({
      creatorAccountId: 'cre123456789',
      taskGroupId: 'grp123456789',
      tasks: [{ title: 'A', payload: { text: 'a' } }],
      dryRun: true,
    });
    expect(dryRunResult).toEqual({
      duplicateCount: 0,
      newCount: 1,
      dryRun: true,
      appendedIds: [],
    });
    expect(taskMapper.createBatch).not.toHaveBeenCalled();

    taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(
      makeGroup({ status: 'DRAFT', active_task_count: 0 }),
    );
    taskMapper.listActiveByGroup.mockResolvedValueOnce([]);
    taskMapper.createBatch.mockImplementationOnce(async (inputs) =>
      inputs.map((item) => makeTask({ id: item.id ?? 'tsk_draft_01', title: item.title })),
    );
    const draftAppend = await service.batchAppendTasks({
      creatorAccountId: 'cre123456789',
      taskGroupId: 'grp123456789',
      tasks: [{ title: 'Draft 1', payload: { text: 'body' } }],
    });
    expect(draftAppend.newCount).toBe(1);
    expect(taskMapper.createBatch.mock.calls[0][0][0].sortOrder).toBe(0);
  });

  it('covers hotUpdateTask validation, readonly, locked fields, and missing task/step', async () => {
    const { service, taskGroupMapper, taskMapper, taskStepMapper } = setup();

    await expectApiError(
      service.hotUpdateTask({
        creatorAccountId: 'cre123456789',
        taskGroupId: 'grp123456789',
        taskId: 'tsk123456789',
        stepId: 'stp123456789',
        title: 'Title',
        payload: { reference_text: 'x'.repeat(MAX_REFERENCE_TEXT_LENGTH + 1) },
      }),
      400,
      'TASK_GROUP_VALIDATION_FAILED',
    );

    taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(
      makeGroup({ status: 'TAKEDOWN', takedown_reason: 'ACCOUNT_DELETED' }),
    );
    await expectApiError(
      service.hotUpdateTask({
        creatorAccountId: 'cre123456789',
        taskGroupId: 'grp123456789',
        taskId: 'tsk123456789',
        stepId: 'stp123456789',
        title: 'Title',
        payload: { reference_text: 'short' },
      }),
      409,
      'TASK_GROUP_READONLY',
    );

    taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(
      makeGroup({ status: 'PUBLISHED', category: 'SPACED_REPETITION' }),
    );
    await expectApiError(
      service.hotUpdateTask({
        creatorAccountId: 'cre123456789',
        taskGroupId: 'grp123456789',
        taskId: 'tsk123456789',
        stepId: 'stp123456789',
        title: 'Title',
        payload: { reference_text: 'short' },
        category: 'ONE_TIME',
      }),
      409,
      'GROUP_FIELDS_LOCKED_AFTER_PUBLISH',
    );

    taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(makeGroup({ status: 'PUBLISHED' }));
    taskMapper.findByIdAndGroup.mockResolvedValueOnce(null);
    await expectApiError(
      service.hotUpdateTask({
        creatorAccountId: 'cre123456789',
        taskGroupId: 'grp123456789',
        taskId: 'tsk_missing1',
        stepId: 'stp123456789',
        title: 'Title',
        payload: { reference_text: 'short' },
      }),
      404,
      'TASK_NOT_FOUND',
    );

    taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(makeGroup({ status: 'PUBLISHED' }));
    taskMapper.findByIdAndGroup.mockResolvedValueOnce(makeTask({ id: 'tsk123456789' }));
    taskStepMapper.findById.mockResolvedValueOnce(makeStep({ task_id: 'other_task_1' }));
    await expectApiError(
      service.hotUpdateTask({
        creatorAccountId: 'cre123456789',
        taskGroupId: 'grp123456789',
        taskId: 'tsk123456789',
        stepId: 'stp123456789',
        title: 'Title',
        payload: { reference_text: 'short' },
      }),
      404,
      'TASK_STEP_NOT_FOUND',
    );
  });

  it('covers removeTask (HARD, SOFT, readonly, missing) and reorderTasks validation/success', async () => {
    const { service, taskGroupMapper, taskMapper, complianceAuditLogMapper } = setup();

    taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(
      makeGroup({ status: 'TAKEDOWN', takedown_reason: 'ACCOUNT_DELETED' }),
    );
    await expectApiError(
      service.removeTask({
        creatorAccountId: 'cre123456789',
        taskGroupId: 'grp123456789',
        taskId: 'tsk123456789',
      }),
      409,
      'TASK_GROUP_READONLY',
    );

    taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(makeGroup({ status: 'DRAFT' }));
    taskMapper.findByIdAndGroup.mockResolvedValueOnce(makeTask({ id: 'tsk_draft_01' }));
    expect(
      await service.removeTask({
        creatorAccountId: 'cre123456789',
        taskGroupId: 'grp123456789',
        taskId: 'tsk_draft_01',
      }),
    ).toEqual({ taskId: 'tsk_draft_01', removedMode: 'HARD' });
    expect(taskMapper.deleteById).toHaveBeenCalledTimes(1);

    taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(
      makeGroup({ status: 'PUBLISHED', active_task_count: 2 }),
    );
    taskMapper.findByIdAndGroup.mockResolvedValueOnce(makeTask({ id: 'tsk_soft_001' }));
    taskMapper.softRemove.mockResolvedValueOnce(makeTask({ id: 'tsk_soft_001', status: 'REMOVED' }));
    expect(
      await service.removeTask({
        creatorAccountId: 'cre123456789',
        taskGroupId: 'grp123456789',
        taskId: 'tsk_soft_001',
      }),
    ).toEqual({ taskId: 'tsk_soft_001', removedMode: 'SOFT' });
    expect(complianceAuditLogMapper.insert).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: 'TASK_REMOVED' }),
      expect.anything(),
    );

    taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(
      makeGroup({ status: 'PUBLISHED', active_task_count: 2 }),
    );
    taskMapper.findByIdAndGroup.mockResolvedValueOnce(makeTask({ id: 'tsk_soft_002' }));
    taskMapper.softRemove.mockResolvedValueOnce(null);
    await expectApiError(
      service.removeTask({
        creatorAccountId: 'cre123456789',
        taskGroupId: 'grp123456789',
        taskId: 'tsk_soft_002',
      }),
      404,
      'TASK_NOT_FOUND',
    );

    taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(
      makeGroup({ status: 'TAKEDOWN', takedown_reason: 'ACCOUNT_DELETED' }),
    );
    await expectApiError(
      service.reorderTasks({
        creatorAccountId: 'cre123456789',
        taskGroupId: 'grp123456789',
        taskIds: ['tsk_a', 'tsk_b'],
      }),
      409,
      'TASK_GROUP_READONLY',
    );

    taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(makeGroup({ status: 'PUBLISHED' }));
    taskMapper.listActiveByGroup.mockResolvedValueOnce([
      makeTask({ id: 'tsk_a' }),
      makeTask({ id: 'tsk_b' }),
    ]);
    await expectApiError(
      service.reorderTasks({
        creatorAccountId: 'cre123456789',
        taskGroupId: 'grp123456789',
        taskIds: ['tsk_a', 'tsk_a'],
      }),
      400,
      'INVALID_TASK_REORDER_LIST',
    );

    taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(makeGroup({ status: 'PUBLISHED' }));
    taskMapper.listActiveByGroup.mockResolvedValueOnce([
      makeTask({ id: 'tsk_a' }),
      makeTask({ id: 'tsk_b' }),
    ]);
    const reordered = await service.reorderTasks({
      creatorAccountId: 'cre123456789',
      taskGroupId: 'grp123456789',
      taskIds: ['tsk_b', 'tsk_a'],
    });
    expect(reordered).toEqual({ reorderedCount: 2 });
    expect(taskMapper.reorderBatch).toHaveBeenCalledWith(
      'grp123456789',
      [
        { id: 'tsk_b', sortOrder: 0 },
        { id: 'tsk_a', sortOrder: 1 },
      ],
      expect.anything(),
    );
  });

  describe('listGroupTasks', () => {
    it('returns task group with active tasks and steps sorted by step_order', async () => {
      const { service, taskGroupMapper, taskMapper, taskStepMapper } = setup();
      const group = makeGroup();
      const taskA = makeTask({ id: 'tsk_a', sort_order: 0 });
      const taskB = makeTask({ id: 'tsk_b', sort_order: 1 });
      const stepA2 = makeStep({ id: 'stp_a2', task_id: 'tsk_a', step_order: 2 });
      const stepA1 = makeStep({ id: 'stp_a1', task_id: 'tsk_a', step_order: 1 });
      const stepB1 = makeStep({ id: 'stp_b1', task_id: 'tsk_b', step_order: 1 });

      taskGroupMapper.findById.mockResolvedValueOnce(group);
      taskMapper.listActiveByGroup.mockResolvedValueOnce([taskA, taskB]);
      taskStepMapper.listByTaskIds.mockResolvedValueOnce([stepA2, stepB1, stepA1]);

      const result = await service.listGroupTasks('cre123456789', 'grp123456789');

      expect(result.taskGroup).toEqual(group);
      expect(result.tasks).toEqual([
        { ...taskA, steps: [stepA1, stepA2] },
        { ...taskB, steps: [stepB1] },
      ]);
      expect(taskStepMapper.listByTaskIds).toHaveBeenCalledWith(['tsk_a', 'tsk_b']);
    });

    it('returns empty tasks array without querying steps when group has no active tasks', async () => {
      const { service, taskGroupMapper, taskMapper, taskStepMapper } = setup();
      const group = makeGroup({ active_task_count: 0 });

      taskGroupMapper.findById.mockResolvedValueOnce(group);
      taskMapper.listActiveByGroup.mockResolvedValueOnce([]);

      const result = await service.listGroupTasks('cre123456789', 'grp123456789');

      expect(result).toEqual({ taskGroup: group, tasks: [] });
      expect(taskStepMapper.listByTaskIds).not.toHaveBeenCalled();
    });

    it('throws 404 TASK_GROUP_NOT_FOUND when group does not exist', async () => {
      const { service, taskGroupMapper } = setup();
      taskGroupMapper.findById.mockResolvedValueOnce(null);

      await expectApiError(
        service.listGroupTasks('cre123456789', 'missing00001'),
        404,
        'TASK_GROUP_NOT_FOUND',
      );
    });

    it('throws 403 TASK_GROUP_FORBIDDEN when caller does not own the task group', async () => {
      const { service, taskGroupMapper, taskMapper } = setup();
      taskGroupMapper.findById.mockResolvedValueOnce(
        makeGroup({ creator_account_id: 'other0000001' }),
      );

      await expectApiError(
        service.listGroupTasks('cre123456789', 'grp123456789'),
        403,
        'TASK_GROUP_FORBIDDEN',
      );
      expect(taskMapper.listActiveByGroup).not.toHaveBeenCalled();
    });
  });

  describe('listManagedGroups', () => {
    const ADMIN_ID = 'adm123456789';

    it('returns only own groups for a normal creator', async () => {
      const { service, taskGroupMapper, userProfileMapper } = setup();
      const ownGroup = makeGroup({ id: 'grp_own_001', creator_account_id: 'cre123456789' });
      taskGroupMapper.listByCreator.mockResolvedValueOnce([ownGroup]);
      userProfileMapper.findByAccountId.mockResolvedValueOnce(
        makeProfile({ is_permanent_root_admin: false }),
      );

      const result = await service.listManagedGroups('cre123456789');

      expect(result).toEqual([ownGroup]);
      expect(taskGroupMapper.listByCreator).toHaveBeenCalledWith('cre123456789');
      expect(taskGroupMapper.listOfficialStarterGroupsForManagement).not.toHaveBeenCalled();
    });

    it('returns only own groups when userProfileMapper is absent', async () => {
      const { service, taskGroupMapper, userProfileMapper } = setup({
        omitUserProfileMapper: true,
      });
      const ownGroup = makeGroup({ id: 'grp_own_001', creator_account_id: 'cre123456789' });
      taskGroupMapper.listByCreator.mockResolvedValueOnce([ownGroup]);

      const result = await service.listManagedGroups('cre123456789');

      expect(result).toEqual([ownGroup]);
      expect(taskGroupMapper.listOfficialStarterGroupsForManagement).not.toHaveBeenCalled();
      expect(userProfileMapper.findByAccountId).not.toHaveBeenCalled();
    });

    it('returns only own groups for a banned root admin', async () => {
      const { service, taskGroupMapper, userProfileMapper } = setup();
      const ownGroup = makeGroup({ id: 'grp_own_001', creator_account_id: ADMIN_ID });
      taskGroupMapper.listByCreator.mockResolvedValueOnce([ownGroup]);
      userProfileMapper.findByAccountId.mockResolvedValueOnce(
        makeProfile({
          account_id: ADMIN_ID,
          is_permanent_root_admin: true,
          account_status: 'BANNED',
        }),
      );

      const result = await service.listManagedGroups(ADMIN_ID);

      expect(result).toEqual([ownGroup]);
      expect(taskGroupMapper.listOfficialStarterGroupsForManagement).not.toHaveBeenCalled();
    });

    it('returns own groups first then deduped official starter groups of all statuses for root admin', async () => {
      const { service, taskGroupMapper, userProfileMapper } = setup();
      const ownOnly = makeGroup({ id: 'grp_own_001', creator_account_id: ADMIN_ID });
      const ownShared = makeGroup({
        id: 'grp_share_01',
        creator_account_id: ADMIN_ID,
        is_official_starter: true,
      });
      const starterDraft = makeGroup({
        id: 'grp_start_01',
        creator_account_id: 'SYSSTARTER01',
        is_official_starter: true,
        status: 'DRAFT',
      });
      const starterDuplicate = makeGroup({
        id: 'grp_share_01',
        creator_account_id: 'SYSSTARTER01',
        is_official_starter: true,
      });
      const starterTakedown = makeGroup({
        id: 'grp_start_02',
        creator_account_id: 'SYSSTARTER01',
        is_official_starter: true,
        status: 'TAKEDOWN',
      });
      taskGroupMapper.listByCreator.mockResolvedValueOnce([ownOnly, ownShared]);
      userProfileMapper.findByAccountId.mockResolvedValueOnce(
        makeProfile({
          account_id: ADMIN_ID,
          is_permanent_root_admin: true,
          account_status: 'ACTIVE',
        }),
      );
      taskGroupMapper.listOfficialStarterGroupsForManagement.mockResolvedValueOnce([
        starterDraft,
        starterDuplicate,
        starterTakedown,
      ]);

      const result = await service.listManagedGroups(ADMIN_ID);

      expect(result.map((group) => group.id)).toEqual([
        'grp_own_001',
        'grp_share_01',
        'grp_start_01',
        'grp_start_02',
      ]);
      expect(result[1]).toBe(ownShared);
      expect(userProfileMapper.findByAccountId.mock.calls[0][0]).toBe(ADMIN_ID);
    });
  });

  describe('permanent root admin access to official starter groups', () => {
    const ADMIN_ID = 'adm123456789';
    const STARTER_CREATOR = 'SYSSTARTER01';
    const STARTER_GROUP_ID = 'grpstart0001';

    function mockRootAdmin(
      userProfileMapper: jest.Mocked<UserProfileMapper>,
      overrides: Partial<UserProfileRow> = {},
    ): void {
      userProfileMapper.findByAccountId.mockResolvedValue(
        makeProfile({
          account_id: ADMIN_ID,
          is_permanent_root_admin: true,
          account_status: 'ACTIVE',
          ...overrides,
        }),
      );
    }

    function makeStarterGroup(overrides: Partial<TaskGroupRow> = {}): TaskGroupRow {
      return makeGroup({
        id: STARTER_GROUP_ID,
        creator_account_id: STARTER_CREATOR,
        is_official_starter: true,
        ...overrides,
      });
    }

    it('allows root admin to listGroupTasks on official starter group', async () => {
      const { service, taskGroupMapper, taskMapper, userProfileMapper } = setup();
      const group = makeStarterGroup();
      taskGroupMapper.findById.mockResolvedValueOnce(group);
      taskMapper.listActiveByGroup.mockResolvedValueOnce([]);
      mockRootAdmin(userProfileMapper);

      const result = await service.listGroupTasks(ADMIN_ID, STARTER_GROUP_ID);

      expect(result).toEqual({ taskGroup: group, tasks: [] });
      expect(userProfileMapper.findByAccountId.mock.calls[0][0]).toBe(ADMIN_ID);
    });

    it('allows root admin to batchAppendTasks on official starter group', async () => {
      const { service, taskGroupMapper, taskMapper, userProfileMapper } = setup();
      mockRootAdmin(userProfileMapper);
      taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(
        makeStarterGroup({ status: 'PUBLISHED', active_task_count: 1 }),
      );
      taskMapper.findActiveDedupeHashesByGroup.mockResolvedValueOnce([]);
      taskMapper.listActiveByGroup.mockResolvedValueOnce([makeTask({ sort_order: 0 })]);
      taskMapper.createBatch.mockImplementationOnce(async (inputs) =>
        inputs.map((item) => makeTask({ id: item.id ?? 'tsk_new_0001', title: item.title })),
      );

      const result = await service.batchAppendTasks({
        creatorAccountId: ADMIN_ID,
        taskGroupId: STARTER_GROUP_ID,
        tasks: [{ title: 'Starter Task', payload: { reference_text: 'Brand new starter text' } }],
      });

      expect(result.newCount).toBe(1);
      expect(result.dryRun).toBe(false);
      expect(userProfileMapper.findByAccountId.mock.calls[0][0]).toBe(ADMIN_ID);
    });

    it('allows root admin to hotUpdateTask on official starter group', async () => {
      const {
        service,
        taskGroupMapper,
        taskMapper,
        taskStepMapper,
        complianceAuditLogMapper,
        userProfileMapper,
      } = setup();
      mockRootAdmin(userProfileMapper);
      const group = makeStarterGroup({ status: 'PUBLISHED' });
      const task = makeTask();
      const step = makeStep();
      taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(group);
      taskMapper.findByIdAndGroup.mockResolvedValueOnce(task);
      taskStepMapper.findById.mockResolvedValueOnce(step);
      taskStepMapper.updatePayloadAndTtsHash.mockResolvedValueOnce(step);
      taskMapper.updateContentAndHash.mockResolvedValueOnce(task);

      const result = await service.hotUpdateTask({
        creatorAccountId: ADMIN_ID,
        taskGroupId: STARTER_GROUP_ID,
        taskId: task.id,
        stepId: step.id,
        title: task.title,
        payload: { reference_text: 'Moonlight before my bed' },
      });

      expect(result.task.id).toBe(task.id);
      expect(complianceAuditLogMapper.insert).toHaveBeenCalledWith(
        expect.objectContaining({ eventType: 'TASK_HOT_UPDATED' }),
        expect.anything(),
      );
    });

    it('allows root admin to removeTask on official starter group', async () => {
      const { service, taskGroupMapper, taskMapper, userProfileMapper } = setup();
      mockRootAdmin(userProfileMapper);
      taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(
        makeStarterGroup({ status: 'PUBLISHED', active_task_count: 2 }),
      );
      taskMapper.findByIdAndGroup.mockResolvedValueOnce(makeTask({ id: 'tsk_soft_001' }));
      taskMapper.softRemove.mockResolvedValueOnce(
        makeTask({ id: 'tsk_soft_001', status: 'REMOVED' }),
      );

      const result = await service.removeTask({
        creatorAccountId: ADMIN_ID,
        taskGroupId: STARTER_GROUP_ID,
        taskId: 'tsk_soft_001',
      });

      expect(result).toEqual({ taskId: 'tsk_soft_001', removedMode: 'SOFT' });
    });

    it('allows root admin to reorderTasks on official starter group', async () => {
      const { service, taskGroupMapper, taskMapper, userProfileMapper } = setup();
      mockRootAdmin(userProfileMapper);
      taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(
        makeStarterGroup({ status: 'PUBLISHED' }),
      );
      taskMapper.listActiveByGroup.mockResolvedValueOnce([
        makeTask({ id: 'tsk_a' }),
        makeTask({ id: 'tsk_b' }),
      ]);

      const result = await service.reorderTasks({
        creatorAccountId: ADMIN_ID,
        taskGroupId: STARTER_GROUP_ID,
        taskIds: ['tsk_b', 'tsk_a'],
      });

      expect(result).toEqual({ reorderedCount: 2 });
    });

    it('rejects non-admin users on official starter groups with 403 TASK_GROUP_FORBIDDEN', async () => {
      const { service, taskGroupMapper, taskMapper, userProfileMapper } = setup();
      userProfileMapper.findByAccountId.mockResolvedValue(
        makeProfile({ account_id: 'usr123456789', is_permanent_root_admin: false }),
      );
      taskGroupMapper.findById.mockResolvedValueOnce(makeStarterGroup());

      await expectApiError(
        service.listGroupTasks('usr123456789', STARTER_GROUP_ID),
        403,
        'TASK_GROUP_FORBIDDEN',
      );

      taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(makeStarterGroup());
      await expectApiError(
        service.batchAppendTasks({
          creatorAccountId: 'usr123456789',
          taskGroupId: STARTER_GROUP_ID,
          tasks: [{ title: 'A', payload: { text: 'a' } }],
        }),
        403,
        'TASK_GROUP_FORBIDDEN',
      );
      expect(taskMapper.createBatch).not.toHaveBeenCalled();
      expect(userProfileMapper.findByAccountId).toHaveBeenCalledTimes(2);

      taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(makeStarterGroup());
      await expectApiError(
        service.deleteTaskGroup({
          creatorAccountId: 'usr123456789',
          taskGroupId: STARTER_GROUP_ID,
        }),
        403,
        'TASK_GROUP_FORBIDDEN',
      );
      expect(taskGroupMapper.deleteByIdAndCreator).not.toHaveBeenCalled();
    });

    it('denies root admin with non-ACTIVE account status', async () => {
      const { service, taskGroupMapper, userProfileMapper } = setup();
      mockRootAdmin(userProfileMapper, { account_status: 'BANNED' });
      taskGroupMapper.findById.mockResolvedValueOnce(makeStarterGroup());

      await expectApiError(
        service.listGroupTasks(ADMIN_ID, STARTER_GROUP_ID),
        403,
        'TASK_GROUP_FORBIDDEN',
      );

      taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(makeStarterGroup());
      await expectApiError(
        service.publishTaskGroup({ creatorAccountId: ADMIN_ID, taskGroupId: STARTER_GROUP_ID }),
        403,
        'TASK_GROUP_FORBIDDEN',
      );
    });

    it('denies root admin access to another creator non-starter group', async () => {
      const { service, taskGroupMapper, userProfileMapper } = setup();
      mockRootAdmin(userProfileMapper);
      taskGroupMapper.findById.mockResolvedValueOnce(
        makeGroup({ creator_account_id: 'other_user_1', is_official_starter: false }),
      );

      await expectApiError(
        service.listGroupTasks(ADMIN_ID, 'grp123456789'),
        403,
        'TASK_GROUP_FORBIDDEN',
      );

      taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(
        makeGroup({ creator_account_id: 'other_user_1', is_official_starter: false }),
      );
      await expectApiError(
        service.publishTaskGroup({ creatorAccountId: ADMIN_ID, taskGroupId: 'grp123456789' }),
        403,
        'TASK_GROUP_FORBIDDEN',
      );
      expect(userProfileMapper.findByAccountId).not.toHaveBeenCalled();
    });

    it('allows root admin to delete an official starter group and deletes by group creator', async () => {
      const { service, taskGroupMapper, subscriptionMapper, userProfileMapper, mockClient } =
        setup();
      mockRootAdmin(userProfileMapper);
      taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(
        makeStarterGroup({ status: 'DRAFT' }),
      );
      subscriptionMapper.existsAnyForGroup.mockResolvedValueOnce(false);
      taskGroupMapper.deleteByIdAndCreator.mockResolvedValueOnce(true);

      const result = await service.deleteTaskGroup({
        creatorAccountId: ADMIN_ID,
        taskGroupId: STARTER_GROUP_ID,
      });

      expect(result).toEqual({ deleted: true, taskGroupId: STARTER_GROUP_ID });
      expect(taskGroupMapper.deleteByIdAndCreator).toHaveBeenCalledWith(
        STARTER_GROUP_ID,
        STARTER_CREATOR,
        mockClient,
      );
    });
  });

  describe('shared TTS integration', () => {
    it('auto-matches ready shared audio assets on createTaskGroup and leaves misses as NONE', async () => {
      const sharedTtsService = {
        tryAutoMatchReadyAssetsBatch: jest.fn().mockResolvedValue(
          new Map([
            [
              'stp_match_01',
              {
                sourceObjectId: 'stp_match_01',
                assetId: 'ast_ready_01',
                jobId: 'job_hit_0001',
                contentHash: 'h'.repeat(64),
                locale: 'zh-CN',
                voiceCode: 'ZH_FEMALE_STANDARD',
                audioKey: 'tts/shared/' + 'h'.repeat(64) + '.mp3',
                audioDurationMs: 2500,
              },
            ],
          ]),
        ),
      } as unknown as jest.Mocked<Pick<SharedTtsService, 'tryAutoMatchReadyAssetsBatch'>>;
      const { service, taskGroupMapper, taskMapper, taskStepMapper } = setup({
        sharedTtsService,
      });

      taskGroupMapper.create.mockResolvedValueOnce(
        makeGroup({ sub_category: 'ANCIENT_POETRY_RECITE', status: 'DRAFT' }),
      );
      taskMapper.createBatch.mockResolvedValueOnce([
        makeTask({ id: 'tsk_1' }),
        makeTask({ id: 'tsk_2' }),
      ]);
      taskStepMapper.createBatch.mockResolvedValueOnce([
        makeStep({ id: 'stp_match_01', task_id: 'tsk_1', payload: { reference_text: 'Poem 1' } }),
        makeStep({ id: 'stp_miss_002', task_id: 'tsk_2', payload: { reference_text: 'Poem 2' } }),
      ]);

      await service.createTaskGroup({
        creatorAccountId: 'cre123456789',
        title: 'Recite Group',
        category: 'SPACED_REPETITION',
        subCategory: 'ANCIENT_POETRY_RECITE',
        subject: 'CHINESE',
        tasks: [
          { title: 'T1', payload: { reference_text: 'Poem 1' }, capabilityKey: 'voice_recite' },
          { title: 'T2', payload: { reference_text: 'Poem 2' }, capabilityKey: 'voice_recite' },
        ],
      });

      expect(sharedTtsService.tryAutoMatchReadyAssetsBatch).toHaveBeenCalledTimes(1);
      expect(taskStepMapper.bindReadyAsset).toHaveBeenCalledTimes(1);
      expect(taskStepMapper.bindReadyAsset).toHaveBeenCalledWith(
        'stp_match_01',
        'ast_ready_01',
        { clearStale: true },
        expect.anything(),
      );
      expect(taskStepMapper.createBatch.mock.calls[0][0][1].ttsStatus).toBe('NONE');
    });

    it('auto-matches ready shared audio assets on publishTaskGroup and batchAppendTasks', async () => {
      const sharedTtsService = {
        tryAutoMatchReadyAssetsBatch: jest.fn().mockResolvedValue(
          new Map([
            [
              'stp_pub_0001',
              {
                sourceObjectId: 'stp_pub_0001',
                assetId: 'ast_pub_0001',
                jobId: 'job_pub_0001',
                contentHash: 'p'.repeat(64),
                locale: 'en-US',
                voiceCode: 'EN_FEMALE_STANDARD',
                audioKey: 'tts/shared/' + 'p'.repeat(64) + '.mp3',
                audioDurationMs: 1800,
              },
            ],
          ]),
        ),
      } as unknown as jest.Mocked<Pick<SharedTtsService, 'tryAutoMatchReadyAssetsBatch'>>;
      const { service, taskGroupMapper, taskMapper, taskStepMapper } = setup({
        sharedTtsService,
      });

      const draft = makeGroup({
        sub_category: 'ENGLISH_RECITE',
        status: 'DRAFT',
        active_task_count: 1,
      });
      taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(draft);
      taskGroupMapper.updateStatus.mockResolvedValueOnce(
        makeGroup({ ...draft, status: 'PUBLISHED' }),
      );
      taskMapper.listActiveByGroup.mockResolvedValueOnce([makeTask({ id: 'tsk_pub_1' })]);
      taskStepMapper.listByTaskIds.mockResolvedValueOnce([
        makeStep({
          id: 'stp_pub_0001',
          task_id: 'tsk_pub_1',
          tts_audio_asset_id: null,
          payload: { reference_text: 'Hello world' },
        }),
      ]);

      await service.publishTaskGroup({
        creatorAccountId: 'cre123456789',
        taskGroupId: draft.id,
      });

      expect(sharedTtsService.tryAutoMatchReadyAssetsBatch).toHaveBeenCalledTimes(1);
      expect(taskStepMapper.bindReadyAsset).toHaveBeenCalledWith(
        'stp_pub_0001',
        'ast_pub_0001',
        { clearStale: true },
        expect.anything(),
      );

      // batchAppendTasks
      taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(
        makeGroup({ sub_category: 'ENGLISH_RECITE', status: 'PUBLISHED', active_task_count: 1 }),
      );
      taskMapper.findActiveDedupeHashesByGroup.mockResolvedValueOnce([]);
      taskMapper.listActiveByGroup.mockResolvedValueOnce([makeTask({ sort_order: 0 })]);
      taskMapper.createBatch.mockResolvedValueOnce([makeTask({ id: 'tsk_app_1' })]);
      taskStepMapper.createBatch.mockResolvedValueOnce([
        makeStep({
          id: 'stp_app_0001',
          task_id: 'tsk_app_1',
          tts_audio_asset_id: null,
          payload: { reference_text: 'Good morning' },
        }),
      ]);

      await service.batchAppendTasks({
        creatorAccountId: 'cre123456789',
        taskGroupId: 'grp123456789',
        tasks: [{ title: 'Morning', payload: { reference_text: 'Good morning' } }],
      });

      expect(sharedTtsService.tryAutoMatchReadyAssetsBatch).toHaveBeenCalledTimes(2);
    });

    it('marks tts_audio_stale ONLY when normalized text changes and asset is bound', async () => {
      const { service, taskGroupMapper, taskMapper, taskStepMapper } = setup();
      const group = makeGroup({ status: 'PUBLISHED' });
      const task = makeTask();
      const boundStep = makeStep({
        tts_audio_asset_id: 'ast_bound_01',
        tts_status: 'READY',
        tts_audio_stale: false,
        payload: { reference_text: 'Moonlight before my bed' },
      });

      // 1) Title + polyphone override change only -> NOT stale, keeps asset
      taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(group);
      taskMapper.findByIdAndGroup.mockResolvedValueOnce(task);
      taskStepMapper.findById.mockResolvedValueOnce(boundStep);
      taskStepMapper.updatePayloadAndTtsHash.mockResolvedValueOnce(boundStep);
      taskMapper.updateContentAndHash.mockResolvedValueOnce(task);

      await service.hotUpdateTask({
        creatorAccountId: 'cre123456789',
        taskGroupId: group.id,
        taskId: task.id,
        stepId: boundStep.id,
        title: 'Renamed Title',
        payload: { reference_text: '  Moonlight   before my bed ' },
        polyphoneOverrides: { bed: 'bed1' },
      });

      expect(taskStepMapper.updatePayloadAndTtsHash).toHaveBeenLastCalledWith(
        boundStep.id,
        expect.objectContaining({
          ttsAudioAssetId: 'ast_bound_01',
          ttsAudioStale: false,
          ttsStatus: 'READY',
        }),
        expect.anything(),
      );

      // 2) Substantive text change -> stale = true, keeps asset & READY status
      taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(group);
      taskMapper.findByIdAndGroup.mockResolvedValueOnce(task);
      taskStepMapper.findById.mockResolvedValueOnce(boundStep);
      taskStepMapper.updatePayloadAndTtsHash.mockResolvedValueOnce({
        ...boundStep,
        tts_audio_stale: true,
      });
      taskMapper.updateContentAndHash.mockResolvedValueOnce(task);

      await service.hotUpdateTask({
        creatorAccountId: 'cre123456789',
        taskGroupId: group.id,
        taskId: task.id,
        stepId: boundStep.id,
        title: 'Renamed Title',
        payload: { reference_text: 'Moonlight before my window' },
      });

      expect(taskStepMapper.updatePayloadAndTtsHash).toHaveBeenLastCalledWith(
        boundStep.id,
        expect.objectContaining({
          ttsAudioAssetId: 'ast_bound_01',
          ttsAudioStale: true,
          ttsStatus: 'READY',
        }),
        expect.anything(),
      );
    });

    it('clears single-task audio bindings before hard deleting a draft task', async () => {
      const { service, taskGroupMapper, taskMapper, taskStepMapper, mockClient } = setup();
      const order: string[] = [];
      taskGroupMapper.findByIdForUpdate.mockResolvedValueOnce(makeGroup({ status: 'DRAFT' }));
      taskMapper.findByIdAndGroup.mockResolvedValueOnce(makeTask({ id: 'tsk_draft_99' }));
      taskStepMapper.clearAudioBindingsByTaskId.mockImplementationOnce(async () => {
        order.push('clearAudioBindings');
        return 1;
      });
      taskMapper.deleteById.mockImplementationOnce(async () => {
        order.push('deleteTask');
        return true;
      });

      const result = await service.removeTask({
        creatorAccountId: 'cre123456789',
        taskGroupId: 'grp123456789',
        taskId: 'tsk_draft_99',
      });

      expect(result).toEqual({ taskId: 'tsk_draft_99', removedMode: 'HARD' });
      expect(order).toEqual(['clearAudioBindings', 'deleteTask']);
      expect(taskStepMapper.clearAudioBindingsByTaskId).toHaveBeenCalledWith(
        'tsk_draft_99',
        mockClient,
      );
    });
  });
});
