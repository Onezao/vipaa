/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { buildApp } from '../../src/app.js';
import type { BackendDeps } from '../../src/composition/backend.composition.js';

const AUTH_HEADERS = {
  authorization: 'Bearer valid-test-token',
};

function makeBaseDeps(overrides: Partial<BackendDeps> = {}): BackendDeps {
  return {
    verifyAccessToken: jest.fn().mockResolvedValue({ accountId: 'acc123456789' }),
    accountLifecycleService: {
      requestAccountDeletion: jest.fn(),
      getAccountStatus: jest.fn().mockResolvedValue('ACTIVE'),
    },
    subscriptionCodeService: {
      generateCode: jest.fn(),
      revokeCode: jest.fn(),
      listCodes: jest.fn().mockResolvedValue([]),
      redeemCode: jest.fn().mockResolvedValue({
        taskGroupId: 'grp123456789',
        title: 'Unit 1',
        isNewSubscription: true,
        isRestored: false,
      }),
    },
    subscriptionLibraryService: {
      listOfficialStarterGroups: jest.fn().mockResolvedValue([]),
      joinStarterGroup: jest.fn().mockResolvedValue({
        taskGroupId: 'grp123456789',
        firstTaskId: 'tsk123456789',
        isNewSubscription: true,
      }),
      selfSubscribe: jest.fn().mockResolvedValue({
        taskGroupId: 'grp123456789',
        isNewSubscription: true,
      }),
      getLibraryShelf: jest.fn().mockResolvedValue({
        active: [],
        unsubscribed: [],
      }),
      togglePin: jest.fn().mockResolvedValue({
        id: 'sub123456789',
        is_pinned: true,
      }),
      ackNewTasks: jest.fn().mockResolvedValue({
        id: 'sub123456789',
      }),
      unsubscribe: jest.fn().mockResolvedValue({
        id: 'sub123456789',
        status: 'UNSUBSCRIBED',
      }),
      restoreSubscription: jest.fn().mockResolvedValue({
        id: 'sub123456789',
        status: 'SUBSCRIBED',
      }),
    },
    ...overrides,
  };
}

describe('library.routes (/api/vipaa/v1/library/*, /starter-groups/*, /subscriptions/*)', () => {
  it('supports starter join, shelf, pin, unsubscribe, and restore', async () => {
    const deps = makeBaseDeps();
    const app = await buildApp(deps);

    const joinResp = await app.inject({
      method: 'POST',
      url: '/api/vipaa/v1/starter-groups/grp123456789/join',
      headers: AUTH_HEADERS,
    });
    expect(joinResp.statusCode).toBe(200);
    expect(deps.subscriptionLibraryService?.joinStarterGroup).toHaveBeenCalledWith({
      accountId: 'acc123456789',
      taskGroupId: 'grp123456789',
    });

    const shelfResp = await app.inject({
      method: 'GET',
      url: '/api/vipaa/v1/library/subscriptions',
      headers: AUTH_HEADERS,
    });
    expect(shelfResp.statusCode).toBe(200);
    expect(deps.subscriptionLibraryService?.getLibraryShelf).toHaveBeenCalledWith({
      accountId: 'acc123456789',
    });

    const pinResp = await app.inject({
      method: 'POST',
      url: '/api/vipaa/v1/library/subscriptions/grp123456789/pin',
      headers: AUTH_HEADERS,
      payload: { pinned: true },
    });
    expect(pinResp.statusCode).toBe(200);
    expect(deps.subscriptionLibraryService?.togglePin).toHaveBeenCalledWith({
      accountId: 'acc123456789',
      taskGroupId: 'grp123456789',
      pinned: true,
    });

    const unsubResp = await app.inject({
      method: 'DELETE',
      url: '/api/vipaa/v1/library/subscriptions/grp123456789',
      headers: AUTH_HEADERS,
    });
    expect(unsubResp.statusCode).toBe(200);
    expect(deps.subscriptionLibraryService?.unsubscribe).toHaveBeenCalledWith({
      accountId: 'acc123456789',
      taskGroupId: 'grp123456789',
    });

    const restoreResp = await app.inject({
      method: 'POST',
      url: '/api/vipaa/v1/library/subscriptions/grp123456789/restore',
      headers: AUTH_HEADERS,
    });
    expect(restoreResp.statusCode).toBe(200);
    expect(
      deps.subscriptionLibraryService?.restoreSubscription,
    ).toHaveBeenCalledWith({
      accountId: 'acc123456789',
      taskGroupId: 'grp123456789',
    });

    await app.close();
  });

  it('returns 429 RATE_LIMIT_EXCEEDED on the 11th redeem within 1 minute', async () => {
    const deps = makeBaseDeps();
    const app = await buildApp(deps);

    for (let i = 0; i < 10; i += 1) {
      const resp = await app.inject({
        method: 'POST',
        url: '/api/vipaa/v1/subscriptions/redeem',
        headers: AUTH_HEADERS,
        payload: { code: 'ABCD2345' },
      });
      expect(resp.statusCode).toBe(200);
    }

    const eleventh = await app.inject({
      method: 'POST',
      url: '/api/vipaa/v1/subscriptions/redeem',
      headers: AUTH_HEADERS,
      payload: { code: 'ABCD2345' },
    });

    expect(eleventh.statusCode).toBe(429);
    expect(eleventh.json().error.code).toBe('RATE_LIMIT_EXCEEDED');
    expect(deps.subscriptionCodeService?.redeemCode).toHaveBeenCalledTimes(10);

    await app.close();
  });
});
