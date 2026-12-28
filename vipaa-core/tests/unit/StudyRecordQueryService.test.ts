/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { describe, expect, it, jest } from '@jest/globals';
import { ApiError } from '@topeetop/shared-core';
import type { AttemptMediaMapper } from '../../src/db/AttemptMediaMapper.js';
import type { AttemptRecordMapper } from '../../src/db/AttemptRecordMapper.js';
import type { SubscriptionMapper } from '../../src/db/SubscriptionMapper.js';
import type { TaskGroupMapper } from '../../src/db/TaskGroupMapper.js';
import type { TaskMapper } from '../../src/db/TaskMapper.js';
import {
  decodeRecordCursor,
  encodeRecordCursor,
  StudyRecordQueryService,
  type MediaReadPresigner,
} from '../../src/modules/stats/StudyRecordQueryService.js';
import type {
  AttemptMediaRow,
  AttemptRecordRow,
  SubscriptionRow,
  TaskGroupRow,
  TaskRow,
} from '../../src/types/index.js';

function makeAttemptRow(
  overrides: Partial<AttemptRecordRow> = {},
): AttemptRecordRow {
  return {
    id: 'att_00000001',
    account_id: 'acc_001',
    task_group_id: 'grp_00000001',
    task_id: 'tsk_00000001',
    step_id: 'stp_00000001',
    capability_key: 'voice_recite',
    practice_mode: 'PLANNED',
    status: 'FAILED',
    ai_score: 72,
    ai_passed: false,
    has_mistakes: true,
    ai_raw_result: { diff: [{ char: 'a', ok: false }] },
    task_content_snapshot: { title: 'Test Poem', reference_text: 'Sample text' },
    audio_duration_sec: 80,
    photo_count: null,
    quota_source: 'DAILY_FREE',
    manual_override: false,
    manual_override_reason: null,
    manual_override_at: null,
    idempotency_key: 'idem_0000001',
    created_at: new Date('2026-12-27T08:15:30.000Z'),
    ...overrides,
  };
}

function makeMediaRow(
  overrides: Partial<AttemptMediaRow> = {},
): AttemptMediaRow {
  return {
    id: 'med_00000001',
    attempt_id: 'att_00000001',
    account_id: 'acc_001',
    binding_status: 'BOUND',
    media_type: 'AUDIO',
    media_key: 'recite_audio/20261227/acc_001/file1.m4a',
    sort_order: 1,
    size_bytes: 12345,
    expires_at: new Date('2027-01-10T00:00:00.000Z'),
    cleaned_at: null,
    created_at: new Date('2026-12-27T08:15:30.000Z'),
    ...overrides,
  };
}

function makeTaskRow(overrides: Partial<TaskRow> = {}): TaskRow {
  return {
    id: 'tsk_00000001',
    task_group_id: 'grp_00000001',
    sort_order: 1,
    title: 'Test Poem',
    estimated_duration_sec: 120,
    status: 'ACTIVE',
    content_dedupe_hash: 'hash_001',
    removed_at: null,
    created_at: new Date('2026-12-01T00:00:00.000Z'),
    updated_at: new Date('2026-12-01T00:00:00.000Z'),
    ...overrides,
  };
}

function makeTaskGroupRow(overrides: Partial<TaskGroupRow> = {}): TaskGroupRow {
  return {
    id: 'grp_00000001',
    creator_account_id: 'creator_0001',
    title: 'Poetry Collection',
    category: 'SPACED_REPETITION',
    sub_category: null,
    subject: null,
    group_type: null,
    visibility: 'PRIVATE',
    min_review_rounds: 5,
    step_template_key: 'SINGLE_STEP',
    status: 'PUBLISHED',
    takedown_reason: null,
    subscriber_count: 10,
    active_task_count: 5,
    is_official_starter: false,
    latest_task_added_at: null,
    created_at: new Date('2026-12-01T00:00:00.000Z'),
    updated_at: new Date('2026-12-01T00:00:00.000Z'),
    ...overrides,
  };
}

function makeSubscriptionRow(
  overrides: Partial<SubscriptionRow> = {},
): SubscriptionRow {
  return {
    id: 'sub_00000001',
    account_id: 'acc_001',
    task_group_id: 'grp_00000001',
    source_code_id: null,
    status: 'SUBSCRIBED',
    is_pinned: false,
    pinned_at: null,
    last_viewed_new_at: null,
    created_at: new Date('2026-12-01T00:00:00.000Z'),
    updated_at: new Date('2026-12-01T00:00:00.000Z'),
    ...overrides,
  };
}

describe('StudyRecordQueryService', () => {
  const createRecordMocks = () => {
    const attemptRecordMapper = {
      listByAccountKeyset: jest.fn<AttemptRecordMapper['listByAccountKeyset']>(),
      listFilteredKeyset: jest.fn<AttemptRecordMapper['listFilteredKeyset']>(),
      listDedupedMistakes90d: jest.fn<AttemptRecordMapper['listDedupedMistakes90d']>(),
      findByIdAndAccount: jest.fn<AttemptRecordMapper['findByIdAndAccount']>(),
    };
    const attemptMediaMapper = {
      listBoundByAttemptAndAccount: jest.fn<AttemptMediaMapper['listBoundByAttemptAndAccount']>(),
    };
    const taskMapper = {
      findById: jest.fn<TaskMapper['findById']>(),
    };
    const taskGroupMapper = {
      findById: jest.fn<TaskGroupMapper['findById']>(),
    };
    const subscriptionMapper = {
      findByAccountAndGroup: jest.fn<SubscriptionMapper['findByAccountAndGroup']>(),
    };
    const mediaService = {
      presignReadUrl: jest.fn<MediaReadPresigner['presignReadUrl']>(),
    };

    const service = new StudyRecordQueryService({
      attemptRecordMapper: attemptRecordMapper as unknown as AttemptRecordMapper,
      attemptMediaMapper: attemptMediaMapper as unknown as AttemptMediaMapper,
      taskMapper: taskMapper as unknown as TaskMapper,
      taskGroupMapper: taskGroupMapper as unknown as TaskGroupMapper,
      subscriptionMapper: subscriptionMapper as unknown as SubscriptionMapper,
      mediaService,
    });

    return {
      service,
      attemptRecordMapper,
      attemptMediaMapper,
      taskMapper,
      taskGroupMapper,
      subscriptionMapper,
      mediaService,
    };
  };

  it('encodes and decodes cursor safely and rejects invalid cursors', () => {
    const encoded = encodeRecordCursor('2026-12-27T08:15:30.000Z', 'att_123');
    expect(decodeRecordCursor(encoded)).toEqual({
      createdAt: '2026-12-27T08:15:30.000Z',
      id: 'att_123',
    });

    expect(() => decodeRecordCursor('not-valid!!!')).toThrow(ApiError);
    try {
      decodeRecordCursor(Buffer.from('bad-date|att_123', 'utf8').toString('base64url'));
    } catch (error) {
      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).statusCode).toBe(400);
      expect((error as ApiError).errorCode).toBe('INVALID_CURSOR');
    }
  });

  it('queries MISTAKES_DEDUPED with 90-day Beijing zero-aligned UTC start and never presigns S3 URLs', async () => {
    const {
      service,
      attemptRecordMapper,
      taskMapper,
      taskGroupMapper,
      subscriptionMapper,
      mediaService,
    } = createRecordMocks();
    const now = new Date('2026-12-27T04:00:00.000Z'); // Beijing 2026-12-27

    attemptRecordMapper.listDedupedMistakes90d.mockResolvedValue([
      makeAttemptRow({ id: 'att_1', task_id: 'tsk_1', task_group_id: 'grp_1' }),
    ]);
    taskMapper.findById.mockResolvedValue(
      makeTaskRow({ id: 'tsk_1', status: 'REMOVED' }),
    );
    taskGroupMapper.findById.mockResolvedValue(
      makeTaskGroupRow({ id: 'grp_1', title: 'Old Poetry' }),
    );
    subscriptionMapper.findByAccountAndGroup.mockResolvedValue(
      makeSubscriptionRow({ task_group_id: 'grp_1', status: 'UNSUBSCRIBED' }),
    );

    const result = await service.listRecords({
      accountId: 'acc_001',
      filter: 'MISTAKES_DEDUPED',
      limit: 50, // clamped to 20
      now,
    });

    // 2026-12-27 minus 89 days = 2026-09-29 => 2026-09-28T16:00:00.000Z
    expect(attemptRecordMapper.listDedupedMistakes90d).toHaveBeenCalledWith(
      'acc_001',
      '2026-09-28T16:00:00.000Z',
      20,
      undefined,
    );
    expect(mediaService.presignReadUrl).not.toHaveBeenCalled();
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({
      attempt_id: 'att_1',
      task_group_title: 'Old Poetry',
      title: 'Test Poem',
      is_task_removed: true,
      is_group_unsubscribed: true,
    });
  });

  it('converts Beijing date filter to UTC half-open range and switches MISTAKES_DEDUPED to FAILED_OR_MISTAKES', async () => {
    const {
      service,
      attemptRecordMapper,
      mediaService,
    } = createRecordMocks();
    attemptRecordMapper.listFilteredKeyset.mockResolvedValue([]);

    await service.listRecords({
      accountId: 'acc_001',
      filter: 'MISTAKES_DEDUPED',
      date: '2026-12-27',
    });

    expect(attemptRecordMapper.listFilteredKeyset).toHaveBeenCalledWith(
      {
        accountId: 'acc_001',
        filter: 'FAILED_OR_MISTAKES',
        startUtc: '2026-12-26T16:00:00.000Z',
        endUtc: '2026-12-27T16:00:00.000Z',
        cursor: null,
        limit: 20,
      },
      undefined,
    );
    expect(mediaService.presignReadUrl).not.toHaveBeenCalled();
  });

  it('throws 404 ATTEMPT_NOT_FOUND when attempt does not belong to account (IDOR safe)', async () => {
    const { service, attemptRecordMapper, mediaService } = createRecordMocks();
    attemptRecordMapper.findByIdAndAccount.mockResolvedValue(null);

    await expect(
      service.getRecordDetail({ accountId: 'acc_other', attemptId: 'att_secret' }),
    ).rejects.toMatchObject({
      statusCode: 404,
      errorCode: 'ATTEMPT_NOT_FOUND',
    });
    expect(mediaService.presignReadUrl).not.toHaveBeenCalled();
  });

  it('returns media_status NONE when there are 0 bound media rows', async () => {
    const {
      service,
      attemptRecordMapper,
      attemptMediaMapper,
      taskMapper,
      taskGroupMapper,
      subscriptionMapper,
      mediaService,
    } = createRecordMocks();
    attemptRecordMapper.findByIdAndAccount.mockResolvedValue(
      makeAttemptRow({
        status: 'SELF_CHECKED',
        ai_score: null,
        ai_passed: null,
        audio_duration_sec: null,
        photo_count: null,
        quota_source: 'NONE',
      }),
    );
    taskMapper.findById.mockResolvedValue(makeTaskRow());
    taskGroupMapper.findById.mockResolvedValue(makeTaskGroupRow());
    subscriptionMapper.findByAccountAndGroup.mockResolvedValue(makeSubscriptionRow());
    attemptMediaMapper.listBoundByAttemptAndAccount.mockResolvedValue([]);

    const detail = await service.getRecordDetail({
      accountId: 'acc_001',
      attemptId: 'att_00000001',
    });

    expect(detail.media_status).toBe('NONE');
    expect(detail.media_urls).toEqual([]);
    expect(detail.consumption).toEqual({
      audio_duration_sec: null,
      photo_count: null,
      quota_source: 'NONE',
    });
    expect(mediaService.presignReadUrl).not.toHaveBeenCalled();
  });

  it('returns media_status EXPIRED and does not presign when any bound media row is cleaned or expired', async () => {
    const {
      service,
      attemptRecordMapper,
      attemptMediaMapper,
      taskMapper,
      taskGroupMapper,
      subscriptionMapper,
      mediaService,
    } = createRecordMocks();
    const now = new Date('2026-12-27T12:00:00.000Z');
    attemptRecordMapper.findByIdAndAccount.mockResolvedValue(makeAttemptRow());
    taskMapper.findById.mockResolvedValue(makeTaskRow());
    taskGroupMapper.findById.mockResolvedValue(makeTaskGroupRow());
    subscriptionMapper.findByAccountAndGroup.mockResolvedValue(makeSubscriptionRow());
    attemptMediaMapper.listBoundByAttemptAndAccount.mockResolvedValue([
      makeMediaRow({ cleaned_at: new Date('2026-12-27T01:00:00.000Z') }),
    ]);

    const cleanedDetail = await service.getRecordDetail({
      accountId: 'acc_001',
      attemptId: 'att_00000001',
      now,
    });
    expect(cleanedDetail.media_status).toBe('EXPIRED');
    expect(cleanedDetail.media_urls).toEqual([]);
    expect(mediaService.presignReadUrl).not.toHaveBeenCalled();

    attemptMediaMapper.listBoundByAttemptAndAccount.mockResolvedValue([
      makeMediaRow({
        cleaned_at: null,
        expires_at: new Date('2026-12-27T12:00:00.000Z'), // <= now
      }),
    ]);

    const expiredDetail = await service.getRecordDetail({
      accountId: 'acc_001',
      attemptId: 'att_00000001',
      now,
    });
    expect(expiredDetail.media_status).toBe('EXPIRED');
    expect(expiredDetail.media_urls).toEqual([]);
    expect(mediaService.presignReadUrl).not.toHaveBeenCalled();
  });

  it('returns media_status AVAILABLE with 180s presigned URLs, removal flags, and structured consumption', async () => {
    const {
      service,
      attemptRecordMapper,
      attemptMediaMapper,
      taskMapper,
      taskGroupMapper,
      subscriptionMapper,
      mediaService,
    } = createRecordMocks();
    const now = new Date('2026-12-27T12:00:00.000Z');
    attemptRecordMapper.findByIdAndAccount.mockResolvedValue(
      makeAttemptRow({
        status: 'MANUAL_PASSED',
        manual_override: true,
        manual_override_reason: 'ASR_MISRECOGNITION',
        manual_override_at: new Date('2026-12-27T09:00:00.000Z'),
        audio_duration_sec: 80,
        photo_count: 2,
        quota_source: 'EXTRA_QUOTA',
      }),
    );
    taskMapper.findById.mockResolvedValue(makeTaskRow({ status: 'REMOVED' }));
    taskGroupMapper.findById.mockResolvedValue(makeTaskGroupRow({ title: 'Removed Set' }));
    subscriptionMapper.findByAccountAndGroup.mockResolvedValue(
      makeSubscriptionRow({ status: 'UNSUBSCRIBED' }),
    );
    attemptMediaMapper.listBoundByAttemptAndAccount.mockResolvedValue([
      makeMediaRow({ sort_order: 1, media_key: 'k/1.m4a', media_type: 'AUDIO' }),
      makeMediaRow({ sort_order: 2, media_key: 'k/2.jpg', media_type: 'IMAGE' }),
    ]);
    mediaService.presignReadUrl
      .mockResolvedValueOnce('https://private.example/k/1.m4a?sig=1')
      .mockResolvedValueOnce('https://private.example/k/2.jpg?sig=2');

    const detail = await service.getRecordDetail({
      accountId: 'acc_001',
      attemptId: 'att_00000001',
      now,
    });

    expect(detail.media_status).toBe('AVAILABLE');
    expect(detail.media_urls).toEqual([
      {
        media_type: 'AUDIO',
        sort_order: 1,
        url: 'https://private.example/k/1.m4a?sig=1',
      },
      {
        media_type: 'IMAGE',
        sort_order: 2,
        url: 'https://private.example/k/2.jpg?sig=2',
      },
    ]);
    expect(mediaService.presignReadUrl).toHaveBeenNthCalledWith(1, 'k/1.m4a', 180);
    expect(mediaService.presignReadUrl).toHaveBeenNthCalledWith(2, 'k/2.jpg', 180);
    expect(detail.is_task_removed).toBe(true);
    expect(detail.is_group_unsubscribed).toBe(true);
    expect(detail.task_group_title).toBe('Removed Set');
    expect(detail.consumption).toEqual({
      audio_duration_sec: 80,
      photo_count: 2,
      quota_source: 'EXTRA_QUOTA',
    });
    expect(detail.manual_override).toBe(true);
    expect(detail.manual_override_reason).toBe('ASR_MISRECOGNITION');
    expect(detail.manual_override_at).toBe('2026-12-27T09:00:00.000Z');
  });
});
