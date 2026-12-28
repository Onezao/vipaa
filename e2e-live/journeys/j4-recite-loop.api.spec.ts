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
  toDateKey,
  type GradingAttemptBody,
  type HeartbeatBody,
  type ManualOverrideBody,
} from '../helpers/journeys';
import { getStubRequests, resetStub, setAsrNext } from '../helpers/stub';
import {
  addDaysToBeijingDate,
  beijingDateKey,
  createFreshAccount,
  createPublishedSingleTaskGroup,
  generateSubscriptionCode,
  getTodayQueue,
  makeIdempotencyKey,
  makeReviewDue,
  presignUpload,
  redeemCode,
  uniqueSuffix,
} from '../fixtures/dataFactory';

const REFERENCE_TEXT = '春眠不觉晓，处处闻啼鸟。';
const FULL_TRANSCRIPT = '春眠不觉晓处处闻啼鸟';
// 10 reference tokens; first 5 equal + last 5 replaced => score 50 (in [20, 85)).
const PARTIAL_TRANSCRIPT = '春眠不觉晓琴棋书画诗';

interface TaskProgressSqlRow {
  status: string;
  completed_review_rounds: number;
  next_due_date: string | Date | null;
  [key: string]: unknown;
}

interface AttemptRecordSqlRow {
  status: string;
  manual_override: boolean;
  ai_score: number | null;
  [key: string]: unknown;
}

interface SubscribedReciteContext {
  learner: RegisteredAccount;
  learnerApi: ApiCaller;
  taskGroupId: string;
  taskId: string;
  stepId: string;
}

async function setupSubscribedReciteTask(): Promise<SubscribedReciteContext> {
  const creator = await createFreshAccount();
  const learner = await createFreshAccount();
  const creatorApi = createBackendApiCaller(creator.accessToken);
  const learnerApi = createBackendApiCaller(learner.accessToken);

  const setup = await createPublishedSingleTaskGroup(creatorApi, {
    title: `E2E 背诵闭环 ${uniqueSuffix()}`,
    capability_key: 'voice_recite',
    payload: { reference_text: REFERENCE_TEXT, language: 'zh' },
  });
  const code = await generateSubscriptionCode(
    creatorApi,
    setup.taskGroup.id,
    'SINGLE_USE',
  );
  await redeemCode(learnerApi, code.code);

  return {
    learner,
    learnerApi,
    taskGroupId: setup.taskGroup.id,
    taskId: setup.task.id,
    stepId: setup.step.id,
  };
}

async function queryTaskProgress(
  accountId: string,
  taskId: string,
): Promise<TaskProgressSqlRow> {
  const rows = await queryRows<TaskProgressSqlRow>(
    `SELECT status, completed_review_rounds, next_due_date
     FROM vipaa.task_progress
     WHERE account_id = $1 AND task_id = $2`,
    [accountId, taskId],
  );
  expect(rows).toHaveLength(1);
  const row = rows[0];
  if (!row) {
    throw new Error(`task_progress row missing for account=${accountId} task=${taskId}`);
  }
  return row;
}

async function countTaskAttempts(accountId: string, taskId: string): Promise<number> {
  const rows = await queryRows<{ count: number | string }>(
    `SELECT COUNT(*)::int AS count
     FROM vipaa.attempt_records
     WHERE account_id = $1 AND task_id = $2`,
    [accountId, taskId],
  );
  return Number(rows[0]?.count ?? 0);
}

function buildReciteCheckBody(
  taskId: string,
  stepId: string,
  idempotencyKey: string,
  mediaKey: string,
): Record<string, unknown> {
  return {
    task_id: taskId,
    step_id: stepId,
    practice_mode: 'PLANNED',
    locale: 'zh-CN',
    idempotency_key: idempotencyKey,
    media_key: mediaKey,
  };
}

test.describe('L4 journeys: j4 voice recite API loop', () => {
  test.beforeEach(async () => {
    await resetStub();
  });

  test('first learn, replay, media reuse, partial fail, manual override, scheduled advance', async () => {
    const { learner, learnerApi, taskGroupId, taskId, stepId } =
      await setupSubscribedReciteTask();
    const today = beijingDateKey();
    const tomorrow = addDaysToBeijingDate(today, 1);
    const dayAfterTomorrowPlus = addDaysToBeijingDate(today, 3);

    // ---------------------------------------------------------------------
    // 1. Today queue includes the newly subscribed task as a NEW item.
    // ---------------------------------------------------------------------
    const queue = await getTodayQueue(learnerApi);
    expect(queue.studyDate).toBe(today);
    expect(queue.dailyNewLimit).toBe(2);
    const newItem = queue.newItems.find((item) => item.taskId === taskId);
    expect(newItem).toBeDefined();
    expect(newItem?.bucket).toBe('NEW');
    expect(newItem?.taskGroupId).toBe(taskGroupId);

    // ---------------------------------------------------------------------
    // 2. Heartbeat is idempotent per batch_id.
    // ---------------------------------------------------------------------
    const batchId = `hb-${uniqueSuffix()}`;
    const heartbeatPayload = { batch_id: batchId, study_date: today, delta_sec: 30 };
    const firstHeartbeat = await learnerApi.post<HeartbeatBody>(
      '/api/vipaa/v1/study/heartbeat',
      heartbeatPayload,
    );
    expect(firstHeartbeat.status).toBe(200);
    expect(firstHeartbeat.body.applied).toBe(true);
    expect(firstHeartbeat.body.duplicated).toBe(false);
    expect(firstHeartbeat.body.studyDate).toBe(today);
    expect(firstHeartbeat.body.effectiveStudySec).toBe(30);

    const replayHeartbeat = await learnerApi.post<HeartbeatBody>(
      '/api/vipaa/v1/study/heartbeat',
      heartbeatPayload,
    );
    expect(replayHeartbeat.status).toBe(200);
    expect(replayHeartbeat.body.duplicated).toBe(true);
    expect(replayHeartbeat.body.applied).toBe(false);
    expect(replayHeartbeat.body.clampedDeltaSec).toBe(0);
    expect(replayHeartbeat.body.effectiveStudySec).toBe(30);

    // ---------------------------------------------------------------------
    // 3. First grading: full transcript -> PASSED, FIRST_LEARN_DONE, due +1d.
    // ---------------------------------------------------------------------
    const firstPresign = await presignUpload(learnerApi, {
      purpose: 'RECITE_AUDIO',
      content_type: 'audio/mp4',
      size_bytes: 1024,
    });
    await setAsrNext({ transcript: FULL_TRANSCRIPT, usageSeconds: 3 });
    const k1 = makeIdempotencyKey('j4-first');
    const firstCheckBody = buildReciteCheckBody(
      taskId,
      stepId,
      k1,
      firstPresign.media_key,
    );
    const firstCheck = await learnerApi.post<GradingAttemptBody>(
      '/api/vipaa/v1/recite/check',
      firstCheckBody,
    );
    expect(firstCheck.status).toBe(200);
    expect(firstCheck.body.status).toBe('PASSED');
    expect(firstCheck.body.passed).toBe(true);
    const firstScore = requireNumber(firstCheck.body.score, 'first score');
    expect(firstScore).toBeGreaterThanOrEqual(85);
    expect(firstScore).toBe(100);
    const firstAttemptId = requireString(firstCheck.body.attemptId, 'first attemptId');
    const firstAdvance = requireProgressAdvance(firstCheck.body, 'first check');
    expect(firstAdvance.outcome).toBe('FIRST_LEARN_DONE');
    expect(firstAdvance.nextDueDate).toBe(tomorrow);
    expect(firstAdvance.nextIntervalDays).toBe(1);

    const progressAfterFirst = await queryTaskProgress(learner.userId, taskId);
    expect(progressAfterFirst.status).toBe('LEARNING');
    expect(Number(progressAfterFirst.completed_review_rounds)).toBe(0);
    expect(toDateKey(progressAfterFirst.next_due_date)).toBe(tomorrow);

    // ---------------------------------------------------------------------
    // 4. Idempotent replay: identical body, no new attempt, no extra ASR call.
    //    (GradingController sends only result.body; there is no `replayed` field.)
    // ---------------------------------------------------------------------
    const asrCallsAfterFirst = (await getStubRequests()).asr.length;
    expect(asrCallsAfterFirst).toBe(1);
    const attemptsAfterFirst = await countTaskAttempts(learner.userId, taskId);
    expect(attemptsAfterFirst).toBe(1);

    const replayCheck = await learnerApi.post<GradingAttemptBody>(
      '/api/vipaa/v1/recite/check',
      firstCheckBody,
    );
    expect(replayCheck.status).toBe(200);
    expect(replayCheck.body).toEqual(firstCheck.body);
    expect(requireString(replayCheck.body.attemptId, 'replayed attemptId')).toBe(
      firstAttemptId,
    );
    expect(await countTaskAttempts(learner.userId, taskId)).toBe(attemptsAfterFirst);
    expect((await getStubRequests()).asr.length).toBe(asrCallsAfterFirst);

    // ---------------------------------------------------------------------
    // 5. Reusing the same media_key with a new idempotency key -> 409.
    // ---------------------------------------------------------------------
    const reuseCheck = await learnerApi.post<GradingAttemptBody>(
      '/api/vipaa/v1/recite/check',
      buildReciteCheckBody(
        taskId,
        stepId,
        makeIdempotencyKey('j4-reuse'),
        firstPresign.media_key,
      ),
    );
    expect(reuseCheck.status).toBe(409);
    expect(reuseCheck.body.error?.code).toBe('MEDIA_KEY_INVALID_OR_USED');

    // ---------------------------------------------------------------------
    // 6. Second grading with a partial transcript -> FAILED in [20, 85).
    //    The first review is not due yet (LEARNING, due tomorrow), so the
    //    actual progress outcome is FREE_PRACTICE_RECORDED (schedule unchanged).
    // ---------------------------------------------------------------------
    const secondPresign = await presignUpload(learnerApi, {
      purpose: 'RECITE_AUDIO',
      content_type: 'audio/mp4',
      size_bytes: 1024,
    });
    await setAsrNext({ transcript: PARTIAL_TRANSCRIPT, usageSeconds: 2 });
    const secondCheck = await learnerApi.post<GradingAttemptBody>(
      '/api/vipaa/v1/recite/check',
      buildReciteCheckBody(
        taskId,
        stepId,
        makeIdempotencyKey('j4-partial'),
        secondPresign.media_key,
      ),
    );
    expect(secondCheck.status).toBe(200);
    expect(secondCheck.body.status).toBe('FAILED');
    expect(secondCheck.body.passed).toBe(false);
    const secondScore = requireNumber(secondCheck.body.score, 'second score');
    expect(secondScore).toBeGreaterThanOrEqual(20);
    expect(secondScore).toBeLessThan(85);
    expect(secondScore).toBe(50);
    const secondAttemptId = requireString(secondCheck.body.attemptId, 'second attemptId');
    const secondAdvance = requireProgressAdvance(secondCheck.body, 'second check');
    expect(secondAdvance.outcome).toBe('FREE_PRACTICE_RECORDED');
    expect(secondAdvance.nextDueDate).toBe(tomorrow);
    expect(secondAdvance.countsTowardPlan).toBe(false);

    const progressAfterSecond = await queryTaskProgress(learner.userId, taskId);
    expect(progressAfterSecond.status).toBe('LEARNING');
    expect(Number(progressAfterSecond.completed_review_rounds)).toBe(0);
    expect(toDateKey(progressAfterSecond.next_due_date)).toBe(tomorrow);

    // ---------------------------------------------------------------------
    // 7. Manual override of the latest FAILED attempt preserves AI evidence and
    //    leaves the not-yet-due schedule untouched (FREE_PRACTICE_RECORDED).
    // ---------------------------------------------------------------------
    const attemptRowsBeforeOverride = await queryRows<AttemptRecordSqlRow>(
      `SELECT status, manual_override, ai_score
       FROM vipaa.attempt_records
       WHERE id = $1`,
      [secondAttemptId],
    );
    expect(attemptRowsBeforeOverride).toHaveLength(1);
    const aiScoreBefore = attemptRowsBeforeOverride[0]?.ai_score;
    expect(aiScoreBefore).toBe(secondScore);
    expect(attemptRowsBeforeOverride[0]?.status).toBe('FAILED');
    expect(attemptRowsBeforeOverride[0]?.manual_override).toBe(false);

    const overrideRes = await learnerApi.post<ManualOverrideBody>(
      `/api/vipaa/v1/attempts/${secondAttemptId}/manual-override`,
      { reason: 'e2e-override' },
    );
    expect(overrideRes.status).toBe(200);
    expect(overrideRes.body).toMatchObject({
      attemptId: secondAttemptId,
      status: 'MANUAL_PASSED',
      manualOverride: true,
    });

    const attemptRowsAfterOverride = await queryRows<AttemptRecordSqlRow>(
      `SELECT status, manual_override, ai_score
       FROM vipaa.attempt_records
       WHERE id = $1`,
      [secondAttemptId],
    );
    expect(attemptRowsAfterOverride).toHaveLength(1);
    expect(attemptRowsAfterOverride[0]?.status).toBe('MANUAL_PASSED');
    expect(attemptRowsAfterOverride[0]?.manual_override).toBe(true);
    expect(attemptRowsAfterOverride[0]?.ai_score).toBe(aiScoreBefore);

    const progressAfterOverride = await queryTaskProgress(learner.userId, taskId);
    expect(progressAfterOverride.status).toBe('LEARNING');
    expect(Number(progressAfterOverride.completed_review_rounds)).toBe(0);
    expect(toDateKey(progressAfterOverride.next_due_date)).toBe(tomorrow);

    // ---------------------------------------------------------------------
    // 8. Time travel: make next_due_date = today -> task shows as REVIEW item.
    // ---------------------------------------------------------------------
    const dueUpdated = await makeReviewDue(learner.userId, taskId, today);
    expect(dueUpdated).toBe(1);
    const dueQueue = await getTodayQueue(learnerApi);
    expect(dueQueue.studyDate).toBe(today);
    const reviewItem = dueQueue.reviewItems.find((item) => item.taskId === taskId);
    expect(reviewItem).toBeDefined();
    expect(reviewItem?.bucket).toBe('REVIEW');
    expect(reviewItem?.nextDueDate).toBe(today);
    expect(dueQueue.newItems.some((item) => item.taskId === taskId)).toBe(false);

    // ---------------------------------------------------------------------
    // 9. Pass the due review -> ADVANCED_NEXT_ROUND, interval 3d, round 1.
    // ---------------------------------------------------------------------
    const thirdPresign = await presignUpload(learnerApi, {
      purpose: 'RECITE_AUDIO',
      content_type: 'audio/mp4',
      size_bytes: 1024,
    });
    await setAsrNext({ transcript: FULL_TRANSCRIPT, usageSeconds: 2 });
    const advanceCheck = await learnerApi.post<GradingAttemptBody>(
      '/api/vipaa/v1/recite/check',
      buildReciteCheckBody(
        taskId,
        stepId,
        makeIdempotencyKey('j4-advance'),
        thirdPresign.media_key,
      ),
    );
    expect(advanceCheck.status).toBe(200);
    expect(advanceCheck.body.status).toBe('PASSED');
    expect(advanceCheck.body.passed).toBe(true);
    expect(requireNumber(advanceCheck.body.score, 'advance score')).toBe(100);
    const advance = requireProgressAdvance(advanceCheck.body, 'advance check');
    expect(advance.outcome).toBe('ADVANCED_NEXT_ROUND');
    expect(advance.nextDueDate).toBe(dayAfterTomorrowPlus);
    expect(advance.nextIntervalDays).toBe(3);

    const progressAfterAdvance = await queryTaskProgress(learner.userId, taskId);
    expect(progressAfterAdvance.status).toBe('LEARNING');
    expect(Number(progressAfterAdvance.completed_review_rounds)).toBe(1);
    expect(toDateKey(progressAfterAdvance.next_due_date)).toBe(dayAfterTomorrowPlus);
  });
});
