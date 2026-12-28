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
    gradingOrchestratorService: {
      submitGrading: jest.fn(),
      applyManualOverride: jest.fn().mockResolvedValue({
        attemptId: 'att123456789',
        status: 'MANUAL_PASSED',
        manualOverride: true,
      }),
      submitSelfCheck: jest.fn().mockResolvedValue({
        attemptId: 'att987654321',
        replayed: false,
        status: 'SELF_CHECKED',
      }),
    },
    ...overrides,
  };
}

describe('attempt.routes (/api/vipaa/v1/attempts/*)', () => {
  it('returns 200 on manual-override', async () => {
    const deps = makeBaseDeps();
    const app = await buildApp(deps);

    const response = await app.inject({
      method: 'POST',
      url: '/api/vipaa/v1/attempts/att123456789/manual-override',
      headers: AUTH_HEADERS,
      payload: { reason: 'ASR_FALSE_NEGATIVE' },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      attemptId: 'att123456789',
      status: 'MANUAL_PASSED',
      manualOverride: true,
    });
    expect(
      deps.gradingOrchestratorService?.applyManualOverride,
    ).toHaveBeenCalledWith({
      accountId: 'acc123456789',
      attemptId: 'att123456789',
      reason: 'ASR_FALSE_NEGATIVE',
    });
    await app.close();
  });

  it('returns 400 VALIDATION_ERROR on invalid self-check payload', async () => {
    const app = await buildApp(makeBaseDeps());

    const response = await app.inject({
      method: 'POST',
      url: '/api/vipaa/v1/attempts/self-check',
      headers: AUTH_HEADERS,
      payload: {
        task_group_id: 'grp123456789',
        capability_key: 'invalid_capability',
      },
    });

    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe('VALIDATION_ERROR');
    await app.close();
  });
});
