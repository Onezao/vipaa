/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

jest.mock('cookie', () => ({
  parseCookie: jest.fn(() => ({})),
  stringifySetCookie: jest.fn(() => ''),
}));

import Fastify, { type FastifyInstance } from 'fastify';
import { authAccountPolicyGuard } from '../src/plugins/authAccountPolicy.js';
import { createAuthGuard } from '../src/plugins/authGuard.js';
import { registerErrorHandler } from '../src/plugins/errorHandler.js';
import { registerAccountRoutes } from '../src/routes/accountRoutes.js';
import type { BackendDeps } from '../src/types/deps.js';

function createTestApp(deps: BackendDeps = {}): FastifyInstance {
  const app = Fastify({ logger: false });
  registerErrorHandler(app);
  app.addHook('preHandler', authAccountPolicyGuard);

  app.post('/api/auth/v1/signup', async () => ({ ok: true }));
  app.post('/api/auth/v1/token', async () => ({ ok: true }));
  app.post('/api/auth/v1/send-code', async () => ({ ok: true }));

  const authGuard = createAuthGuard(deps);
  registerAccountRoutes(app, deps, authGuard);
  return app;
}

describe('auth-core policy guard (/api/auth/v1) and account deletion route', () => {
  it('allows mainland China +86 phone on signup, token login, and send-code', async () => {
    const app = createTestApp();

    for (const phone of ['13800138000', '+8613800138000']) {
      const signup = await app.inject({
        method: 'POST',
        url: '/api/auth/v1/signup',
        payload: { phone, password: 'password123', verificationCode: '123456' },
      });
      expect(signup.statusCode).toBe(200);

      const login = await app.inject({
        method: 'POST',
        url: '/api/auth/v1/token?grant_type=password',
        payload: { phone, password: 'password123' },
      });
      expect(login.statusCode).toBe(200);

      const sendCode = await app.inject({
        method: 'POST',
        url: '/api/auth/v1/send-code',
        payload: { receiver: phone, channel: 'sms', scenario: 'signup' },
      });
      expect(sendCode.statusCode).toBe(200);
    }

    await app.close();
  });

  it('allows exact topee.top email domain (case-insensitive) on signup, login, and send-code', async () => {
    const app = createTestApp();

    for (const email of ['abc@topee.top', 'ABC@TOPEE.TOP']) {
      const signup = await app.inject({
        method: 'POST',
        url: '/api/auth/v1/signup',
        payload: { email, password: 'password123', verificationCode: '123456' },
      });
      expect(signup.statusCode).toBe(200);

      const login = await app.inject({
        method: 'POST',
        url: '/api/auth/v1/token?grant_type=password',
        payload: { email, password: 'password123' },
      });
      expect(login.statusCode).toBe(200);

      const sendCode = await app.inject({
        method: 'POST',
        url: '/api/auth/v1/send-code',
        payload: { receiver: email, channel: 'email', scenario: 'signup' },
      });
      expect(sendCode.statusCode).toBe(200);
    }

    await app.close();
  });

  it('rejects non-topee.top emails, subdomains, and spoofed suffixes', async () => {
    const app = createTestApp();

    for (const email of [
      'user@gmail.com',
      'user@sub.topee.top',
      'user@topee.top.evil.com',
    ]) {
      const signup = await app.inject({
        method: 'POST',
        url: '/api/auth/v1/signup',
        payload: { email, password: 'password123', verificationCode: '123456' },
      });
      expect(signup.statusCode).toBe(400);
      expect(signup.json().error.code).toBe('EMAIL_DOMAIN_NOT_ALLOWED');

      const login = await app.inject({
        method: 'POST',
        url: '/api/auth/v1/token?grant_type=password',
        payload: { email, password: 'password123' },
      });
      expect(login.statusCode).toBe(400);
      expect(login.json().error.code).toBe('EMAIL_DOMAIN_NOT_ALLOWED');

      const sendCode = await app.inject({
        method: 'POST',
        url: '/api/auth/v1/send-code',
        payload: { receiver: email, channel: 'email', scenario: 'signup' },
      });
      expect(sendCode.statusCode).toBe(400);
      expect(sendCode.json().error.code).toBe('EMAIL_DOMAIN_NOT_ALLOWED');
    }

    await app.close();
  });

  it('does not block refresh_token grant without email/phone', async () => {
    const app = createTestApp();

    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/v1/token?grant_type=refresh_token',
      payload: { refresh_token: 'some-rt' },
    });
    expect(res.statusCode).toBe(200);
    await app.close();
  });

  it('delegates DELETE /api/v1/me/account to accountLifecycleService', async () => {
    const requestAccountDeletion = jest.fn().mockResolvedValue({
      status: 'DELETED',
      archivedGroupCount: 0,
      readonlyGroupCount: 0,
    });
    const app = createTestApp({
      verifyAccessToken: jest.fn().mockResolvedValue({ accountId: 'acc123456789' }),
      accountLifecycleService: {
        getAccountStatus: jest.fn().mockResolvedValue('ACTIVE'),
        requestAccountDeletion,
      },
    });

    const res = await app.inject({
      method: 'DELETE',
      url: '/api/v1/me/account',
      headers: { authorization: 'Bearer valid' },
      payload: { password: 'my-password' },
    });

    expect(res.statusCode).toBe(200);
    expect(requestAccountDeletion).toHaveBeenCalledWith({
      accountId: 'acc123456789',
      password: 'my-password',
    });
    await app.close();
  });
});
