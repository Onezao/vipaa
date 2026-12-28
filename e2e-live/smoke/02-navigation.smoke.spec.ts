/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { expect, test } from '@playwright/test';
import { loginAs } from '../fixtures/roles';
import {
  expectNoHorizontalOverflow,
  expectNoRuntimeErrors,
  trackRuntimeErrors,
} from '../helpers/ui';

test.describe('unauthenticated navigation smoke', () => {
  test('redirects unauthenticated protected routes to login with redirect query', async ({
    page,
  }) => {
    const errors = trackRuntimeErrors(page);

    for (const path of ['/home', '/library', '/records']) {
      await page.goto(path);
      await expect(page).toHaveURL(
        (url) => url.pathname === '/auth/login' && url.searchParams.get('redirect') === path,
      );
      await expect(
        page.getByRole('main').getByRole('heading', { name: '登录' }),
      ).toBeVisible();
      await expect(page.locator('#login-account')).toBeVisible();
      await expect(page.locator('#login-password')).toBeVisible();
      await expectNoHorizontalOverflow(page);
    }

    expectNoRuntimeErrors(errors);
  });

  test('allows unauthenticated navigation between login, register and reset-password', async ({
    page,
  }) => {
    const errors = trackRuntimeErrors(page);

    await page.goto('/auth/login');
    await page.getByRole('link', { name: '去注册' }).click();
    await expect(page).toHaveURL(/\/auth\/register$/);
    await expect(
      page.getByRole('main').getByRole('heading', { name: '注册账号' }),
    ).toBeVisible();
    await expect(page.locator('#register-account')).toBeVisible();
    await expect(page.locator('#register-code')).toBeVisible();
    await expect(page.locator('#register-password')).toBeVisible();
    await expectNoHorizontalOverflow(page);

    await page.getByRole('link', { name: '去登录' }).click();
    await expect(page).toHaveURL(/\/auth\/login$/);

    await page.getByRole('link', { name: '忘记密码？' }).click();
    await expect(page).toHaveURL(/\/auth\/reset-password$/);
    await expect(
      page.getByRole('main').getByRole('heading', { name: '找回密码' }),
    ).toBeVisible();
    await expect(page.locator('#reset-account')).toBeVisible();
    await expect(page.locator('#reset-code')).toBeVisible();
    await expect(page.locator('#reset-password')).toBeVisible();
    await expectNoHorizontalOverflow(page);

    await page.getByRole('link', { name: '返回登录' }).click();
    await expect(page).toHaveURL(/\/auth\/login$/);

    expectNoRuntimeErrors(errors);
  });
});

test.describe('authenticated navigation smoke', () => {
  test('learner switches bottom tabs, opens records and goes back without runtime errors', async ({
    page,
  }) => {
    const errors = trackRuntimeErrors(page);

    await loginAs(page, 'learner');

    const primaryNav = page.getByRole('navigation', { name: 'Primary' });
    await expect(primaryNav).toBeVisible();
    await expect(primaryNav.getByRole('button', { name: '首页' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expectNoHorizontalOverflow(page);

    await primaryNav.getByRole('button', { name: '任务库' }).click();
    await expect(page).toHaveURL(/\/library$/);
    await expect(primaryNav.getByRole('button', { name: '任务库' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(page.getByRole('button', { name: '输入订阅码' }).first()).toBeVisible();
    await expectNoHorizontalOverflow(page);

    await primaryNav.getByRole('button', { name: '创作' }).click();
    await expect(page).toHaveURL(/\/create$/);
    await expect(primaryNav.getByRole('button', { name: '创作' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(page.getByText('今日可创建配额')).toBeVisible();
    await expectNoHorizontalOverflow(page);

    await primaryNav.getByRole('button', { name: '我的' }).click();
    await expect(page).toHaveURL(/\/me$/);
    await expect(primaryNav.getByRole('button', { name: '我的' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(page.getByText('账号与学习')).toBeVisible();
    await expectNoHorizontalOverflow(page);

    await page.getByRole('button', { name: '学习记录' }).click();
    await expect(page).toHaveURL(/\/records$/);
    await expect(page.getByText('学习热力图')).toBeVisible();
    await expect(page.getByText('UTC+8')).toBeVisible();
    await expect(primaryNav).toBeHidden();
    await expectNoHorizontalOverflow(page);

    await page.getByRole('button', { name: '返回' }).click();
    await expect(page).toHaveURL(/\/me$/);
    await expect(primaryNav).toBeVisible();
    await expectNoHorizontalOverflow(page);

    expectNoRuntimeErrors(errors);
  });
});
