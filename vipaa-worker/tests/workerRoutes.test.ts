/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

jest.mock('cookie', () => ({
  parseCookie: () => ({}),
  stringifySetCookie: () => '',
}));

import { buildWorkerApp } from '../src/index.js';

describe('vipaa-worker internal HTTP routes', () => {
  const relayToken = 'relay-callback-secret-123';
  const internalSecret = 'internal-api-secret-456';

  it('exposes public /health probe without authentication', async () => {
    const app = await buildWorkerApp({ internalAuthSecrets: [] });
    const response = await app.inject({ method: 'GET', url: '/health' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      status: 'ok',
      service: 'vipaa-worker',
      schema: 'vipaa',
    });
    await app.close();
  });

  it('fails closed with 503 when no internal auth secret is configured', async () => {
    const app = await buildWorkerApp({
      internalAuthSecrets: [],
      mediaCleanupHandler: jest.fn(),
    });
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/internal/jobs/media-cleanup',
      payload: {},
    });
    expect(response.statusCode).toBe(503);
    expect(response.json().error.code).toBe('INTERNAL_AUTH_NOT_CONFIGURED');
    await app.close();
  });

  it('rejects missing or invalid tokens with 401', async () => {
    const mediaCleanupHandler = jest.fn();
    const app = await buildWorkerApp({
      internalAuthSecrets: [relayToken, internalSecret],
      mediaCleanupHandler,
    });

    const missingRes = await app.inject({
      method: 'POST',
      url: '/api/v1/internal/jobs/media-cleanup',
      payload: {},
    });
    expect(missingRes.statusCode).toBe(401);

    const wrongRes = await app.inject({
      method: 'POST',
      url: '/api/v1/internal/jobs/media-cleanup',
      headers: { 'x-task-relay-token': 'wrong-token' },
      payload: {},
    });
    expect(wrongRes.statusCode).toBe(401);
    expect(mediaCleanupHandler).not.toHaveBeenCalled();

    await app.close();
  });

  it('accepts x-task-relay-token for cron-triggered media-cleanup job', async () => {
    const mediaCleanupHandler = jest.fn(async () => ({
      media: { scanned: 5, deleted: 5 },
      idempotencyCleaned: 2,
    }));
    const app = await buildWorkerApp({
      internalAuthSecrets: [relayToken],
      mediaCleanupHandler,
    });

    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/internal/jobs/media-cleanup',
      headers: {
        'x-task-relay-token': relayToken,
        'x-relay-cron-name': 'vipaa-media-cleanup',
        'x-relay-scheduled-time': '2026-12-27T19:30:00Z',
        'x-idempotency-key': 'cron:vipaa-media-cleanup:2026-12-27T19:30:00Z',
      },
      payload: { limit: 40 },
    });

    expect(response.statusCode).toBe(200);
    expect(mediaCleanupHandler).toHaveBeenCalledWith(40);
    expect(response.json()).toEqual({
      ok: true,
      job: 'media-cleanup',
      result: {
        media: { scanned: 5, deleted: 5 },
        idempotencyCleaned: 2,
      },
    });
    await app.close();
  });

  it('accepts Authorization Bearer token for account-deletion-compensate', async () => {
    const accountDeletionCompensationHandler = jest.fn(async () => ({
      processed: 2,
      failed: 0,
    }));
    const app = await buildWorkerApp({
      internalAuthSecrets: [relayToken, internalSecret],
      accountDeletionCompensationHandler,
    });

    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/internal/jobs/account-deletion-compensate',
      headers: { authorization: `Bearer ${internalSecret}` },
      payload: { limit: 25 },
    });

    expect(response.statusCode).toBe(200);
    expect(accountDeletionCompensationHandler).toHaveBeenCalledWith(25);
    await app.close();
  });

  it('handles TTS task READY (200), FAILED (502 retryable), and invalid payload (400)', async () => {
    const ttsGenerationHandler = jest
      .fn()
      .mockResolvedValueOnce({ status: 'READY', audioKey: 'tts/a.mp3' })
      .mockResolvedValueOnce({ status: 'FAILED', errorCode: 'TTS_TIMEOUT' });

    const app = await buildWorkerApp({
      internalAuthSecrets: [relayToken],
      ttsGenerationHandler,
    });

    const validPayload = {
      taskGroupId: 'grp123456789',
      taskId: 'tsk123456789',
      stepId: 'stp123456789',
      ttsTextHash: 'hash123',
      text: 'Hello world',
      voiceLocale: 'en-US',
    };

    const okRes = await app.inject({
      method: 'POST',
      url: '/api/v1/internal/tasks/tts',
      headers: { 'x-task-relay-token': relayToken },
      payload: validPayload,
    });
    expect(okRes.statusCode).toBe(200);
    expect(okRes.json().result.status).toBe('READY');

    const failRes = await app.inject({
      method: 'POST',
      url: '/api/v1/internal/tasks/tts',
      headers: { 'x-task-relay-token': relayToken },
      payload: validPayload,
    });
    expect(failRes.statusCode).toBe(502);
    expect(failRes.json().ok).toBe(false);

    const badRes = await app.inject({
      method: 'POST',
      url: '/api/v1/internal/tasks/tts',
      headers: { 'x-task-relay-token': relayToken },
      payload: { ...validPayload, unexpected: true },
    });
    expect(badRes.statusCode).toBe(400);
    expect(badRes.json().error.code).toBe('INVALID_PARAMS');

    await app.close();
  });

  it('returns 503 when optional tts-deferred-sweep handler is not configured', async () => {
    const app = await buildWorkerApp({ internalAuthSecrets: [relayToken] });
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/internal/jobs/tts-deferred-sweep',
      headers: { 'x-task-relay-token': relayToken },
      payload: {},
    });
    expect(response.statusCode).toBe(503);
    expect(response.json().error.code).toBe('TTS_DEFERRED_SWEEP_NOT_CONFIGURED');
    await app.close();
  });
});
