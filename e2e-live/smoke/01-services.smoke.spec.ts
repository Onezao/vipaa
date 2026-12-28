/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { expect, test } from '@playwright/test';
import { BACKEND_URL, STUB_AI_URL, WORKER_URL } from '../helpers/env';

test.describe('live services smoke', () => {
  test('backend /health reports ok with connected vipaa schema', async ({ request }) => {
    const response = await request.get(`${BACKEND_URL}/health`);
    expect(response.status()).toBe(200);
    const body: unknown = await response.json();
    expect(body).toMatchObject({
      status: 'ok',
      service: 'vipaa-backend',
      schema: 'vipaa',
      db: 'connected',
    });
  });

  test('worker /health reports ok with vipaa schema', async ({ request }) => {
    const response = await request.get(`${WORKER_URL}/health`);
    expect(response.status()).toBe(200);
    const body: unknown = await response.json();
    expect(body).toMatchObject({
      status: 'ok',
      service: 'vipaa-worker',
      schema: 'vipaa',
    });
  });

  test('stub AI /health reports ok', async ({ request }) => {
    const response = await request.get(`${STUB_AI_URL}/health`);
    expect(response.status()).toBe(200);
    const body: unknown = await response.json();
    expect(body).toEqual({ status: 'ok' });
  });

  test('backend rejects anonymous /me/profile with 401 UNAUTHORIZED', async ({ request }) => {
    const response = await request.get(`${BACKEND_URL}/api/vipaa/v1/me/profile`);
    expect(response.status()).toBe(401);
    const body: unknown = await response.json();
    expect(body).toMatchObject({
      error: { code: 'UNAUTHORIZED' },
    });
  });
});
