/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { expect, test } from '@playwright/test';
import { createBackendApiCaller } from '../helpers/api';
import {
  expectNoHorizontalOverflow,
  trackRuntimeErrors,
} from '../helpers/ui';
import { loginWithCredentials } from '../fixtures/roles';
import {
  createFreshAccount,
  joinStarterGroup,
  uniqueSuffix,
  type TodayQueueResult,
} from '../fixtures/dataFactory';

interface ProfileResponseBody {
  profile?: {
    account_id?: string;
    nickname?: string | null;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

test.describe('L4 journeys: j6 me settings', () => {
  test('updates profile nickname and study limits through the UI and persists them', async ({
    page,
  }) => {
    const learner = await createFreshAccount();
    const learnerApi = createBackendApiCaller(learner.accessToken);
    const suffix = uniqueSuffix();
    const nickname = `E2E 昵称 ${suffix}`;

    const joined = await joinStarterGroup(learnerApi, 'GRPSTARTCN01');
    expect(joined.taskGroupId).toBe('GRPSTARTCN01');
    expect(joined.isNewSubscription).toBe(true);

    const errors = trackRuntimeErrors(page);
    await loginWithCredentials(page, learner.phone, learner.password);

    const primaryNav = page.getByRole('navigation', { name: 'Primary' });
    await primaryNav.getByRole('button', { name: '我的' }).click();
    await expect(page).toHaveURL(/\/me$/);
    await expect(page.getByText('账号与学习')).toBeVisible();
    await expectNoHorizontalOverflow(page);

    // Wait for MeView's initial profile fetch to settle (fallback name "未登录访客"
    // changes to "用户 <id>" once loaded).
    await expect(page.getByText(/^用户 /)).toBeVisible();

    const profileEntry = page.getByRole('button', { name: /个人资料/ });
    const profileFetch = page.waitForResponse(
      (response) =>
        response.url().endsWith('/api/vipaa/v1/me/profile') &&
        response.request().method() === 'GET' &&
        response.status() === 200,
    );
    await profileEntry.click();
    const profileResponse = await profileFetch;
    await profileResponse.finished();
    await page.waitForTimeout(100);

    await expect(page).toHaveURL(/\/me\/profile$/);
    await expect(page.getByRole('heading', { name: '个人资料' })).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await expect(page.locator('#profile-nickname')).toBeVisible();
    await page.locator('#profile-nickname').fill(nickname);
    await expect(page.locator('#profile-nickname')).toHaveValue(nickname);
    await page.getByRole('button', { name: '保存设置' }).click();
    await expect(page.getByText('已保存', { exact: true })).toBeVisible();

    const profileRes = await learnerApi.get<ProfileResponseBody>(
      '/api/vipaa/v1/me/profile',
    );
    expect(profileRes.status).toBe(200);
    expect(profileRes.body.profile?.nickname).toBe(nickname);

    await page.getByRole('button', { name: '返回' }).click();
    await expect(page).toHaveURL(/\/me$/);
    await expect(page.getByText('账号与学习')).toBeVisible();

    await page.getByRole('button', { name: '学习设置' }).click();
    await expect(page).toHaveURL(/\/me\/study-settings$/);
    await expect(page.getByRole('heading', { name: '学习设置' })).toBeVisible();
    await expectNoHorizontalOverflow(page);

    await page.getByLabel('每日新学上限').fill('1');
    await page.getByLabel('每日复习上限').fill('5');
    await page.getByRole('button', { name: '保存设置' }).click();
    await expect(page.getByText('已保存', { exact: true })).toBeVisible();
    await expectNoHorizontalOverflow(page);

    const queueRes = await learnerApi.get<TodayQueueResult>(
      '/api/vipaa/v1/study/today-queue',
    );
    expect(queueRes.status).toBe(200);
    expect(queueRes.body.dailyNewLimit).toBe(1);
    expect(queueRes.body.dailyReviewLimit).toBe(5);
    expect(queueRes.body.newItems.length).toBeLessThanOrEqual(1);
    expect(queueRes.body.newItems).toHaveLength(1);
    expect(queueRes.body.totalUnstartedNewCount).toBeGreaterThanOrEqual(3);

    expect(errors.pageErrors).toEqual([]);
    expect(errors.consoleErrors).toEqual([]);
  });
});
