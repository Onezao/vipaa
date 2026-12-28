/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { expect, test, type Locator, type Page } from '@playwright/test';
import { createBackendApiCaller } from '../helpers/api';
import {
  requireNumber,
  requireString,
  type GradingAttemptBody,
  type HeartbeatBody,
  type ManualOverrideBody,
} from '../helpers/journeys';
import {
  expectNoHorizontalOverflow,
  trackRuntimeErrors,
} from '../helpers/ui';
import { loginWithCredentials } from '../fixtures/roles';
import {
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
} from '../fixtures/dataFactory';
import { resetStub, setAsrNext } from '../helpers/stub';

const REFERENCE_TEXT = '床前明月光，疑是地上霜。';
const FULL_TRANSCRIPT = '床前明月光疑是地上霜';
// 10 reference tokens; first 5 equal + last 5 replaced => score 50 (in [20, 85)).
const PARTIAL_TRANSCRIPT = '床前明月光琴棋书画天';

interface StatsOverviewBody {
  total_attempt_count?: number;
  current_streak_days?: number;
  avg_accuracy_30d?: number | null;
  [key: string]: unknown;
}

function statCardValue(page: Page, label: string): Locator {
  return page.getByText(label, { exact: true }).locator('..').locator('p').first();
}

test.describe('L4 journeys: j5 records & stats UI', () => {
  test.beforeEach(async () => {
    await resetStub();
  });

  test('records page shows heatmap, stats, list, detail sheet and manual filter', async ({
    page,
  }) => {
    const creator = await createFreshAccount();
    const learner = await createFreshAccount();
    const creatorApi = createBackendApiCaller(creator.accessToken);
    const learnerApi = createBackendApiCaller(learner.accessToken);
    const suffix = uniqueSuffix();
    const groupTitle = `E2E 记录组 ${suffix}`;
    const taskTitle = `静夜思 ${suffix}`;

    const created = await createTaskGroup(creatorApi, {
      title: groupTitle,
      tasks: [
        {
          title: taskTitle,
          capability_key: 'voice_recite',
          payload: { reference_text: REFERENCE_TEXT, language: 'zh' },
        },
      ],
    });
    await publishTaskGroup(creatorApi, created.taskGroup.id);
    const groupTasks = await fetchGroupTasks(creatorApi, created.taskGroup.id);
    const task = groupTasks.tasks[0];
    const step = task?.steps?.[0];
    if (!task || !step) {
      throw new Error('j5 setup: task/step was not created');
    }
    const code = await generateSubscriptionCode(
      creatorApi,
      created.taskGroup.id,
      'SINGLE_USE',
    );
    await redeemCode(learnerApi, code.code);

    // Attempt 1: full transcript -> 100% PASSED.
    const presign1 = await presignUpload(learnerApi, {
      purpose: 'RECITE_AUDIO',
      content_type: 'audio/mp4',
      size_bytes: 1024,
    });
    await setAsrNext({ transcript: FULL_TRANSCRIPT, usageSeconds: 2 });
    const passedAttempt = await learnerApi.post<GradingAttemptBody>(
      '/api/vipaa/v1/recite/check',
      {
        task_id: task.id,
        step_id: step.id,
        practice_mode: 'PLANNED',
        locale: 'zh-CN',
        idempotency_key: makeIdempotencyKey('j5-pass'),
        media_key: presign1.media_key,
      },
    );
    expect(passedAttempt.status).toBe(200);
    expect(passedAttempt.body.status).toBe('PASSED');
    expect(requireNumber(passedAttempt.body.score, 'j5 passed score')).toBe(100);

    // Attempt 2: partial transcript -> 50% FAILED, then manually overridden.
    const presign2 = await presignUpload(learnerApi, {
      purpose: 'RECITE_AUDIO',
      content_type: 'audio/mp4',
      size_bytes: 1024,
    });
    await setAsrNext({ transcript: PARTIAL_TRANSCRIPT, usageSeconds: 2 });
    const failedAttempt = await learnerApi.post<GradingAttemptBody>(
      '/api/vipaa/v1/recite/check',
      {
        task_id: task.id,
        step_id: step.id,
        practice_mode: 'PLANNED',
        locale: 'zh-CN',
        idempotency_key: makeIdempotencyKey('j5-fail'),
        media_key: presign2.media_key,
      },
    );
    expect(failedAttempt.status).toBe(200);
    expect(failedAttempt.body.status).toBe('FAILED');
    const failedScore = requireNumber(failedAttempt.body.score, 'j5 failed score');
    expect(failedScore).toBeGreaterThanOrEqual(20);
    expect(failedScore).toBeLessThan(85);
    expect(failedScore).toBe(50);
    const failedAttemptId = requireString(
      failedAttempt.body.attemptId,
      'j5 failed attemptId',
    );
    const override = await learnerApi.post<ManualOverrideBody>(
      `/api/vipaa/v1/attempts/${failedAttemptId}/manual-override`,
      { reason: 'e2e-records' },
    );
    expect(override.status).toBe(200);
    expect(override.body).toMatchObject({
      attemptId: failedAttemptId,
      status: 'MANUAL_PASSED',
      manualOverride: true,
    });

    // One 30s heartbeat for today.
    const today = beijingDateKey();
    const heartbeat = await learnerApi.post<HeartbeatBody>(
      '/api/vipaa/v1/study/heartbeat',
      { batch_id: `j5-${suffix}`, study_date: today, delta_sec: 30 },
    );
    expect(heartbeat.status).toBe(200);
    expect(heartbeat.body.applied).toBe(true);

    const overviewRes = await learnerApi.get<StatsOverviewBody>(
      '/api/vipaa/v1/stats/overview?days=100',
    );
    expect(overviewRes.status).toBe(200);
    const overview = overviewRes.body;
    const recordedAttemptCount = overview.total_attempt_count ?? 0;
    const recordedStreak = overview.current_streak_days ?? 0;
    const recordedAvgAccuracy = overview.avg_accuracy_30d ?? null;

    const errors = trackRuntimeErrors(page);
    await loginWithCredentials(page, learner.phone, learner.password);

    const primaryNav = page.getByRole('navigation', { name: 'Primary' });
    await primaryNav.getByRole('button', { name: '我的' }).click();
    await expect(page).toHaveURL(/\/me$/);
    await expect(page.getByText('账号与学习')).toBeVisible();
    await page.getByRole('button', { name: '学习记录' }).click();
    await expect(page).toHaveURL(/\/records$/);

    await expect(page.getByText('学习热力图')).toBeVisible();
    await expect(page.getByText('UTC+8')).toBeVisible();

    // Each completed attempt increments vipaa.daily_study_stats.attempt_count;
    // manual-override does not double-increment, so 2 attempts => 2.
    expect(recordedAttemptCount).toBe(2);
    await expect(statCardValue(page, '累计作答')).toHaveText(String(recordedAttemptCount));

    // Streak is unified with heatmap lighting (>=180s effective or all planned
    // cleared, PRD M4 §4.1); attempt 1 cleared the group's sole planned task, so
    // all_planned_cleared is true and streak is 1.
    expect(recordedStreak).toBe(1);
    await expect(statCardValue(page, '连续打卡')).toHaveText(String(recordedStreak));

    // Average AI accuracy across both scored attempts: round((100 + 50) / 2) = 75%.
    expect(recordedAvgAccuracy).toBe(75);
    await expect(statCardValue(page, '平均准确率')).toHaveText('75%');

    const recordsList = page.locator('main ul').first();
    await expect(recordsList.locator('li')).toHaveCount(2);
    await expect(
      recordsList.getByText(taskTitle, { exact: true }),
    ).toHaveCount(2);
    await expect(recordsList.getByText('已通过', { exact: true })).toHaveCount(1);
    await expect(recordsList.getByText('人工通过', { exact: true })).toHaveCount(1);
    await expect(recordsList.getByText('100%', { exact: true })).toBeVisible();
    await expect(recordsList.getByText('50%', { exact: true })).toBeVisible();
    await expectNoHorizontalOverflow(page);

    // Open the manually overridden record's detail sheet.
    const overriddenItem = recordsList
      .locator('li')
      .filter({ hasText: '人工通过' });
    await expect(overriddenItem).toHaveCount(1);
    await overriddenItem.getByRole('button').click();
    const detailDialog = page.getByRole('dialog', { name: '作答详情' });
    await expect(detailDialog).toBeVisible();
    await expect(detailDialog.getByText('评分', { exact: true })).toBeVisible();
    await expect(detailDialog.getByText('模式', { exact: true })).toBeVisible();
    await expect(detailDialog.getByText('50%', { exact: true })).toBeVisible();
    await expect(
      detailDialog.getByText('任务内容快照', { exact: true }),
    ).toBeVisible();
    await expect(detailDialog.getByText('标题', { exact: true })).toBeVisible();
    await expect(
      detailDialog.getByText(taskTitle, { exact: true }),
    ).toBeVisible();
    await expect(
      detailDialog.getByText('参考原文', { exact: true }),
    ).toBeVisible();
    await expect(
      detailDialog.getByText(REFERENCE_TEXT, { exact: true }),
    ).toBeVisible();
    await expect(detailDialog.getByText('状态', { exact: true })).toBeVisible();
    await expect(
      detailDialog.getByText('人工通过', { exact: true }).first(),
    ).toBeVisible();
    await expect(
      detailDialog.getByText('人工说明: e2e-records', { exact: true }),
    ).toBeVisible();

    await detailDialog.getByRole('button', { name: '关闭' }).click();
    await expect(detailDialog).toBeHidden();

    // Filter pill: only the manually overridden record remains.
    await page.getByRole('tab', { name: '人工通过' }).click();
    await expect(recordsList.locator('li')).toHaveCount(1);
    await expect(
      recordsList.locator('li').getByText('人工通过', { exact: true }),
    ).toBeVisible();
    await expect(
      recordsList.locator('li').getByText('50%', { exact: true }),
    ).toBeVisible();
    await expect(
      recordsList.locator('li').getByText(taskTitle, { exact: true }),
    ).toBeVisible();
    await expect(recordsList.getByText('已通过', { exact: true })).toHaveCount(0);
    await expect(recordsList.getByText('100%', { exact: true })).toHaveCount(0);
    await expectNoHorizontalOverflow(page);

    expect(errors.pageErrors).toEqual([]);
    expect(errors.consoleErrors).toEqual([]);
  });
});
