/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { expect, test, type Page } from '@playwright/test';

const AUTH_TOKEN_KEY = 'vipaa_access_token';
const MOCK_TOKEN = 'test-e2e-token';

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const dimensions = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(dimensions.scrollWidth).toBeLessThanOrEqual(dimensions.innerWidth + 1);
}

async function seedAuthenticatedSession(page: Page): Promise<void> {
  await page.addInitScript(
    ({ key, token }: { key: string; token: string }) => {
      window.localStorage.setItem(key, token);
    },
    { key: AUTH_TOKEN_KEY, token: MOCK_TOKEN }
  );

  await page.route('**/api/vipaa/v1/**', async (route) => {
    const url = route.request().url();
    if (url.includes('/me') || url.includes('/profile')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            id: 'usr_e2e_001',
            nickname: '测试学习者',
            phone: '13800138000',
          },
        }),
      });
      return;
    }

    if (url.includes('/home') || url.includes('/overview')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            completedCount: 0,
            totalCount: 0,
            streakDays: 0,
            effectiveMinutes: 0,
            queue: [],
            heatmap: [],
          },
        }),
      });
      return;
    }

    if (url.includes('/records')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            items: [],
            total: 0,
            streakDays: 0,
            totalMinutes: 0,
            totalAttempts: 0,
            avgAccuracy: null,
          },
        }),
      });
      return;
    }

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: {
          items: [],
          total: 0,
        },
      }),
    });
  });
}

function trackRuntimeErrors(page: Page): { pageErrors: string[]; consoleErrors: string[] } {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];

  page.on('pageerror', (error) => {
    pageErrors.push(error.message);
  });

  page.on('console', (message) => {
    if (message.type() === 'error') {
      consoleErrors.push(message.text());
    }
  });

  return { pageErrors, consoleErrors };
}

test.describe('Authentication and mobile navigation smoke suite', () => {
  test('redirects unauthenticated /home visit to /auth/login without mentioning topee.top', async ({
    page,
  }) => {
    const errors = trackRuntimeErrors(page);

    await page.goto('/home');

    await expect(page).toHaveURL(/\/auth\/login\?redirect=%2Fhome|\/auth\/login\?redirect=\/home/);
    await expect(
      page.getByRole('main').getByRole('heading', { name: '登录' }),
    ).toBeVisible();
    await expect(page.locator('#login-account')).toBeVisible();
    await expect(page.locator('#login-password')).toBeVisible();
    await expect(page.getByRole('button', { name: '登录' })).toBeDisabled();

    const bodyText = await page.locator('body').innerText();
    expect(bodyText.toLowerCase()).not.toContain('topee.top');

    await expectNoHorizontalOverflow(page);
    expect(errors.pageErrors).toEqual([]);
    expect(errors.consoleErrors).toEqual([]);
  });

  test('allows unauthenticated navigation to /auth/register and /auth/reset-password', async ({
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

    expect(errors.pageErrors).toEqual([]);
    expect(errors.consoleErrors).toEqual([]);
  });

  test('validates empty and invalid login input cleanly without uncaught errors', async ({
    page,
  }) => {
    const errors = trackRuntimeErrors(page);

    await page.route('**/api/auth/v1/token**', async (route) => {
      await route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: JSON.stringify({
          code: 'INVALID_CREDENTIALS',
          message: '账号或密码错误',
        }),
      });
    });

    await page.goto('/auth/login');

    const submitButton = page.getByRole('button', { name: '登录' });
    await expect(submitButton).toBeDisabled();

    await page.locator('#login-account').fill('13800138000');
    await expect(submitButton).toBeDisabled();

    await page.locator('#login-password').fill('wrongpass123');
    await expect(submitButton).toBeEnabled();

    await submitButton.click();
    await expect(page.getByRole('alert')).toContainText('账号或密码错误');
    await expect(page).toHaveURL(/\/auth\/login$/);

    await expectNoHorizontalOverflow(page);
    expect(errors.pageErrors).toEqual([]);
    // Intentional 401 fetch response may log a browser resource error in some Chromium builds.
    expect(
      errors.consoleErrors.filter((message) => !message.includes('401'))
    ).toEqual([]);
  });

  test('switches across all 4 bottom tabs and opens /records when authenticated', async ({
    page,
  }) => {
    const errors = trackRuntimeErrors(page);
    await seedAuthenticatedSession(page);

    await page.goto('/home');
    await expect(page).toHaveURL(/\/home$/);
    await expect(page.getByText('今日学习总览')).toBeVisible();
    await expectNoHorizontalOverflow(page);

    const primaryNav = page.getByRole('navigation', { name: 'Primary' });
    await expect(primaryNav).toBeVisible();

    await expect(primaryNav.getByRole('button', { name: '首页' })).toHaveAttribute(
      'aria-current',
      'page'
    );

    await primaryNav.getByRole('button', { name: '任务库' }).click();
    await expect(page).toHaveURL(/\/library$/);
    await expect(primaryNav.getByRole('button', { name: '任务库' })).toHaveAttribute(
      'aria-current',
      'page'
    );
    await expect(page.getByRole('button', { name: '输入订阅码' }).first()).toBeVisible();
    await expectNoHorizontalOverflow(page);

    await primaryNav.getByRole('button', { name: '创作' }).click();
    await expect(page).toHaveURL(/\/create$/);
    await expect(primaryNav.getByRole('button', { name: '创作' })).toHaveAttribute(
      'aria-current',
      'page'
    );
    await expect(page.getByText('今日可创建配额')).toBeVisible();
    await expectNoHorizontalOverflow(page);

    await primaryNav.getByRole('button', { name: '我的' }).click();
    await expect(page).toHaveURL(/\/me$/);
    await expect(primaryNav.getByRole('button', { name: '我的' })).toHaveAttribute(
      'aria-current',
      'page'
    );
    await expect(page.getByText('账号与学习')).toBeVisible();
    await expectNoHorizontalOverflow(page);

    await page.getByRole('button', { name: '学习记录' }).click();
    await expect(page).toHaveURL(/\/records$/);
    await expect(page.getByText('学习热力图')).toBeVisible();
    await expect(page.getByText('UTC+8')).toBeVisible();
    await expect(primaryNav).toBeHidden();
    await expectNoHorizontalOverflow(page);

    expect(errors.pageErrors).toEqual([]);
    expect(errors.consoleErrors).toEqual([]);
  });
});
