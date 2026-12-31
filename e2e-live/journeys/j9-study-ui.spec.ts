/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { expect, test, type Page } from '@playwright/test';
import {
  createBackendApiCaller,
  type ApiCaller,
  type RegisteredAccount,
} from '../helpers/api';
import { queryRows } from '../helpers/db';
import { toDateKey } from '../helpers/journeys';
import {
  getStubRequests,
  resetStub,
  setAsrNext,
  setVisionNext,
} from '../helpers/stub';
import {
  expectNoHorizontalOverflow,
  trackRuntimeErrors,
} from '../helpers/ui';
import { loginWithCredentials } from '../fixtures/roles';
import {
  addDaysToBeijingDate,
  beijingDateKey,
  createFreshAccount,
  createPublishedSingleTaskGroup,
  generateSubscriptionCode,
  redeemCode,
  uniqueSuffix,
  type CapabilityKey,
  type PublishedTaskGroupSetup,
} from '../fixtures/dataFactory';

// Valid 8x8 solid RGB PNG; decodes through createImageBitmap -> canvas JPEG.
const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEUlEQVR4nGMwTjuDFTEMLQkAuYZZQRPJG+IAAAAASUVORK5CYII=';

const REFERENCE_TEXT = '春眠不觉晓，处处闻啼鸟。';
const VISION_REFERENCE_TEXT = 'apple banana';

const VISION_PASS_ITEMS = [
  { index: 1, expected: 'apple', recognized: 'apple', isCorrect: true },
  { index: 2, expected: 'banana', recognized: 'banana', isCorrect: true },
];

const VISION_HANDWRITING = {
  overallGrade: 'A',
  clarity: 90,
  neatness: 88,
  alignment: 85,
};

interface StudySetup {
  learner: RegisteredAccount;
  learnerApi: ApiCaller;
  setup: PublishedTaskGroupSetup;
}

interface AttemptRow {
  id: string;
  account_id: string;
  task_id: string;
  status: string;
  ai_score: number | null;
  manual_override: boolean;
  [key: string]: unknown;
}

interface TaskProgressRow {
  account_id: string;
  task_id: string;
  status: string;
  completed_review_rounds: number;
  next_due_date: string | Date | null;
  [key: string]: unknown;
}

async function setupLearnerTask(input: {
  title: string;
  capability_key: CapabilityKey;
  payload: Record<string, unknown>;
}): Promise<StudySetup> {
  const creator = await createFreshAccount();
  const learner = await createFreshAccount();
  const creatorApi = createBackendApiCaller(creator.accessToken);
  const learnerApi = createBackendApiCaller(learner.accessToken);
  const setup = await createPublishedSingleTaskGroup(creatorApi, {
    title: input.title,
    capability_key: input.capability_key,
    payload: input.payload,
  });
  const code = await generateSubscriptionCode(
    creatorApi,
    setup.taskGroup.id,
    'SINGLE_USE',
  );
  await redeemCode(learnerApi, code.code);
  return { learner, learnerApi, setup };
}

async function loginAndStartTask(
  page: Page,
  learner: RegisteredAccount,
  taskTitle: string,
  taskId: string,
): Promise<void> {
  await loginWithCredentials(page, learner.phone, learner.password);
  await expect(page.getByText(taskTitle, { exact: true }).first()).toBeVisible();
  const startButton = page.getByRole('button', { name: '开始下一项' });
  await expect(startButton).toBeVisible();
  await expect(startButton).toBeEnabled();
  await expectNoHorizontalOverflow(page);

  await startButton.click();
  await expect(page).toHaveURL(new RegExp(`/study/${taskId}$`));
  await expect(page.getByRole('heading', { name: taskTitle })).toBeVisible();
  await expectNoHorizontalOverflow(page);
}

async function recordAndSubmitVoice(page: Page): Promise<void> {
  await page.getByRole('button', { name: '开始录音' }).click();
  await expect(page.getByText('正在录音…')).toBeVisible();
  // Recording duration must clear the 2s precheck minimum; fake microphone
  // device supplies non-silent audio (RMS >= 0.008) while recording.
  await page.waitForTimeout(2500);
  await page.getByRole('button', { name: '结束录音' }).click();
  await expect(page.getByText('录音已就绪，可试听或提交')).toBeVisible();
  const submit = page.getByRole('button', { name: '提交批改' });
  await expect(submit).toBeEnabled();
  await submit.click();
}

async function latestAttemptForTask(
  accountId: string,
  taskId: string,
): Promise<AttemptRow | undefined> {
  const rows = await queryRows<AttemptRow>(
    `SELECT * FROM vipaa.attempt_records
     WHERE account_id = $1 AND task_id = $2
     ORDER BY created_at DESC
     LIMIT 1`,
    [accountId, taskId],
  );
  return rows[0];
}

async function countAttemptsForTask(
  accountId: string,
  taskId: string,
): Promise<number> {
  const rows = await queryRows<{ count: number; [key: string]: unknown }>(
    `SELECT COUNT(*)::int AS count
     FROM vipaa.attempt_records
     WHERE account_id = $1 AND task_id = $2`,
    [accountId, taskId],
  );
  return rows[0]?.count ?? 0;
}

async function progressForTask(
  accountId: string,
  taskId: string,
): Promise<TaskProgressRow | undefined> {
  const rows = await queryRows<TaskProgressRow>(
    `SELECT * FROM vipaa.task_progress
     WHERE account_id = $1 AND task_id = $2`,
    [accountId, taskId],
  );
  return rows[0];
}

test.describe('L4 journeys: j9 UI study loop', () => {
  test.beforeEach(async () => {
    await resetStub();
  });

  test('voice recite passes via UI: record, grade, DB progress and back to home', async ({
    page,
  }) => {
    const suffix = uniqueSuffix();
    const taskTitle = `E2E 语音背诵 ${suffix}`;
    const { learner, setup } = await setupLearnerTask({
      title: taskTitle,
      capability_key: 'voice_recite',
      payload: { reference_text: REFERENCE_TEXT, language: 'zh' },
    });
    await setAsrNext({ transcript: '春眠不觉晓处处闻啼鸟', usageSeconds: 3 });

    const errors = trackRuntimeErrors(page);
    await loginAndStartTask(page, learner, taskTitle, setup.task.id);

    // Reference text is masked by default and can be revealed.
    await expect(page.getByText('已隐藏原文，专注背诵')).toBeVisible();
    await page.getByRole('button', { name: '显示原文' }).click();
    await expect(page.getByText(REFERENCE_TEXT, { exact: true })).toBeVisible();

    await recordAndSubmitVoice(page);

    await expect(page.getByText('100%', { exact: true })).toBeVisible();
    await expect(page.getByText('本次练习已达标', { exact: true })).toBeVisible();
    await expect(page.getByText(/下次复习日期/)).toBeVisible();
    await expect(page.getByRole('button', { name: '下一项' })).toBeVisible();
    await expect(page.getByRole('button', { name: '再练一次' })).toBeVisible();
    await expectNoHorizontalOverflow(page);

    const latestAttempt = await latestAttemptForTask(learner.userId, setup.task.id);
    expect(latestAttempt).toBeDefined();
    expect(latestAttempt?.status).toBe('PASSED');
    expect(latestAttempt?.ai_score).toBe(100);

    const progress = await progressForTask(learner.userId, setup.task.id);
    expect(progress).toBeDefined();
    expect(progress?.status).toBe('LEARNING');
    expect(progress?.completed_review_rounds).toBe(0);
    const tomorrow = addDaysToBeijingDate(beijingDateKey(), 1);
    expect(toDateKey(progress?.next_due_date)).toBe(tomorrow);

    const stubRequests = await getStubRequests();
    const audioPuts = stubRequests.s3.filter(
      (entry) =>
        entry.method === 'PUT' &&
        typeof entry.key === 'string' &&
        entry.key.startsWith('recite_audio/') &&
        typeof entry.bytes === 'number' &&
        entry.bytes > 0,
    );
    expect(audioPuts.length).toBeGreaterThanOrEqual(1);

    await page.getByRole('button', { name: '下一项' }).click();
    await expect(page).toHaveURL(/\/home$/);
    await expect(page.getByText(/1\s*\/\s*1/).first()).toBeVisible();
    await expectNoHorizontalOverflow(page);

    expect(errors.pageErrors).toEqual([]);
    expect(errors.consoleErrors).toEqual([]);
  });

  test('voice recite fails at 50% and can be manually passed via UI', async ({
    page,
  }) => {
    const suffix = uniqueSuffix();
    const taskTitle = `E2E 语音未达标 ${suffix}`;
    const { learner, setup } = await setupLearnerTask({
      title: taskTitle,
      capability_key: 'voice_recite',
      payload: { reference_text: REFERENCE_TEXT, language: 'zh' },
    });
    // 5 of 10 reference characters differ -> 50% (inside [20, 85) manual override range).
    await setAsrNext({ transcript: '春眠不觉晓琴棋书画诗', usageSeconds: 2 });

    const errors = trackRuntimeErrors(page);
    await loginAndStartTask(page, learner, taskTitle, setup.task.id);
    await recordAndSubmitVoice(page);

    await expect(page.getByText('50%', { exact: true })).toBeVisible();
    await expect(
      page.getByText('本次未达标，可再练一次', { exact: true }),
    ).toBeVisible();
    await expect(page.getByText(/任务仍保留在今日待办中/)).toBeVisible();
    const overrideButton = page.getByRole('button', { name: '人工通过' });
    await expect(overrideButton).toBeVisible();
    await expect(page.getByRole('button', { name: '再练一次' })).toBeVisible();
    await expectNoHorizontalOverflow(page);

    await overrideButton.click();
    const overrideSheet = page.getByRole('dialog', { name: '确认人工通过？' });
    await expect(overrideSheet).toBeVisible();
    await overrideSheet.getByRole('button', { name: '确认通过' }).click();
    await expect(overrideSheet).toBeHidden();

    await expect(page.getByText('已人工通过', { exact: true })).toBeVisible();
    await expect(page.getByText('人工通过', { exact: true })).toBeVisible();
    await expect(page.getByText('50%', { exact: true })).toBeVisible();
    await expect(page.getByText(/任务仍保留在今日待办中/)).toBeHidden();
    await expectNoHorizontalOverflow(page);

    const latestAttempt = await latestAttemptForTask(learner.userId, setup.task.id);
    expect(latestAttempt).toBeDefined();
    expect(latestAttempt?.status).toBe('MANUAL_PASSED');
    expect(latestAttempt?.manual_override).toBe(true);
    expect(latestAttempt?.ai_score).toBe(50);

    const progress = await progressForTask(learner.userId, setup.task.id);
    expect(progress).toBeDefined();
    expect(progress?.status).toBe('LEARNING');
    expect(progress?.completed_review_rounds).toBe(0);
    const tomorrow = addDaysToBeijingDate(beijingDateKey(), 1);
    expect(toDateKey(progress?.next_due_date)).toBe(tomorrow);

    expect(errors.pageErrors).toEqual([]);
    expect(errors.consoleErrors).toEqual([]);
  });

  test('vision dictation passes via UI, handles blurry 422 retry without duplicate attempts', async ({
    page,
  }) => {
    const suffix = uniqueSuffix();
    const taskTitle = `E2E 拍图默写 ${suffix}`;
    const { learner, setup } = await setupLearnerTask({
      title: taskTitle,
      capability_key: 'vision_dictation',
      payload: { reference_text: VISION_REFERENCE_TEXT },
    });
    const setVisionPass = async (): Promise<void> => {
      await setVisionNext({
        readable: true,
        items: VISION_PASS_ITEMS,
        handwriting: VISION_HANDWRITING,
        comment: '书写工整',
      });
    };
    await setVisionPass();

    const errors = trackRuntimeErrors(page);
    await loginAndStartTask(page, learner, taskTitle, setup.task.id);

    const fileInput = page.locator('input[type="file"]');
    const pngBuffer = Buffer.from(TINY_PNG_BASE64, 'base64');
    await fileInput.setInputFiles({
      name: 'answer.png',
      mimeType: 'image/png',
      buffer: pngBuffer,
    });
    await expect(page.getByText('1 / 3', { exact: true })).toBeVisible();
    await expect(page.getByAltText('第 1 张作答照片')).toBeVisible();

    const submit = page.getByRole('button', { name: '提交批改' });
    await expect(submit).toBeEnabled();
    await submit.click();

    await expect(page.getByText('100%', { exact: true })).toBeVisible();
    await expect(page.getByText('书写评级 A', { exact: true })).toBeVisible();
    await expect(page.getByText('书写评语', { exact: true })).toBeVisible();
    await expect(page.getByText('书写工整', { exact: true })).toBeVisible();
    await expectNoHorizontalOverflow(page);

    const firstAttempt = await latestAttemptForTask(learner.userId, setup.task.id);
    expect(firstAttempt).toBeDefined();
    expect(firstAttempt?.status).toBe('PASSED');
    expect(firstAttempt?.ai_score).toBe(100);
    expect(await countAttemptsForTask(learner.userId, setup.task.id)).toBe(1);

    // Retry: reset session, runner remounts with no photos attached.
    await page.getByRole('button', { name: '再练一次' }).click();
    await expect(page.getByText('0 / 3', { exact: true })).toBeVisible();
    await expect(page.getByText('拍照 / 选图')).toBeVisible();

    await fileInput.setInputFiles({
      name: 'answer.png',
      mimeType: 'image/png',
      buffer: pngBuffer,
    });
    await expect(page.getByText('1 / 3', { exact: true })).toBeVisible();

    // Blurry photo: 422 with unreadable index, no attempt created.
    // Backend unreadableIndices are 1-based; the runner maps them to the 0-based
    // photo index, so the first photo gets the amber highlight + `模糊` badge.
    await setVisionNext({ readable: false, unreadableIndices: [1] });
    await page.getByRole('button', { name: '提交批改' }).click();
    await expect(
      page.getByText('部分照片不够清晰，请重拍高亮项').first(),
    ).toBeVisible();
    await expect(page.getByText('模糊', { exact: true })).toBeVisible();
    await expect(
      page.locator('article').filter({ has: page.getByAltText('第 1 张作答照片') }),
    ).toHaveClass(/border-amber-400/);
    await expect(page).toHaveURL(new RegExp(`/study/${setup.task.id}$`));
    expect(await countAttemptsForTask(learner.userId, setup.task.id)).toBe(1);
    await expectNoHorizontalOverflow(page);

    // Same photo resubmitted after stub returns all-correct => new attempt.
    await setVisionPass();
    await page.getByRole('button', { name: '提交批改' }).click();
    await expect(page.getByText('100%', { exact: true })).toBeVisible();
    await expect(page.getByText('书写评级 A', { exact: true })).toBeVisible();
    expect(await countAttemptsForTask(learner.userId, setup.task.id)).toBe(2);
    await expectNoHorizontalOverflow(page);

    // Chromium logs a generic console error for the deliberate 422 blurry
    // response; any other runtime error is still a failure.
    const unexpectedConsoleErrors = errors.consoleErrors.filter(
      (text) =>
        text !==
        'Failed to load resource: the server responded with a status of 422 (Unprocessable Entity)',
    );
    expect(errors.pageErrors).toEqual([]);
    expect(unexpectedConsoleErrors).toEqual([]);
  });
});
