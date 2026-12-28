/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { expect, test } from '@playwright/test';
import {
  createBackendApiCaller,
  type ApiCaller,
  type RegisteredAccount,
} from '../helpers/api';
import { queryRows } from '../helpers/db';
import {
  requireNumber,
  requireProgressAdvance,
  requireString,
  type GradingAttemptBody,
  type ManualOverrideBody,
} from '../helpers/journeys';
import {
  getStubRequests,
  resetStub,
  setVisionNext,
} from '../helpers/stub';
import {
  addDaysToBeijingDate,
  beijingDateKey,
  createFreshAccount,
  createTaskGroup,
  fetchGroupTasks,
  generateSubscriptionCode,
  makeIdempotencyKey,
  presignUpload,
  publishTaskGroup,
  redeemCode,
  uniqueSuffix,
  type CapabilityKey,
  type CreateTaskGroupResult,
} from '../fixtures/dataFactory';

interface DailyQuotaSqlRow {
  photo_used_count: number | string;
  blurry_free_retry_count: number | string;
  [key: string]: unknown;
}

interface VisionGroupSetup {
  creatorApi: ApiCaller;
  taskGroupId: string;
  taskId: string;
  stepId: string;
}

async function createVisionGroup(
  creatorApi: ApiCaller,
  capabilityKey: CapabilityKey,
  taskTitle: string,
  payload: Record<string, unknown>,
): Promise<Omit<VisionGroupSetup, 'creatorApi'>> {
  const created: CreateTaskGroupResult = await createTaskGroup(creatorApi, {
    title: `E2E 视觉组 ${uniqueSuffix()}`,
    tasks: [{ title: taskTitle, capability_key: capabilityKey, payload }],
  });
  const published = await publishTaskGroup(creatorApi, created.taskGroup.id);
  expect(published.status).toBe('PUBLISHED');
  const groupTasks = await fetchGroupTasks(creatorApi, created.taskGroup.id);
  const task = groupTasks.tasks[0];
  const step = task?.steps?.[0];
  if (!task || !step) {
    throw new Error('vision setup: task/step was not created');
  }
  return { taskGroupId: created.taskGroup.id, taskId: task.id, stepId: step.id };
}

async function subscribeWithNewCode(
  creatorApi: ApiCaller,
  learnerApi: ApiCaller,
  taskGroupId: string,
): Promise<void> {
  const code = await generateSubscriptionCode(creatorApi, taskGroupId, 'SINGLE_USE');
  await redeemCode(learnerApi, code.code);
}

async function presignTwoPhotos(api: ApiCaller): Promise<[string, string]> {
  const first = await presignUpload(api, {
    purpose: 'VISION_PHOTO',
    content_type: 'image/jpeg',
    size_bytes: 1024,
  });
  const second = await presignUpload(api, {
    purpose: 'VISION_PHOTO',
    content_type: 'image/jpeg',
    size_bytes: 1024,
  });
  expect(first.media_key).not.toBe(second.media_key);
  return [first.media_key, second.media_key];
}

async function queryPhotoCount(accountId: string, today: string): Promise<number> {
  const rows = await queryRows<DailyQuotaSqlRow>(
    `SELECT photo_used_count, blurry_free_retry_count
     FROM vipaa.daily_ai_quotas
     WHERE account_id = $1 AND quota_date = $2::date`,
    [accountId, today],
  );
  return Number(rows[0]?.photo_used_count ?? 0);
}

async function countAccountAttempts(accountId: string): Promise<number> {
  const rows = await queryRows<{ count: number | string }>(
    `SELECT COUNT(*)::int AS count
     FROM vipaa.attempt_records
     WHERE account_id = $1`,
    [accountId],
  );
  return Number(rows[0]?.count ?? 0);
}

function buildDictationBody(
  taskId: string,
  stepId: string,
  idempotencyKey: string,
  mediaKeys: string[],
): Record<string, unknown> {
  return {
    task_id: taskId,
    step_id: stepId,
    practice_mode: 'PLANNED',
    locale: 'zh-CN',
    idempotency_key: idempotencyKey,
    media_keys: mediaKeys,
  };
}

test.describe('L4 journeys: j7 vision grading API', () => {
  test.beforeEach(async () => {
    await resetStub();
  });

  test('grades dictation (pass, fail+override, blurry replay, input validation)', async () => {
    const creator: RegisteredAccount = await createFreshAccount();
    const learner: RegisteredAccount = await createFreshAccount();
    const learner2: RegisteredAccount = await createFreshAccount();
    const creatorApi = createBackendApiCaller(creator.accessToken);
    const learnerApi = createBackendApiCaller(learner.accessToken);
    const learner2Api = createBackendApiCaller(learner2.accessToken);

    const setup = await createVisionGroup(
      creatorApi,
      'vision_dictation',
      '听写',
      { reference_text: 'apple banana' },
    );
    await subscribeWithNewCode(creatorApi, learnerApi, setup.taskGroupId);
    await subscribeWithNewCode(creatorApi, learner2Api, setup.taskGroupId);

    const today = beijingDateKey();
    const photoUsedBefore = await queryPhotoCount(learner.userId, today);

    // ---------------------------------------------------------------------
    // 3. All correct: 100% PASSED, FIRST_LEARN_DONE, photo quota +2.
    // ---------------------------------------------------------------------
    const [passKey1, passKey2] = await presignTwoPhotos(learnerApi);
    await setVisionNext({
      readable: true,
      items: [
        { index: 1, expected: 'apple', recognized: 'apple', isCorrect: true },
        { index: 2, expected: 'banana', recognized: 'banana', isCorrect: true },
      ],
    });
    const passRes = await learnerApi.post<GradingAttemptBody>(
      '/api/vipaa/v1/vision/dictation/check',
      buildDictationBody(
        setup.taskId,
        setup.stepId,
        makeIdempotencyKey('j7-pass'),
        [passKey1, passKey2],
      ),
    );
    expect(passRes.status).toBe(200);
    expect(passRes.body.status).toBe('PASSED');
    expect(requireNumber(passRes.body.score, 'vision pass score')).toBe(100);
    expect(passRes.body.passed).toBe(true);
    const passAdvance = requireProgressAdvance(passRes.body, 'vision pass');
    expect(passAdvance.outcome).toBe('FIRST_LEARN_DONE');
    expect(passAdvance.nextDueDate).toBe(addDaysToBeijingDate(today, 1));

    const photoUsedAfter = await queryPhotoCount(learner.userId, today);
    expect(photoUsedAfter - photoUsedBefore).toBe(2);
    expect(photoUsedAfter).toBe(2);

    // ---------------------------------------------------------------------
    // 4. Half wrong on a second account: 50% FAILED, then manual override.
    // ---------------------------------------------------------------------
    const [failKey1, failKey2] = await presignTwoPhotos(learner2Api);
    await setVisionNext({
      readable: true,
      items: [
        { index: 1, expected: 'apple', recognized: 'apple', isCorrect: true },
        { index: 2, expected: 'banana', recognized: 'banan', isCorrect: false },
      ],
    });
    const failRes = await learner2Api.post<GradingAttemptBody>(
      '/api/vipaa/v1/vision/dictation/check',
      buildDictationBody(
        setup.taskId,
        setup.stepId,
        makeIdempotencyKey('j7-fail'),
        [failKey1, failKey2],
      ),
    );
    expect(failRes.status).toBe(200);
    expect(failRes.body.status).toBe('FAILED');
    expect(requireNumber(failRes.body.score, 'vision fail score')).toBe(50);
    expect(failRes.body.passed).toBe(false);
    expect(failRes.body.hasMistakes).toBe(true);
    expect(failRes.body.wrongItems).toHaveLength(1);
    expect(failRes.body.wrongItems?.[0]).toMatchObject({
      expected: 'banana',
      recognized: 'banan',
    });
    const failAttemptId = requireString(failRes.body.attemptId, 'vision fail attemptId');
    const overrideRes = await learner2Api.post<ManualOverrideBody>(
      `/api/vipaa/v1/attempts/${failAttemptId}/manual-override`,
      { reason: 'e2e-vision' },
    );
    expect(overrideRes.status).toBe(200);
    expect(overrideRes.body).toMatchObject({
      attemptId: failAttemptId,
      status: 'MANUAL_PASSED',
      manualOverride: true,
    });

    // ---------------------------------------------------------------------
    // 5. Blurry image: 422, idempotent replay, no extra VLM call/attempt.
    // ---------------------------------------------------------------------
    const attemptsBeforeBlurry = await countAccountAttempts(learner.userId);
    expect(attemptsBeforeBlurry).toBe(1);
    const [blurryKey1, blurryKey2] = await presignTwoPhotos(learnerApi);
    await setVisionNext({ readable: false, unreadableIndices: [2] });
    const blurryBody = buildDictationBody(
      setup.taskId,
      setup.stepId,
      makeIdempotencyKey('j7-blurry'),
      [blurryKey1, blurryKey2],
    );
    const visionCallsBeforeBlurry = (await getStubRequests()).vision.length;

    const blurryRes = await learnerApi.post<GradingAttemptBody>(
      '/api/vipaa/v1/vision/dictation/check',
      blurryBody,
    );
    expect(blurryRes.status).toBe(422);
    expect(blurryRes.body).toMatchObject({
      error: {
        code: 'IMAGE_UNREADABLE_BLURRY',
        details: { unreadableIndices: [2], blurryCount: 1 },
      },
    });

    const visionCallsAfterBlurry = (await getStubRequests()).vision.length;
    expect(visionCallsAfterBlurry).toBe(visionCallsBeforeBlurry + 1);

    const blurryReplay = await learnerApi.post<GradingAttemptBody>(
      '/api/vipaa/v1/vision/dictation/check',
      blurryBody,
    );
    expect(blurryReplay.status).toBe(422);
    expect(blurryReplay.body).toEqual(blurryRes.body);
    expect((await getStubRequests()).vision.length).toBe(visionCallsAfterBlurry);
    expect(await countAccountAttempts(learner.userId)).toBe(attemptsBeforeBlurry);

    // ---------------------------------------------------------------------
    // 6. Request validation: media_keys length must be 1..3.
    // ---------------------------------------------------------------------
    const emptyKeys = await learnerApi.post<GradingAttemptBody>(
      '/api/vipaa/v1/vision/dictation/check',
      buildDictationBody(
        setup.taskId,
        setup.stepId,
        makeIdempotencyKey('j7-empty'),
        [],
      ),
    );
    expect(emptyKeys.status).toBe(400);
    expect(emptyKeys.body.error?.code).toBe('VALIDATION_ERROR');

    const tooManyKeys = await learnerApi.post<GradingAttemptBody>(
      '/api/vipaa/v1/vision/dictation/check',
      buildDictationBody(
        setup.taskId,
        setup.stepId,
        makeIdempotencyKey('j7-toomany'),
        ['k1', 'k2', 'k3', 'k4'],
      ),
    );
    expect(tooManyKeys.status).toBe(400);
    expect(tooManyKeys.body.error?.code).toBe('VALIDATION_ERROR');
  });

  test('vision_blanks with empty blanks array fails step payload validation', async () => {
    const creator: RegisteredAccount = await createFreshAccount();
    const learner: RegisteredAccount = await createFreshAccount();
    const creatorApi = createBackendApiCaller(creator.accessToken);
    const learnerApi = createBackendApiCaller(learner.accessToken);

    const setup = await createVisionGroup(
      creatorApi,
      'vision_blanks',
      '填空',
      { blanks: [] },
    );
    await subscribeWithNewCode(creatorApi, learnerApi, setup.taskGroupId);

    const presign = await presignUpload(learnerApi, {
      purpose: 'VISION_PHOTO',
      content_type: 'image/jpeg',
      size_bytes: 1024,
    });
    const res = await learnerApi.post<GradingAttemptBody>(
      '/api/vipaa/v1/vision/blanks/check',
      buildDictationBody(
        setup.taskId,
        setup.stepId,
        makeIdempotencyKey('j7-blanks'),
        [presign.media_key],
      ),
    );
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({
      error: { code: 'INVALID_STEP_PAYLOAD' },
    });
    expect((await getStubRequests()).vision).toHaveLength(0);
    expect(await countAccountAttempts(learner.userId)).toBe(0);
  });
});
