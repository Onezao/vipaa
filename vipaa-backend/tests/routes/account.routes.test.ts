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
});
