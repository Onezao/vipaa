/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import crypto from 'node:crypto';
import { expect, test } from '@playwright/test';
import {
  backendApi,
  loginWithPassword,
  registerAccount,
  workerApi,
} from '../helpers/api';
import { resetStub } from '../helpers/stub';
import { apiFor } from '../fixtures/roles';

const E2E_PASSWORD = 'E2ePassw0rd!';
const WRONG_PASSWORD = 'WrongPassw0rd!';

interface ErrorEnvelope {
  error?: {
    code?: string;
    message?: string;
    details?: unknown;
  };
  [key: string]: unknown;
}

function buildUniqueMainlandPhone(): string {
  const secondDigit = crypto.randomInt(3, 10);
  const rest = Array.from({ length: 9 }, () => crypto.randomInt(0, 10)).join('');
  return `1${secondDigit}${rest}`;
}

function tamperTokenTail(token: string): string {
  const characters = token.split('');
  const start = Math.max(0, characters.length - 4);
  for (let index = start; index < characters.length; index += 1) {
    characters[index] = characters[index] === 'A' ? 'B' : 'A';
  }
  return characters.join('');
}

test.describe('L4 security: authentication', () => {
  test.beforeEach(async () => {
    await resetStub();
  });

  test('business endpoints reject missing or invalid bearer tokens with 401', async () => {
    const noHeader = await backendApi<ErrorEnvelope>('GET', '/api/vipaa/v1/me/profile');
    expect(noHeader.status).toBe(401);
    expect(noHeader.body).toMatchObject({ error: { code: 'UNAUTHORIZED' } });

    const basicAuth = await backendApi<ErrorEnvelope>('GET', '/api/vipaa/v1/me/profile', {
      headers: { Authorization: 'Basic abc' },
    });
    expect(basicAuth.status).toBe(401);
    expect(basicAuth.body).toMatchObject({ error: { code: 'UNAUTHORIZED' } });

    const emptyBearer = await backendApi<ErrorEnvelope>('GET', '/api/vipaa/v1/me/profile', {
      headers: { Authorization: 'Bearer ' },
    });
    expect(emptyBearer.status).toBe(401);
    expect(emptyBearer.body).toMatchObject({ error: { code: 'UNAUTHORIZED' } });

    const malformedJwt = await backendApi<ErrorEnvelope>('GET', '/api/vipaa/v1/me/profile', {
      token: 'not-a-jwt',
    });
    expect(malformedJwt.status).toBe(401);
    expect(malformedJwt.body).toMatchObject({ error: { code: 'TOKEN_INVALID' } });

    const validToken = apiFor('creator').token;
    const tamperedToken = await backendApi<ErrorEnvelope>('GET', '/api/vipaa/v1/me/profile', {
      token: tamperTokenTail(validToken),
    });
    expect(tamperedToken.status).toBe(401);
    expect(tamperedToken.body).toMatchObject({ error: { code: 'TOKEN_INVALID' } });

    const protectedRoutes: ReadonlyArray<{
      method: string;
      path: string;
      body?: Record<string, unknown>;
    }> = [
      { method: 'GET', path: '/api/vipaa/v1/study/today-queue' },
      { method: 'GET', path: '/api/vipaa/v1/study/tasks/TSKSTRTCN001' },
      { method: 'GET', path: '/api/vipaa/v1/library/subscriptions' },
      { method: 'POST', path: '/api/vipaa/v1/creator/task-groups', body: {} },
    ];

    for (const route of protectedRoutes) {
      const response = await backendApi<ErrorEnvelope>(route.method, route.path, {
        ...(route.body !== undefined ? { body: route.body } : {}),
      });
      expect(response.status, `${route.method} ${route.path}`).toBe(401);
      expect(response.body, `${route.method} ${route.path}`).toMatchObject({
        error: { code: 'UNAUTHORIZED' },
      });
    }
  });

  test('worker internal routes reject missing or wrong internal credentials with 401', async () => {
    const noAuthTts = await workerApi<ErrorEnvelope>('POST', '/api/v1/internal/tasks/tts', {
      token: null,
      body: {},
    });
    expect(noAuthTts.status).toBe(401);
    expect(noAuthTts.body).toMatchObject({ error: { code: 'UNAUTHORIZED' } });

    const wrongRelayToken = await workerApi<ErrorEnvelope>(
      'POST',
      '/api/v1/internal/tasks/tts',
      {
        token: null,
        headers: { 'x-task-relay-token': 'wrong-secret' },
        body: {},
      },
    );
    expect(wrongRelayToken.status).toBe(401);
    expect(wrongRelayToken.body).toMatchObject({ error: { code: 'UNAUTHORIZED' } });

    const wrongBearer = await workerApi<ErrorEnvelope>(
      'POST',
      '/api/v1/internal/tasks/tts',
      {
        token: null,
        headers: { Authorization: 'Bearer wrong-secret' },
        body: {},
      },
    );
    expect(wrongBearer.status).toBe(401);
    expect(wrongBearer.body).toMatchObject({ error: { code: 'UNAUTHORIZED' } });

    const noAuthCleanup = await workerApi<ErrorEnvelope>(
      'POST',
      '/api/v1/internal/jobs/media-cleanup',
      {
        token: null,
        body: {},
      },
    );
    expect(noAuthCleanup.status).toBe(401);
    expect(noAuthCleanup.body).toMatchObject({ error: { code: 'UNAUTHORIZED' } });
  });

  test('third consecutive failed login requires a captcha', async () => {
    const phone = buildUniqueMainlandPhone();
    await registerAccount(phone, E2E_PASSWORD);

    const first = await loginWithPassword(phone, WRONG_PASSWORD);
    expect(first.status).toBe(400);
    expect(first.body).toMatchObject({ error: { code: 'INVALID_CREDENTIALS' } });

    const second = await loginWithPassword(phone, WRONG_PASSWORD);
    expect(second.status).toBe(400);
    expect(second.body).toMatchObject({ error: { code: 'INVALID_CREDENTIALS' } });

    const third = await loginWithPassword(phone, WRONG_PASSWORD);
    expect(third.status).toBe(400);
    expect(third.body).toMatchObject({ error: { code: 'CAPTCHA_REQUIRED' } });
  });
});
