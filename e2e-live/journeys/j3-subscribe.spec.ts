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
  createPublishedSingleTaskGroup,
  generateSubscriptionCode,
  uniqueSuffix,
} from '../fixtures/dataFactory';

const STARTER_TITLES = ['小学必背经典古诗词（精选）', '核心英语高频词汇听写（入门）'];

test.describe('L4 journeys: j3 subscribe & library detail', () => {
  test('learner redeems a code, pins/unsubscribes/restores and joins a starter pack', async ({
    page,
  }) => {
    const creator = await createFreshAccount();
    const learner = await createFreshAccount();
    const creatorApi = createBackendApiCaller(creator.accessToken);
    const suffix = uniqueSuffix();
    const groupTitle = `E2E 订阅组 ${suffix}`;

    const setup = await createPublishedSingleTaskGroup(creatorApi, {
      title: groupTitle,
      capability_key: 'voice_recite',
      payload: { reference_text: '春眠不觉晓，处处闻啼鸟。', language: 'zh' },
    });
    const code = await generateSubscriptionCode(
      creatorApi,
      setup.taskGroup.id,
      'SINGLE_USE',
    );
    expect(code.code).toMatch(/^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{8}$/);

    const errors = trackRuntimeErrors(page);
    await loginWithCredentials(page, learner.phone, learner.password);

    const primaryNav = page.getByRole('navigation', { name: 'Primary' });
    await primaryNav.getByRole('button', { name: '任务库' }).click();
    await expect(page).toHaveURL(/\/library$/);
    const enterCodeButton = page.getByRole('button', { name: '输入订阅码' }).first();
    await expect(enterCodeButton).toBeVisible();
    await expectNoHorizontalOverflow(page);

    await enterCodeButton.click();
    const redeemDialog = page.getByRole('dialog', { name: '输入订阅码' });
    await expect(redeemDialog).toBeVisible();
    await redeemDialog.getByPlaceholder('请输入订阅码').fill(code.code);
    await redeemDialog.getByRole('button', { name: '确认加入' }).click();
    await expect(redeemDialog).toBeHidden();
    await expect(page.getByText('已加入任务组')).toBeVisible();
    const shelf = page.locator('main ul').first();
    await expect(shelf.getByText(groupTitle, { exact: true })).toBeVisible();
    await expectNoHorizontalOverflow(page);

    await shelf.getByRole('button', { name: groupTitle }).click();
    await expect(page).toHaveURL(new RegExp(`/library/groups/${setup.taskGroup.id}$`));
    await expect(page.getByRole('heading', { name: groupTitle })).toBeVisible();
    await expect(page.getByText('间隔重复', { exact: true })).toBeVisible();
    await expect(page.getByText('任务数量', { exact: true })).toBeVisible();
    await expect(page.getByText('已掌握', { exact: true })).toBeVisible();
    await expectNoHorizontalOverflow(page);

    // Pin the group.
    await page.getByRole('button', { name: '置顶任务组' }).click();
    await expect(page.getByRole('button', { name: '取消置顶' })).toBeVisible();
    await expect(page.getByText('已置顶', { exact: true })).toBeVisible();
    await expectNoHorizontalOverflow(page);

    // Unsubscribe through the confirmation dialog.
    await page.getByRole('button', { name: '移出任务组' }).click();
    const confirmDialog = page.getByRole('dialog', { name: '确认移出任务组？' });
    await expect(confirmDialog).toBeVisible();
    await confirmDialog.getByRole('button', { name: '确认移出' }).click();
    await expect(confirmDialog).toBeHidden();
    await expect(page.getByRole('button', { name: '恢复学习' })).toBeVisible();
    await expect(page.getByRole('button', { name: '移出任务组' })).toBeHidden();
    await expectNoHorizontalOverflow(page);

    // Restore: unsubscribe clears is_pinned in the database, so the restored group
    // is active again but unpinned (real behavior: 置顶任务组 reappears, not 取消置顶).
    await page.getByRole('button', { name: '恢复学习' }).click();
    await expect(page.getByRole('button', { name: '移出任务组' })).toBeVisible();
    await expect(page.getByRole('button', { name: '置顶任务组' })).toBeVisible();
    await expect(page.getByRole('button', { name: '取消置顶' })).toBeHidden();
    await expectNoHorizontalOverflow(page);

    // Back to the library; the group is still on the shelf.
    await page.getByRole('button', { name: '返回' }).click();
    await expect(page).toHaveURL(/\/library$/);
    await expect(
      page.locator('main ul').first().getByText(groupTitle, { exact: true }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);

    // Official starter pack via the first "一键加入" button.
    const starterSection = page
      .locator('section')
      .filter({ has: page.getByRole('heading', { name: '入门推荐' }) });
    await expect(starterSection).toBeVisible();
    const firstStarter = starterSection.locator('li').first();
    const starterTitle = (await firstStarter.locator('p').first().innerText()).trim();
    expect(STARTER_TITLES).toContain(starterTitle);
    await firstStarter.getByRole('button', { name: '一键加入' }).click();
    await expect(page.getByText('已加入任务组')).toBeVisible();
    await expect(
      page.locator('main ul').first().getByText(starterTitle, { exact: true }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);

    expect(errors.pageErrors).toEqual([]);
    expect(errors.consoleErrors).toEqual([]);
  });
});
