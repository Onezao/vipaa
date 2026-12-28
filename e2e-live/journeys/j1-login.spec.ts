/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { expect, test } from '@playwright/test';
import { createFreshAccount } from '../fixtures/dataFactory';
import {
  expectNoHorizontalOverflow,
  trackRuntimeErrors,
} from '../helpers/ui';

const WRONG_PASSWORD = 'WrongPassw0rd!';

test.describe('L4 journeys: j1 login / logout', () => {
  test('rejects wrong password, logs in with the right one, logs out and guards /home', async ({
    page,
  }) => {
    const account = await createFreshAccount();
    const errors = trackRuntimeErrors(page);

    await page.goto('/auth/login');
    await expect(page.getByRole('main').getByRole('heading', { name: '登录' })).toBeVisible();
    await expect(page.locator('#login-account')).toBeVisible();
    await expect(page.locator('#login-password')).toBeVisible();
    await expectNoHorizontalOverflow(page);

    await page.locator('#login-account').fill(account.phone);
    await page.locator('#login-password').fill(WRONG_PASSWORD);
    const submit = page.getByRole('button', { name: '登录' });
    await expect(submit).toBeEnabled();
    await submit.click();

    await expect(page).toHaveURL(/\/auth\/login$/);
    const alert = page.getByRole('alert');
    await expect(alert).toBeVisible();
    // Backend auth-core ApiError message surfaces verbatim in the login form alert.
    await expect(alert).toContainText('Invalid credentials');
    await expect(page.locator('#login-account')).toHaveValue(account.phone);
    await expectNoHorizontalOverflow(page);

    await page.locator('#login-password').fill(account.password);
    await expect(submit).toBeEnabled();
    await submit.click();

    await expect(page).toHaveURL(/\/home$/);
    await expect(page.getByText('今日学习总览')).toBeVisible();
    const primaryNav = page.getByRole('navigation', { name: 'Primary' });
    await expect(primaryNav).toBeVisible();
    await expect(primaryNav.getByRole('button', { name: '首页' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expectNoHorizontalOverflow(page);

    await primaryNav.getByRole('button', { name: '我的' }).click();
    await expect(page).toHaveURL(/\/me$/);
    await expect(page.getByText('账号与学习')).toBeVisible();
    await expectNoHorizontalOverflow(page);

    await page.getByRole('button', { name: '退出登录' }).click();
    await expect(page).toHaveURL(/\/auth\/login$/);
    await expect(page.getByRole('main').getByRole('heading', { name: '登录' })).toBeVisible();
    await expect(page.locator('#login-account')).toBeVisible();
    await expect(page.locator('#login-password')).toBeVisible();

    // Logged out: a full navigation to /home is now allowed and must be guarded.
    await page.goto('/home');
    await expect(page).toHaveURL(
      (url) => url.pathname === '/auth/login' && url.searchParams.get('redirect') === '/home',
    );
    await expect(page.getByRole('main').getByRole('heading', { name: '登录' })).toBeVisible();
    await expect(page.locator('#login-account')).toBeVisible();
    await expectNoHorizontalOverflow(page);

    expect(errors.pageErrors).toEqual([]);
  });
});
