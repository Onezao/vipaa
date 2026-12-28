/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import crypto from 'node:crypto';
import Fastify, { type FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { ApiError } from '@topeetop/shared-core';
import { buildApp } from '../../src/app.js';
import { loadBackendEnv } from '../../src/config/env.config.js';
import {
  createAccessTokenVerifier,
  createJwtProviderFromConfig,
  decorateJwtContainer,
} from '../../src/plugins/authCore.plugin.js';

const { publicKey: CURRENT_PUB, privateKey: CURRENT_PRIV } =
  crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

const { publicKey: PREV_PUB, privateKey: PREV_PRIV } =
  crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

describe('authCore.plugin', () => {
  it('returns null from createJwtProviderFromConfig when public key is missing', () => {
    const config = loadBackendEnv({});
    expect(createJwtProviderFromConfig(config)).toBeNull();
  });

  it('signs and verifies two-slot tokens across current and previous keys', () => {
    const config = loadBackendEnv({
      JWT_CURRENT_VERSION: 'v2',
      JWT_CURRENT_PUBLIC_KEY: CURRENT_PUB,
      JWT_CURRENT_PRIVATE_KEY: CURRENT_PRIV,
      JWT_PREVIOUS_VERSION: 'v1',
      JWT_PREVIOUS_PUBLIC_KEY: PREV_PUB,
    });

    const provider = createJwtProviderFromConfig(config);
    expect(provider).not.toBeNull();

    const { accessToken } = provider!.signTokens({ userId: 'acc123456789' });
    const decoded = provider!.verifyToken(accessToken);
    expect(decoded.userId).toBe('acc123456789');

    const prevConfig = loadBackendEnv({
      JWT_CURRENT_VERSION: 'v1',
      JWT_CURRENT_PUBLIC_KEY: PREV_PUB,
      JWT_CURRENT_PRIVATE_KEY: PREV_PRIV,
    });
    const prevProvider = createJwtProviderFromConfig(prevConfig)!;
    const { accessToken: prevToken } = prevProvider.signTokens({
      userId: 'acc987654321',
    });
    expect(provider!.verifyToken(prevToken).userId).toBe('acc987654321');
  });

  it('maps userId to accountId and maps errors to ApiError codes', async () => {
    const config = loadBackendEnv({
      JWT_CURRENT_VERSION: 'v1',
      JWT_CURRENT_PUBLIC_KEY: CURRENT_PUB,
      JWT_CURRENT_PRIVATE_KEY: CURRENT_PRIV,
    });
    const provider = createJwtProviderFromConfig(config)!;
    const verify = createAccessTokenVerifier(provider);

    const { accessToken } = provider.signTokens({ userId: 'acc123456789' });
    await expect(verify(accessToken)).resolves.toEqual({
      accountId: 'acc123456789',
    });

    await expect(verify('not-a-valid-jwt')).rejects.toMatchObject({
      statusCode: 401,
      errorCode: 'TOKEN_INVALID',
    });

    const { accessToken: expiredToken } = provider.signTokens(
      { userId: 'acc123456789' },
      { accessTokenTtl: '-1s' },
    );
    await expect(verify(expiredToken)).rejects.toMatchObject({
      statusCode: 401,
      errorCode: 'TOKEN_EXPIRED',
    });

    const { accessToken: emptyUserToken } = provider.signTokens({ userId: '' });
    await expect(verify(emptyUserToken)).rejects.toThrow(ApiError);
    await expect(verify(emptyUserToken)).rejects.toMatchObject({
      statusCode: 401,
      errorCode: 'TOKEN_INVALID',
    });
  });

  it('decorates container.tokenProvider and container.jwt for new and existing containers', async () => {
    const config = loadBackendEnv({
      JWT_CURRENT_VERSION: 'v1',
      JWT_CURRENT_PUBLIC_KEY: CURRENT_PUB,
    });
    const provider = createJwtProviderFromConfig(config)!;

    const appNew = Fastify();
    decorateJwtContainer(appNew, provider);
    const containerNew = (
      appNew as unknown as { container: Record<string, unknown> }
    ).container;
    expect(containerNew.tokenProvider).toBe(provider);
    expect(containerNew.jwt).toBe(provider);
    await appNew.close();

    const appExisting = Fastify();
    appExisting.decorate('container', { existingKey: 'keep-me' });
    decorateJwtContainer(appExisting, provider);
    const containerExisting = (
      appExisting as unknown as { container: Record<string, unknown> }
    ).container;
    expect(containerExisting.existingKey).toBe('keep-me');
    expect(containerExisting.tokenProvider).toBe(provider);
    expect(containerExisting.jwt).toBe(provider);
    await appExisting.close();
  });

  it('compiles zod body schemas on mounted authCorePlugin routes without FST_ERR_SCH_VALIDATION_BUILD', async () => {
    const mockAuthPlugin: FastifyPluginAsync = async (instance) => {
      instance.post(
        '/mock-zod',
        {
          schema: {
            body: z.object({ email: z.string() }),
          },
        },
        async (request) => ({ ok: true, body: request.body }),
      );
    };

    const app = await buildApp({ authCorePlugin: mockAuthPlugin });
    try {
      const validRes = await app.inject({
        method: 'POST',
        url: '/api/auth/v1/mock-zod',
        payload: { email: 'user@topee.top' },
      });
      expect(validRes.statusCode).toBe(200);
      expect(validRes.json()).toEqual({
        ok: true,
        body: { email: 'user@topee.top' },
      });

      const invalidRes = await app.inject({
        method: 'POST',
        url: '/api/auth/v1/mock-zod',
        payload: { email: 123 },
      });
      expect(invalidRes.statusCode).toBe(400);
    } finally {
      await app.close();
    }
  });
});
