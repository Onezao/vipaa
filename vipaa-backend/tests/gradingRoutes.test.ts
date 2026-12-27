/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

jest.mock('cookie', () => ({
  parseCookie: jest.fn(() => ({})),
  stringifySetCookie: jest.fn(() => ''),
}));

import Fastify, { type FastifyInstance } from 'fastify';
import { createAuthGuard } from '../src/plugins/authGuard.js';
import { registerErrorHandler } from '../src/plugins/errorHandler.js';
import { registerGradingRoutes } from '../src/routes/gradingRoutes.js';
import type { BackendDeps, GradingStepContext } from '../src/types/deps.js';

const AUTH_HEADERS = {
  authorization: 'Bearer valid-test-token',
};

const BASE_STEP_CONTEXT: GradingStepContext = {
  taskGroupId: 'grp123456789',
  taskId: 'tsk123456789',
  stepId: 'step_recite_1',
  stepPayload: { reference_text: 'server reference text' },
  taskContentSnapshot: { title: 'Poem 1' },
};

function createTestApp(deps: BackendDeps): FastifyInstance {
  const app = Fastify({ logger: false });
  registerErrorHandler(app);
  const authGuard = createAuthGuard(deps);
  registerGradingRoutes(app, deps, authGuard);
  return app;
}

function makeDeps(overrides: Partial<BackendDeps> = {}): BackendDeps {
  return {
    verifyAccessToken: jest.fn().mockResolvedValue({ accountId: 'acc123456789' }),
    accountLifecycleService: {
      requestAccountDeletion: jest.fn(),
      getAccountStatus: jest.fn().mockResolvedValue('ACTIVE'),
    },
    loadGradingStepContext: jest.fn().mockResolvedValue(BASE_STEP_CONTEXT),
    gradingOrchestratorService: {
      submitGrading: jest.fn().mockResolvedValue({
        httpStatus: 200,
        replayed: false,
        body: {
          attempt_id: 'att123456789',
          status: 'PASSED',
          ai_score: 95,
        },
      }),
      applyManualOverride: jest.fn(),
      submitSelfCheck: jest.fn(),
    },
    ...overrides,
  };
}

describe('vipaa-backend grading routes', () => {
  it('rejects client-supplied reference_text on /api/v1/recite/check with 400', async () => {
    const deps = makeDeps();
    const app = createTestApp(deps);

    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/recite/check',
      headers: AUTH_HEADERS,
      payload: {
        task_id: 'tsk123456789',
        step_id: 'step_recite_1',
        media_key: 'media/acc123456789/audio.m4a',
        practice_mode: 'PLANNED',
        locale: 'zh-CN',
        idempotency_key: 'idem_001',
        reference_text: 'tampered text',
      },
    });

    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe('VALIDATION_ERROR');
    expect(deps.loadGradingStepContext).not.toHaveBeenCalled();
    expect(deps.gradingOrchestratorService?.submitGrading).not.toHaveBeenCalled();
    await app.close();
  });

  it('passes voice_recite and server step context to orchestrator on /api/v1/recite/check', async () => {
    const deps = makeDeps();
    const app = createTestApp(deps);

    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/recite/check',
      headers: AUTH_HEADERS,
      payload: {
        task_id: 'tsk123456789',
        step_id: 'step_recite_1',
        media_key: 'media/acc123456789/audio.m4a',
        practice_mode: 'PLANNED',
        locale: 'zh-CN',
        idempotency_key: 'idem_002',
      },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      attempt_id: 'att123456789',
      status: 'PASSED',
      ai_score: 95,
    });
    expect(deps.loadGradingStepContext).toHaveBeenCalledWith({
      accountId: 'acc123456789',
      taskId: 'tsk123456789',
      stepId: 'step_recite_1',
    });
    expect(deps.gradingOrchestratorService?.submitGrading).toHaveBeenCalledWith({
      accountId: 'acc123456789',
      taskGroupId: 'grp123456789',
      taskId: 'tsk123456789',
      stepId: 'step_recite_1',
      capabilityKey: 'voice_recite',
      practiceMode: 'PLANNED',
      locale: 'zh-CN',
      idempotencyKey: 'idem_002',
      stepPayload: { reference_text: 'server reference text' },
      taskContentSnapshot: { title: 'Poem 1' },
      mediaKeys: ['media/acc123456789/audio.m4a'],
    });
    await app.close();
  });

  it('replays 422 blurry response cleanly on /api/v1/vision/dictation/check', async () => {
    const blurryBody = {
      error: {
        code: 'VISION_BLURRY_IMAGE',
        message: 'Photo is too blurry',
      },
    };
    const deps = makeDeps({
      gradingOrchestratorService: {
        submitGrading: jest.fn().mockResolvedValue({
          httpStatus: 422,
          replayed: true,
          body: blurryBody,
        }),
        applyManualOverride: jest.fn(),
        submitSelfCheck: jest.fn(),
      },
    });
    const app = createTestApp(deps);

    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/vision/dictation/check',
      headers: AUTH_HEADERS,
      payload: {
        task_id: 'tsk123456789',
        step_id: 'step_dict_1',
        media_keys: ['media/acc123456789/p1.jpg'],
        practice_mode: 'FREE',
        locale: 'en-US',
        idempotency_key: 'idem_003',
      },
    });

    expect(response.statusCode).toBe(422);
    expect(response.json()).toEqual(blurryBody);
    expect(deps.gradingOrchestratorService?.submitGrading).toHaveBeenCalledWith(
      expect.objectContaining({
        capabilityKey: 'vision_dictation',
        mediaKeys: ['media/acc123456789/p1.jpg'],
      }),
    );
    await app.close();
  });

  it('rejects 4 photos on /api/v1/vision/blanks/check with 400', async () => {
    const deps = makeDeps();
    const app = createTestApp(deps);

    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/vision/blanks/check',
      headers: AUTH_HEADERS,
      payload: {
        task_id: 'tsk123456789',
        step_id: 'step_blanks_1',
        media_keys: [
          'media/acc123456789/p1.jpg',
          'media/acc123456789/p2.jpg',
          'media/acc123456789/p3.jpg',
          'media/acc123456789/p4.jpg',
        ],
        practice_mode: 'PLANNED',
        locale: 'zh-CN',
        idempotency_key: 'idem_004',
      },
    });

    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe('VALIDATION_ERROR');
    expect(deps.gradingOrchestratorService?.submitGrading).not.toHaveBeenCalled();
    await app.close();
  });
});
