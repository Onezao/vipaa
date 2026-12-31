/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import crypto from 'node:crypto';
import { expect, test } from '@playwright/test';
import { apiFor } from '../fixtures/roles';
import { createBackendApiCaller } from '../helpers/api';
import {
  beijingDateKey,
  createFreshAccount,
  createPublishedSingleTaskGroup,
  createTaskGroup,
  fetchGroupTasks,
  generateSubscriptionCode,
  presignUpload,
  redeemCode,
  uniqueSuffix,
} from '../fixtures/dataFactory';
import { queryRows } from '../helpers/db';
import { resetStub, setAsrNext } from '../helpers/stub';

let idempotencyCounter = 0;

function makeIdempotencyKey(prefix: string): string {
  idempotencyCounter += 1;
  const suffix = `${Date.now().toString(36)}${idempotencyCounter.toString(36)}${crypto.randomBytes(3).toString('hex')}`;
  return `${prefix}-${suffix}`.slice(0, 64);
}

interface ErrorEnvelope {
  error?: {
    code?: string;
    message?: string;
    details?: unknown;
  };
  [key: string]: unknown;
}

interface ReciteCheckBody extends ErrorEnvelope {
  attemptId?: string;
  status?: string;
  score?: number;
  passed?: boolean;
  hasMistakes?: boolean;
}

interface RecordDetailBody {
  attempt_id?: string;
  status?: string;
  [key: string]: unknown;
}

interface RecordListItem {
  attempt_id?: string;
  [key: string]: unknown;
}

interface RecordsListBody {
  items?: RecordListItem[];
  next_cursor?: string | null;
  [key: string]: unknown;
}

interface LibraryShelfItem {
  taskGroupId?: string;
  [key: string]: unknown;
}

interface LibraryShelfBody {
  active?: LibraryShelfItem[];
  unsubscribed?: LibraryShelfItem[];
  [key: string]: unknown;
}

interface StudyTaskDetailBody {
  taskId?: string;
  taskGroupId?: string;
  taskGroupTitle?: string;
  taskTitle?: string;
  category?: string;
  capabilityKey?: string;
  stepId?: string;
  stepOrder?: number;
  promptText?: string;
  [key: string]: unknown;
}

interface DeferTailBody {
  deferredToTailDate?: string;
  [key: string]: unknown;
}

interface AttemptRecordRow {
  id: string;
  account_id: string;
  status: string;
  manual_override: boolean;
  manual_override_reason: string | null;
  manual_override_at: Date | string | null;
  ai_score: number | null;
  ai_passed: boolean | null;
  has_mistakes: boolean;
  ai_raw_result: unknown;
  created_at: Date | string;
  [key: string]: unknown;
}

interface AttemptMediaRow {
  id: string;
  account_id: string;
  attempt_id: string | null;
  binding_status: string;
  media_key: string;
  [key: string]: unknown;
}

interface TaskProgressRow {
  id: string;
  account_id: string;
  task_group_id: string;
  task_id: string;
  deferred_to_tail_date: string | Date | null;
  deferred_at: Date | string | null;
  updated_at: Date | string;
  [key: string]: unknown;
}

function requireAttemptId(body: { attemptId?: string }, label: string): string {
  const attemptId = body.attemptId;
  if (typeof attemptId !== 'string' || attemptId.length === 0) {
    throw new Error(`${label}: expected attemptId, got ${JSON.stringify(body)}`);
  }
  return attemptId;
}

async function countAttemptsForTask(accountId: string, taskId: string): Promise<number> {
  const rows = await queryRows<{ count: number; [key: string]: unknown }>(
    `SELECT COUNT(*)::int AS count
     FROM vipaa.attempt_records
     WHERE account_id = $1 AND task_id = $2`,
    [accountId, taskId],
  );
  return rows[0]?.count ?? 0;
}

test.describe('L4 security: cross-account isolation (IDOR)', () => {
  test.beforeEach(async () => {
    await resetStub();
  });

  test('creator task-group management rejects cross-account access and keeps data intact', async () => {
    const creator = apiFor('creator');
    const outsider = apiFor('outsider');

    const created = await createTaskGroup(creator, {
      title: 'E2E IDOR creator group',
    });
    const groupId = created.taskGroup.id;
    const basePath = `/api/vipaa/v1/creator/task-groups/${groupId}`;

    const listTasks = await outsider.get<ErrorEnvelope>(`${basePath}/tasks`);
    expect(listTasks.status).toBe(403);
    expect(listTasks.body).toMatchObject({ error: { code: 'TASK_GROUP_FORBIDDEN' } });

    const managementCalls: ReadonlyArray<{
      label: string;
      response: { status: number; body: ErrorEnvelope };
    }> = [
      {
        label: 'publish',
        response: await outsider.post<ErrorEnvelope>(`${basePath}/publish`),
      },
      {
        label: 'takedown',
        response: await outsider.post<ErrorEnvelope>(`${basePath}/takedown`),
      },
      {
        label: 'republish',
        response: await outsider.post<ErrorEnvelope>(`${basePath}/republish`),
      },
      {
        label: 'delete',
        response: await outsider.delete<ErrorEnvelope>(basePath),
      },
      {
        label: 'list codes',
        response: await outsider.get<ErrorEnvelope>(`${basePath}/codes`),
      },
      {
        label: 'generate code',
        response: await outsider.post<ErrorEnvelope>(`${basePath}/codes`, {
          code_type: 'SINGLE_USE',
        }),
      },
      {
        label: 'self-subscribe',
        response: await outsider.post<ErrorEnvelope>(`${basePath}/self-subscribe`),
      },
    ];

    for (const call of managementCalls) {
      expect(call.response.status, call.label).toBe(403);
      expect(call.response.body, call.label).toMatchObject({
        error: { code: 'TASK_GROUP_FORBIDDEN' },
      });
    }

    const creatorView = await fetchGroupTasks(creator, groupId);
    expect(creatorView.taskGroup.id).toBe(groupId);
    expect(creatorView.taskGroup.status).toBe('DRAFT');
    expect(creatorView.tasks).toHaveLength(1);
    expect(creatorView.tasks[0]?.id).toBe(created.tasks[0]?.id);
  });

  test('learning records are isolated per account (detail, override, list)', async () => {
    const creator = apiFor('creator');
    const learner = apiFor('learner');
    const outsider = apiFor('outsider');
    const referenceText = '春眠不觉晓，处处闻啼鸟。';

    const setup = await createPublishedSingleTaskGroup(creator, {
      title: 'E2E IDOR record isolation',
      capability_key: 'voice_recite',
      payload: { reference_text: referenceText, language: 'zh' },
    });
    const code = await generateSubscriptionCode(
      creator,
      setup.taskGroup.id,
      'SINGLE_USE',
    );
    await redeemCode(learner, code.code);

    const presign = await presignUpload(learner, {
      purpose: 'RECITE_AUDIO',
      content_type: 'audio/mp4',
      size_bytes: 1024,
    });
    await setAsrNext({ transcript: referenceText, usageSeconds: 1 });
    const checkRes = await learner.post<ReciteCheckBody>(
      '/api/vipaa/v1/recite/check',
      {
        task_id: setup.task.id,
        step_id: setup.step.id,
        practice_mode: 'PLANNED',
        locale: 'zh-CN',
        idempotency_key: makeIdempotencyKey('idor-record'),
        media_key: presign.media_key,
      },
    );
    expect(checkRes.status).toBe(200);
    expect(checkRes.body.status).toBe('PASSED');
    const attemptId = requireAttemptId(checkRes.body, 'learner recite check');

    const beforeRows = await queryRows<AttemptRecordRow>(
      'SELECT * FROM vipaa.attempt_records WHERE id = $1',
      [attemptId],
    );
    expect(beforeRows).toHaveLength(1);
    const beforeRow = beforeRows[0];
    if (!beforeRow) {
      throw new Error(`attempt_records row ${attemptId} not found after grading`);
    }

    const outsiderDetail = await outsider.get<ErrorEnvelope>(
      `/api/vipaa/v1/records/${attemptId}`,
    );
    expect(outsiderDetail.status).toBe(404);
    expect(outsiderDetail.body).toMatchObject({
      error: { code: 'ATTEMPT_NOT_FOUND' },
    });

    const creatorDetail = await creator.get<ErrorEnvelope>(
      `/api/vipaa/v1/records/${attemptId}`,
    );
    expect(creatorDetail.status).toBe(404);
    expect(creatorDetail.body).toMatchObject({
      error: { code: 'ATTEMPT_NOT_FOUND' },
    });

    const learnerDetail = await learner.get<RecordDetailBody>(
      `/api/vipaa/v1/records/${attemptId}`,
    );
    expect(learnerDetail.status).toBe(200);
    expect(learnerDetail.body.attempt_id).toBe(attemptId);
    expect(learnerDetail.body.status).toBe('PASSED');

    const outsiderOverride = await outsider.post<ErrorEnvelope>(
      `/api/vipaa/v1/attempts/${attemptId}/manual-override`,
      { reason: 'e2e-idor' },
    );
    expect(outsiderOverride.status).toBe(404);
    expect(outsiderOverride.body).toMatchObject({
      error: { code: 'ATTEMPT_NOT_FOUND' },
    });

    const afterRows = await queryRows<AttemptRecordRow>(
      'SELECT * FROM vipaa.attempt_records WHERE id = $1',
      [attemptId],
    );
    expect(afterRows).toHaveLength(1);
    expect(afterRows[0]).toEqual(beforeRow);

    const outsiderList = await outsider.get<RecordsListBody>(
      '/api/vipaa/v1/records?limit=20',
    );
    expect(outsiderList.status).toBe(200);
    expect(Array.isArray(outsiderList.body.items)).toBe(true);
    const listedAttemptIds = (outsiderList.body.items ?? []).map(
      (item) => item.attempt_id,
    );
    expect(listedAttemptIds).not.toContain(attemptId);
  });

  test('unsubscribed accounts cannot grade or restart another creator task', async () => {
    const creator = apiFor('creator');
    const outsider = apiFor('outsider');

    const setup = await createPublishedSingleTaskGroup(creator, {
      title: 'E2E IDOR unsubscribed caller',
      capability_key: 'voice_recite',
      payload: { reference_text: '春眠不觉晓，处处闻啼鸟。', language: 'zh' },
    });

    const outsiderPresign = await presignUpload(outsider, {
      purpose: 'RECITE_AUDIO',
      content_type: 'audio/mp4',
      size_bytes: 1024,
    });

    const reciteRes = await outsider.post<ErrorEnvelope>(
      '/api/vipaa/v1/recite/check',
      {
        task_id: setup.task.id,
        step_id: setup.step.id,
        practice_mode: 'PLANNED',
        locale: 'zh-CN',
        idempotency_key: makeIdempotencyKey('idor-unsub'),
        media_key: outsiderPresign.media_key,
      },
    );
    expect(reciteRes.status).toBe(403);
    expect(reciteRes.body).toMatchObject({ error: { code: 'FORBIDDEN' } });

    const visionRes = await outsider.post<ErrorEnvelope>(
      '/api/vipaa/v1/vision/dictation/check',
      {
        task_id: setup.task.id,
        step_id: setup.step.id,
        practice_mode: 'PLANNED',
        locale: 'zh-CN',
        idempotency_key: makeIdempotencyKey('idor-unsub-vision'),
        media_keys: ['not-a-real-key'],
      },
    );
    expect(visionRes.status).toBe(403);
    expect(visionRes.body).toMatchObject({ error: { code: 'FORBIDDEN' } });

    const restartRes = await outsider.post<ErrorEnvelope>(
      `/api/vipaa/v1/study/tasks/${setup.task.id}/restart-review`,
    );
    expect(restartRes.status).toBe(403);
    expect(restartRes.body).toMatchObject({
      error: { code: 'TASK_GROUP_NOT_SUBSCRIBED' },
    });
  });

  test('cross-account media keys cannot be consumed', async () => {
    const creator = apiFor('creator');
    const learner = apiFor('learner');

    const setup = await createPublishedSingleTaskGroup(creator, {
      title: 'E2E IDOR cross-account media',
      capability_key: 'voice_recite',
      payload: { reference_text: '春眠不觉晓，处处闻啼鸟。', language: 'zh' },
    });
    const code = await generateSubscriptionCode(
      creator,
      setup.taskGroup.id,
      'SINGLE_USE',
    );
    await redeemCode(learner, code.code);

    const creatorPresign = await presignUpload(creator, {
      purpose: 'RECITE_AUDIO',
      content_type: 'audio/mp4',
      size_bytes: 1024,
    });

    const mediaRowsBefore = await queryRows<AttemptMediaRow>(
      `SELECT id, account_id, attempt_id, binding_status, media_key
       FROM vipaa.attempt_media
       WHERE media_key = $1`,
      [creatorPresign.media_key],
    );
    expect(mediaRowsBefore).toHaveLength(1);
    expect(mediaRowsBefore[0]?.binding_status).toBe('PENDING');
    expect(mediaRowsBefore[0]?.attempt_id).toBeNull();
    expect(mediaRowsBefore[0]?.account_id).toBe(creator.account.userId);

    const attemptsBefore = await countAttemptsForTask(
      learner.account.userId,
      setup.task.id,
    );

    const reciteRes = await learner.post<ErrorEnvelope>(
      '/api/vipaa/v1/recite/check',
      {
        task_id: setup.task.id,
        step_id: setup.step.id,
        practice_mode: 'PLANNED',
        locale: 'zh-CN',
        idempotency_key: makeIdempotencyKey('idor-media'),
        media_key: creatorPresign.media_key,
      },
    );
    expect(reciteRes.status).toBe(409);
    expect(reciteRes.body).toMatchObject({
      error: { code: 'MEDIA_KEY_INVALID_OR_USED' },
    });

    const mediaRowsAfter = await queryRows<AttemptMediaRow>(
      `SELECT id, account_id, attempt_id, binding_status, media_key
       FROM vipaa.attempt_media
       WHERE media_key = $1`,
      [creatorPresign.media_key],
    );
    expect(mediaRowsAfter).toHaveLength(1);
    expect(mediaRowsAfter[0]?.binding_status).toBe('PENDING');
    expect(mediaRowsAfter[0]?.attempt_id).toBeNull();
    expect(mediaRowsAfter[0]?.account_id).toBe(creator.account.userId);

    const attemptsAfter = await countAttemptsForTask(
      learner.account.userId,
      setup.task.id,
    );
    expect(attemptsAfter).toBe(attemptsBefore);
  });

  test('defer-tail rejects unsubscribed outsider and keeps learner task_progress intact', async () => {
    const creator = apiFor('creator');
    const learner = apiFor('learner');
    const outsider = apiFor('outsider');

    const setup = await createPublishedSingleTaskGroup(creator, {
      title: 'E2E IDOR defer-tail isolation',
      capability_key: 'voice_recite',
      payload: { reference_text: '春眠不觉晓，处处闻啼鸟。', language: 'zh' },
    });
    const code = await generateSubscriptionCode(
      creator,
      setup.taskGroup.id,
      'SINGLE_USE',
    );
    await redeemCode(learner, code.code);
    const today = beijingDateKey();

    const learnerDefer = await learner.post<DeferTailBody>(
      `/api/vipaa/v1/study/tasks/${setup.task.id}/defer-tail`,
      { task_group_id: setup.taskGroup.id },
    );
    expect(learnerDefer.status).toBe(200);
    expect(learnerDefer.body.deferredToTailDate).toBe(today);

    const learnerRowsBefore = await queryRows<TaskProgressRow>(
      'SELECT * FROM vipaa.task_progress WHERE account_id = $1 AND task_id = $2',
      [learner.account.userId, setup.task.id],
    );
    expect(learnerRowsBefore).toHaveLength(1);
    const learnerRowBefore = learnerRowsBefore[0];
    if (!learnerRowBefore) {
      throw new Error('learner task_progress row missing after defer-tail');
    }

    const outsiderDefer = await outsider.post<ErrorEnvelope>(
      `/api/vipaa/v1/study/tasks/${setup.task.id}/defer-tail`,
      { task_group_id: setup.taskGroup.id },
    );
    expect(outsiderDefer.status).toBe(403);
    expect(outsiderDefer.body).toMatchObject({
      error: { code: 'TASK_GROUP_NOT_SUBSCRIBED' },
    });

    const learnerRowsAfter = await queryRows<TaskProgressRow>(
      'SELECT * FROM vipaa.task_progress WHERE account_id = $1 AND task_id = $2',
      [learner.account.userId, setup.task.id],
    );
    expect(learnerRowsAfter).toHaveLength(1);
    expect(learnerRowsAfter[0]).toEqual(learnerRowBefore);

    const outsiderRows = await queryRows<TaskProgressRow>(
      'SELECT * FROM vipaa.task_progress WHERE account_id = $1 AND task_id = $2',
      [outsider.account.userId, setup.task.id],
    );
    expect(outsiderRows).toHaveLength(0);
  });

  test('library subscriptions shelf and unsubscribe are isolated per account', async () => {
    const creator = apiFor('creator');
    const learner = apiFor('learner');
    const outsider = apiFor('outsider');

    const setup = await createPublishedSingleTaskGroup(creator, {
      title: 'E2E IDOR library shelf',
      capability_key: 'voice_recite',
      payload: { reference_text: '春眠不觉晓，处处闻啼鸟。', language: 'zh' },
    });
    const groupId = setup.taskGroup.id;
    const code = await generateSubscriptionCode(creator, groupId, 'SINGLE_USE');
    await redeemCode(learner, code.code);

    const outsiderShelf = await outsider.get<LibraryShelfBody>(
      '/api/vipaa/v1/library/subscriptions',
    );
    expect(outsiderShelf.status).toBe(200);
    const outsiderActiveIds = (outsiderShelf.body.active ?? []).map(
      (item) => item.taskGroupId,
    );
    const outsiderUnsubscribedIds = (outsiderShelf.body.unsubscribed ?? []).map(
      (item) => item.taskGroupId,
    );
    expect(outsiderActiveIds).not.toContain(groupId);
    expect(outsiderUnsubscribedIds).not.toContain(groupId);

    const outsiderUnsubscribe = await outsider.delete<ErrorEnvelope>(
      `/api/vipaa/v1/library/subscriptions/${groupId}`,
    );
    expect(outsiderUnsubscribe.status).toBe(404);
    expect(outsiderUnsubscribe.body).toMatchObject({
      error: { code: 'SUBSCRIPTION_NOT_FOUND' },
    });

    const learnerShelf = await learner.get<LibraryShelfBody>(
      '/api/vipaa/v1/library/subscriptions',
    );
    expect(learnerShelf.status).toBe(200);
    const learnerActiveIds = (learnerShelf.body.active ?? []).map(
      (item) => item.taskGroupId,
    );
    expect(learnerActiveIds).toContain(groupId);
  });

  test('study task detail requires subscription and never leaks task answers', async () => {
    const creator = await createFreshAccount();
    const learner = await createFreshAccount();
    const outsider = await createFreshAccount();
    const creatorApi = createBackendApiCaller(creator.accessToken);
    const learnerApi = createBackendApiCaller(learner.accessToken);
    const outsiderApi = createBackendApiCaller(outsider.accessToken);
    const suffix = uniqueSuffix();
    const groupTitle = `E2E IDOR study detail ${suffix}`;
    const referenceText = '春眠不觉晓，处处闻啼鸟。';

    const setup = await createPublishedSingleTaskGroup(creatorApi, {
      title: groupTitle,
      capability_key: 'voice_recite',
      payload: { reference_text: referenceText, language: 'zh' },
    });
    const code = await generateSubscriptionCode(
      creatorApi,
      setup.taskGroup.id,
      'SINGLE_USE',
    );
    await redeemCode(learnerApi, code.code);

    const detailPath = `/api/vipaa/v1/study/tasks/${setup.task.id}`;

    const learnerDetail = await learnerApi.get<StudyTaskDetailBody>(detailPath);
    expect(learnerDetail.status).toBe(200);
    expect(learnerDetail.body).toMatchObject({
      taskId: setup.task.id,
      taskGroupId: setup.taskGroup.id,
      taskGroupTitle: groupTitle,
      taskTitle: groupTitle,
      capabilityKey: 'voice_recite',
      stepId: setup.step.id,
      promptText: referenceText,
    });
    const detailKeys = Object.keys(learnerDetail.body);
    expect(detailKeys).not.toContain('payload');
    expect(detailKeys).not.toContain('blanks');
    expect(detailKeys).not.toContain('expected_answers');
    expect(JSON.stringify(learnerDetail.body)).not.toContain('expected_answers');
    expect(JSON.stringify(learnerDetail.body)).not.toContain('"payload"');

    const outsiderDetail = await outsiderApi.get<ErrorEnvelope>(detailPath);
    expect(outsiderDetail.status).toBe(403);
    expect(outsiderDetail.body).toMatchObject({ error: { code: 'FORBIDDEN' } });

    const missingDetail = await learnerApi.get<ErrorEnvelope>(
      '/api/vipaa/v1/study/tasks/TSKNOTFND001',
    );
    expect(missingDetail.status).toBe(404);
    expect(missingDetail.body).toMatchObject({ error: { code: 'TASK_NOT_FOUND' } });
  });
});
