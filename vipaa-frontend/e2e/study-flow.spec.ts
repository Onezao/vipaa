/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { expect, test } from '@playwright/test';

const AUTH_TOKEN_KEY = 'vipaa_access_token';
const MOCK_TOKEN = 'test-e2e-token';
const STUDY_TASK_ID = 'tsk_e2e_001';

test.describe('Study flow smoke suite', () => {
  test('loads /study/tsk_e2e_001 cleanly at 390x812 with no overflow or page errors', async ({
    page,
  }) => {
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

    await page.addInitScript(
      ({ key, token }: { key: string; token: string }) => {
        window.localStorage.setItem(key, token);
      },
      { key: AUTH_TOKEN_KEY, token: MOCK_TOKEN }
    );

    await page.route('**/api/vipaa/v1/**', async (route) => {
      const url = route.request().url();
      if (url.includes(`/tasks/${STUDY_TASK_ID}`) || url.includes(`/study/${STUDY_TASK_ID}`)) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: {
              id: STUDY_TASK_ID,
              title: '春晓',
              groupName: '三年级古诗',
              promptText: '春眠不觉晓，处处闻啼鸟。',
              capabilityKey: 'voice_recite',
              demoAudioUrl: null,
            },
          }),
        });
        return;
      }

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: {} }),
      });
    });

    await page.goto(`/study/${STUDY_TASK_ID}`);

    await expect(page).toHaveURL(new RegExp(`/study/${STUDY_TASK_ID}$`));
    await expect(page.getByText('今日计划')).toBeVisible();
    await expect(
      page.getByRole('main').getByRole('heading', { name: '语音背诵' }),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: '移至队尾' })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Primary' })).toBeHidden();

    const dimensions = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    expect(dimensions.scrollWidth).toBeLessThanOrEqual(dimensions.innerWidth + 1);

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });
});
