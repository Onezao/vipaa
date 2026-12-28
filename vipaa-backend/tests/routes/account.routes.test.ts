/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { buildApp } from '../../src/app.js';

describe('account.routes (/api/vipaa/v1/me/account)', () => {
  it('delegates DELETE /api/vipaa/v1/me/account to accountLifecycleService', async () => {
    const requestAccountDeletion = jest.fn().mockResolvedValue({
      status: 'DELETED',
      archivedGroupCount: 0,
      readonlyGroupCount: 0,
    });
    const app = await buildApp({
      verifyAccessToken: jest
        .fn()
        .mockResolvedValue({ accountId: 'acc123456789' }),
      accountLifecycleService: {
        getAccountStatus: jest.fn().mockResolvedValue('ACTIVE'),
        requestAccountDeletion,
      },
    });

    const res = await app.inject({
      method: 'DELETE',
      url: '/api/vipaa/v1/me/account',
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

  describe('GET /api/vipaa/v1/me/profile', () => {
    it('returns authenticated user profile', async () => {
      const profile = {
        account_id: 'acc123456789',
        nickname: 'Alice',
        bio: null,
        gender: null,
        locale: 'zh-CN',
      };
      const getUserProfile = jest.fn().mockResolvedValue(profile);
      const app = await buildApp({
        verifyAccessToken: jest
          .fn()
          .mockResolvedValue({ accountId: 'acc123456789' }),
        accountLifecycleService: {
          getAccountStatus: jest.fn().mockResolvedValue('ACTIVE'),
          requestAccountDeletion: jest.fn(),
        },
        getUserProfile,
      });

      const res = await app.inject({
        method: 'GET',
        url: '/api/vipaa/v1/me/profile',
        headers: { authorization: 'Bearer valid' },
      });

      expect(res.statusCode).toBe(200);
      expect(getUserProfile).toHaveBeenCalledWith('acc123456789');
      expect(res.json()).toEqual({ profile });
      await app.close();
    });

    it('returns 404 when profile does not exist', async () => {
      const app = await buildApp({
        verifyAccessToken: jest
          .fn()
          .mockResolvedValue({ accountId: 'acc123456789' }),
        accountLifecycleService: {
          getAccountStatus: jest.fn().mockResolvedValue('ACTIVE'),
          requestAccountDeletion: jest.fn(),
        },
        getUserProfile: jest.fn().mockResolvedValue(null),
      });

      const res = await app.inject({
        method: 'GET',
        url: '/api/vipaa/v1/me/profile',
        headers: { authorization: 'Bearer valid' },
      });

      expect(res.statusCode).toBe(404);
      await app.close();
    });

    it('returns 401 when unauthenticated', async () => {
      const app = await buildApp({
        verifyAccessToken: jest
          .fn()
          .mockResolvedValue({ accountId: 'acc123456789' }),
      });

      const res = await app.inject({
        method: 'GET',
        url: '/api/vipaa/v1/me/profile',
      });

      expect(res.statusCode).toBe(401);
      await app.close();
    });
  });

  describe('PATCH /api/vipaa/v1/me/profile', () => {
    it('updates profile fields and returns updated profile', async () => {
      const updated = {
        account_id: 'acc123456789',
        nickname: 'New Name',
        bio: 'Learner',
        gender: null,
        locale: 'en-US',
      };
      const updateUserProfile = jest.fn().mockResolvedValue(updated);
      const app = await buildApp({
        verifyAccessToken: jest
          .fn()
          .mockResolvedValue({ accountId: 'acc123456789' }),
        accountLifecycleService: {
          getAccountStatus: jest.fn().mockResolvedValue('ACTIVE'),
          requestAccountDeletion: jest.fn(),
        },
        updateUserProfile,
      });

      const res = await app.inject({
        method: 'PATCH',
        url: '/api/vipaa/v1/me/profile',
        headers: { authorization: 'Bearer valid' },
        payload: {
          nickname: '  New Name  ',
          bio: 'Learner',
          gender: null,
          locale: 'en-US',
        },
      });

      expect(res.statusCode).toBe(200);
      expect(updateUserProfile).toHaveBeenCalledWith('acc123456789', {
        nickname: 'New Name',
        bio: 'Learner',
        gender: null,
        locale: 'en-US',
      });
      expect(res.json()).toEqual({ profile: updated });
      await app.close();
    });

    it('returns 400 for invalid locale or empty nickname', async () => {
      const updateUserProfile = jest.fn();
      const app = await buildApp({
        verifyAccessToken: jest
          .fn()
          .mockResolvedValue({ accountId: 'acc123456789' }),
        accountLifecycleService: {
          getAccountStatus: jest.fn().mockResolvedValue('ACTIVE'),
          requestAccountDeletion: jest.fn(),
        },
        updateUserProfile,
      });

      const badLocaleRes = await app.inject({
        method: 'PATCH',
        url: '/api/vipaa/v1/me/profile',
        headers: { authorization: 'Bearer valid' },
        payload: { locale: 'fr-FR' },
      });
      expect(badLocaleRes.statusCode).toBe(400);

      const badNicknameRes = await app.inject({
        method: 'PATCH',
        url: '/api/vipaa/v1/me/profile',
        headers: { authorization: 'Bearer valid' },
        payload: { nickname: '   ' },
      });
      expect(badNicknameRes.statusCode).toBe(400);

      expect(updateUserProfile).not.toHaveBeenCalled();
      await app.close();
    });

    it('returns 401 when unauthenticated', async () => {
      const app = await buildApp({
        verifyAccessToken: jest
          .fn()
          .mockResolvedValue({ accountId: 'acc123456789' }),
      });

      const res = await app.inject({
        method: 'PATCH',
        url: '/api/vipaa/v1/me/profile',
        payload: { nickname: 'Alice' },
      });

      expect(res.statusCode).toBe(401);
      await app.close();
    });
  });
});
