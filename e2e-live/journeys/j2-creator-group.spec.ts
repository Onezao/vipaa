/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { expect, test } from '@playwright/test';
import { createBackendApiCaller } from '../helpers/api';
import { queryRows } from '../helpers/db';
import {
  expectNoHorizontalOverflow,
  expectNoRuntimeErrors,
  trackRuntimeErrors,
} from '../helpers/ui';
import { loginWithCredentials } from '../fixtures/roles';
import {
  createFreshAccount,
  fetchGroupTasks,
  publishTaskGroup,
  uniqueSuffix,
} from '../fixtures/dataFactory';

interface TaskGroupStatusRow {
  status: string;
  category: string;
  [key: string]: unknown;
}

function extractGroupId(url: string): string {
  const pathname = new URL(url).pathname;
  const match = /\/create\/groups\/([^/]+)\/tasks$/.exec(pathname);
  if (!match?.[1]) {
    throw new Error(`Unable to extract groupId from URL: ${url}`);
  }
  return decodeURIComponent(match[1]);
}

test.describe('L4 journeys: j2 creator group', () => {
  test('creator creates a group, adds a task, publishes via API and generates a code', async ({
    page,
  }) => {
    const account = await createFreshAccount();
    const creatorApi = createBackendApiCaller(account.accessToken);
    const suffix = uniqueSuffix();
    const groupTitle = `E2E 创作组 ${suffix}`;
    const taskTitle = '静夜思';
    const referenceText = '床前明月光，疑是地上霜。';

    const errors = trackRuntimeErrors(page);
    const httpErrors: string[] = [];
    page.on('response', (response) => {
      const status = response.status();
      if (status >= 400 && !response.url().endsWith('/favicon.ico')) {
        httpErrors.push(`${status} ${response.request().method()} ${response.url()}`);
      }
    });

    await loginWithCredentials(page, account.phone, account.password);
    await expectNoHorizontalOverflow(page);

    const primaryNav = page.getByRole('navigation', { name: 'Primary' });
    await primaryNav.getByRole('button', { name: '创作' }).click();
    await expect(page).toHaveURL(/\/create$/);
    await expect(page.getByText('今日可创建配额')).toBeVisible();
    await expect(page.getByText('还没有创建的任务组')).toBeVisible();
    await expectNoHorizontalOverflow(page);

    await page.getByRole('button', { name: '新建任务组' }).first().click();
    const createDialog = page.getByRole('dialog', { name: '新建任务组' });
    await expect(createDialog).toBeVisible();
    await createDialog.getByPlaceholder('例如：古诗词背诵精选').fill(groupTitle);
    await expect(createDialog.getByRole('button', { name: '间隔重复' })).toBeVisible();
    await createDialog.getByRole('button', { name: '创建并编辑任务' }).click();

    await expect(page).toHaveURL(/\/create\/groups\/[^/]+\/tasks$/);
    const groupId = extractGroupId(page.url());
    await expect(createDialog).toBeHidden();
    await expect(page.getByRole('heading', { name: groupTitle })).toBeVisible();
    await expectNoHorizontalOverflow(page);

    const createdGroupRows = await queryRows<TaskGroupStatusRow>(
      'SELECT status, category FROM vipaa.task_groups WHERE id = $1',
      [groupId],
    );
    expect(createdGroupRows).toHaveLength(1);
    expect(createdGroupRows[0]?.category).toBe('SPACED_REPETITION');
    // Known UI gap: the frontend never calls publishGroup / publish_immediately,
    // so a group created through the UI stays DRAFT.
    expect(createdGroupRows[0]?.status).toBe('DRAFT');

    await page.getByRole('button', { name: '新增任务' }).first().click();
    const taskDialog = page.getByRole('dialog', { name: '新增任务' });
    await expect(taskDialog).toBeVisible();
    await taskDialog.getByPlaceholder('例如：静夜思').fill(taskTitle);
    await expect(taskDialog.getByRole('button', { name: '语音背诵' })).toBeVisible();
    await taskDialog.getByPlaceholder('输入参考原文或题目内容').fill(referenceText);
    await taskDialog.getByRole('button', { name: '保存' }).click();
    await expect(taskDialog).toBeHidden();
    await expect(page.getByText(`1. ${taskTitle}`)).toBeVisible();
    await expectNoHorizontalOverflow(page);

    const groupTasks = await fetchGroupTasks(creatorApi, groupId);
    expect(groupTasks.tasks).toHaveLength(1);
    expect(groupTasks.tasks[0]?.title).toBe(taskTitle);
    const step = groupTasks.tasks[0]?.steps?.[0];
    expect(step?.capability_key).toBe('voice_recite');
    expect(step?.payload.reference_text).toBe(referenceText);

    // Known UI gap (finding): there is no publish control in the frontend, so the
    // publish step is performed through the API with the same account token.
    const published = await publishTaskGroup(creatorApi, groupId);
    expect(published.status).toBe('PUBLISHED');

    await page.getByRole('button', { name: '订阅码' }).click();
    await expect(page).toHaveURL(new RegExp(`/create/groups/${groupId}/codes$`));
    await expect(page.getByRole('heading', { name: '订阅码管理' })).toBeVisible();
    await expectNoHorizontalOverflow(page);

    await page.getByRole('button', { name: '生成订阅码' }).click();
    const codeLocator = page.locator('main li p.font-mono').first();
    await expect(codeLocator).toBeVisible();
    const code = (await codeLocator.innerText()).trim();
    expect(code).toMatch(/^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{8}$/);
    await expect(page.getByText('生效中', { exact: true })).toBeVisible();
    await expectNoHorizontalOverflow(page);

    expect(httpErrors).toEqual([]);
    expectNoRuntimeErrors(errors);
  });
});
