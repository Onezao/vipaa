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
    quotaAndBreakerService: {
      checkLearnerQuota: jest.fn().mockResolvedValue({
        source: 'DAILY_FREE',
        allowed: true,
        remaining: 10,
        limit: 12,
      }),
      isCircuitBreakerOpen: jest.fn().mockResolvedValue(false),
      getSystemConfig: jest.fn(),
    },
    mediaService: {
      presignUpload: jest.fn().mockResolvedValue({
        mediaKey: 'media/acc123456789/abc.m4a',
        uploadUrl: 'https://s3.example.com/upload',
        expiresInSec: 300,
        placeholderId: 'plh123456789',
      }),
      presignReadUrl: jest.fn(),
    },
    ...overrides,
  };
}

describe('media.routes (/api/vipaa/v1/media/*)', () => {
  it('returns 503 AI_CIRCUIT_BREAKER_OPEN on media presign when breaker is open', async () => {
    const presignUpload = jest.fn();
    const app = await buildApp(
      makeBaseDeps({
        quotaAndBreakerService: {
          checkLearnerQuota: jest.fn().mockResolvedValue({
            source: 'SELF_CHECKED',
            allowed: false,
            reason: 'CIRCUIT_OPEN',
            remaining: 0,
            limit: 12,
          }),
          isCircuitBreakerOpen: jest.fn().mockResolvedValue(true),
          getSystemConfig: jest.fn(),
        },
        mediaService: {
          presignUpload,
          presignReadUrl: jest.fn(),
        },
      }),
    );

    const response = await app.inject({
      method: 'POST',
      url: '/api/vipaa/v1/media/presign-upload',
      headers: AUTH_HEADERS,
      payload: {
        purpose: 'VISION_PHOTO',
        content_type: 'image/jpeg',
        size_bytes: 1024,
      },
    });

    expect(response.statusCode).toBe(503);
    expect(response.json().error.code).toBe('AI_CIRCUIT_BREAKER_OPEN');
    expect(presignUpload).not.toHaveBeenCalled();
    await app.close();
  });

  it('returns 200 with presigned upload fields when quota allows', async () => {
    const deps = makeBaseDeps();
    const app = await buildApp(deps);

    const response = await app.inject({
      method: 'POST',
      url: '/api/vipaa/v1/media/presign-upload',
      headers: AUTH_HEADERS,
      payload: {
        purpose: 'RECITE_AUDIO',
        content_type: 'audio/mp4',
        size_bytes: 2048,
      },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      media_key: 'media/acc123456789/abc.m4a',
      upload_url: 'https://s3.example.com/upload',
      expires_in_sec: 300,
      placeholder_id: 'plh123456789',
    });
    expect(deps.quotaAndBreakerService?.checkLearnerQuota).toHaveBeenCalledWith(
      'acc123456789',
      'VOICE_SECONDS',
      1,
    );
    await app.close();
  });
});
