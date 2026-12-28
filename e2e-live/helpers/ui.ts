/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { expect, type Page } from '@playwright/test';

export interface RuntimeErrors {
  pageErrors: string[];
  consoleErrors: string[];
}

export function trackRuntimeErrors(page: Page): RuntimeErrors {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];

  page.on('pageerror', (error) => {
    pageErrors.push(error.message);
  });

  page.on('console', (message) => {
    if (message.type() !== 'error') {
      return;
    }
    const text = message.text();
    const sourceUrl = message.location().url;
    // Vite dev server has no public/favicon.ico, so Chromium logs a generic
    // "Failed to load resource" console error for the auto-requested favicon.
    // It is not an application runtime error; ignore only that exact request.
    if (sourceUrl.endsWith('/favicon.ico') && text.includes('Failed to load resource')) {
      return;
    }
    consoleErrors.push(text);
  });

  return { pageErrors, consoleErrors };
}

export function expectNoRuntimeErrors(errors: RuntimeErrors): void {
  expect(errors.pageErrors).toEqual([]);
  expect(errors.consoleErrors).toEqual([]);
}

export async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const dimensions = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(dimensions.scrollWidth).toBeLessThanOrEqual(dimensions.innerWidth + 1);
}
