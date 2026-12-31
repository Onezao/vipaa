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
      const method = route.request().method();

      if (method === 'GET' && url.includes(`/study/tasks/${STUDY_TASK_ID}`)) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            taskId: STUDY_TASK_ID,
            taskGroupId: 'grp_e2e_001',
            taskGroupTitle: '三年级古诗',
            taskTitle: '春晓',
            category: 'SPACED_REPETITION',
            capabilityKey: 'voice_recite',
            stepId: 'stp_e2e_001',
            stepOrder: 1,
            promptText: '春眠不觉晓，处处闻啼鸟。',
          }),
        });
        return;
      }

      if (method === 'GET' && url.includes('/me/profile')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            profile: {
              account_id: 'acc_e2e_001',
              nickname: null,
              bio: null,
              gender: null,
              locale: null,
            },
          }),
        });
        return;
      }

      if (method === 'POST' && url.includes('/study/heartbeat')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            applied: true,
            duplicated: false,
            studyDate: '2026-12-27',
            effectiveStudySec: 1,
            heatmapLevel: 0,
            clampedDeltaSec: 1,
          }),
        });
        return;
      }

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({}),
      });
    });

    await page.goto(`/study/${STUDY_TASK_ID}`);

    await expect(page).toHaveURL(new RegExp(`/study/${STUDY_TASK_ID}$`));
    await expect(page.getByText('今日计划')).toBeVisible();
    await expect(page.getByRole('main').getByRole('heading', { name: '春晓' })).toBeVisible();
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
