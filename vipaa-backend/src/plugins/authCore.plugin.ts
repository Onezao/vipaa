/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyInstance } from 'fastify';
import {
  ApiError,
  CacheServiceFactory,
  JwtAuthHook,
  LoggerFactory,
  setSharedConfig,
} from '@topeetop/shared-core';
import {
  CaptchaProvider,
  JwtTokenProvider,
  SecurityError,
  SecurityErrorCode,
  type JwtConfig,
} from '@topeetop/security-core';
import { DeliveryClient } from '@topeetop/delivery-client';
import {
  AuthController,
  AuthService,
  PolicyController,
  StorageService,
  SystemConfigService,
  ValidationService,
  VerificationCodeController,
  VerificationCodeService,
  createAuthFastifyPlugin,
  createJwksFastifyPlugin,
} from '@topeetop/auth-core';
import type { AccessTokenVerifier } from '../composition/backend.composition.js';
import { normalizePemKey, type BackendEnvConfig } from '../config/env.config.js';
import { authAccountPolicyGuard } from './authAccountPolicy.js';

export interface AuthCorePluginDeps {
  executeQuery: (sql: string, params?: unknown[]) => Promise<unknown[]>;
}

/**
 * Build a two-slot JwtTokenProvider from validated backend configuration.
 */
export function createJwtProviderFromConfig(
  config: BackendEnvConfig,
): JwtTokenProvider | null {
  if (!config.JWT_CURRENT_PUBLIC_KEY) {
    return null;
  }

  const currentPublicKey =
    normalizePemKey(config.JWT_CURRENT_PUBLIC_KEY, 'public') ??
    config.JWT_CURRENT_PUBLIC_KEY;
  const currentPrivateKey = config.JWT_CURRENT_PRIVATE_KEY
    ? normalizePemKey(config.JWT_CURRENT_PRIVATE_KEY, 'private')
    : undefined;
  const previousPublicKey = config.JWT_PREVIOUS_PUBLIC_KEY
    ? normalizePemKey(config.JWT_PREVIOUS_PUBLIC_KEY, 'public')
    : undefined;

  const jwtConfig: JwtConfig = {
    mode: 'two-slot',
    current: {
      version: config.JWT_CURRENT_VERSION,
      publicKey: currentPublicKey,
      ...(currentPrivateKey ? { privateKey: currentPrivateKey } : {}),
    },
    ...(previousPublicKey
      ? {
          previous: {
            version: config.JWT_PREVIOUS_VERSION || 'v0',
            publicKey: previousPublicKey,
          },
        }
      : {}),
  };

  if (config.DB_URL) {
    setSharedConfig({
      dbUrl: config.DB_URL,
      jwt: {
        publicKey: currentPublicKey,
        privateKey: currentPrivateKey,
        kid: config.JWT_CURRENT_VERSION,
      },
      useSsl: config.DB_USE_SSL,
    });
  }

  return new JwtTokenProvider(jwtConfig);
}

/**
 * Create an AccessTokenVerifier backed by JwtTokenProvider.
 */
export function createAccessTokenVerifier(
  jwtProvider: JwtTokenProvider,
): AccessTokenVerifier {
  return async (token: string) => {
    try {
      const payload = jwtProvider.verifyToken(token);
      if (
        !payload ||
        typeof payload.userId !== 'string' ||
        !payload.userId.trim()
      ) {
        throw new ApiError('Invalid token', 401, 'TOKEN_INVALID');
      }
      return { accountId: payload.userId.trim() };
    } catch (error: unknown) {
      if (ApiError.isApiError(error)) {
        throw error;
      }
      if (
        error instanceof SecurityError &&
        error.code === SecurityErrorCode.AUTH_EXPIRED
      ) {
        throw new ApiError('Invalid or expired token', 401, 'TOKEN_EXPIRED');
      }
      throw new ApiError('Invalid token', 401, 'TOKEN_INVALID');
    }
  };
}

/**
 * Attach container.tokenProvider and container.jwt for @topeetop/shared-core JwtAuthHook.
 */
export function decorateJwtContainer(
  app: FastifyInstance,
  jwtProvider: JwtTokenProvider,
): void {
  if (app.hasDecorator('container')) {
    const existing = ((app as unknown as { container?: Record<string, unknown> })
      .container ?? {}) as Record<string, unknown>;
    existing.tokenProvider = jwtProvider;
    existing.jwt = jwtProvider;
    return;
  }

  app.decorate('container', {
    tokenProvider: jwtProvider,
    jwt: jwtProvider,
  });
}

/**
 * Initialize and mount @topeetop/auth-core routes and JWKS endpoint.
 */
export async function registerAuthCorePlugin(
  app: FastifyInstance,
  config: BackendEnvConfig,
  deps: AuthCorePluginDeps,
): Promise<void> {
  const jwtProvider = createJwtProviderFromConfig(config);
  if (!jwtProvider) {
    throw new Error(
      'JWT_CURRENT_PUBLIC_KEY is required when MOUNT_AUTH_PLUGIN is enabled',
    );
  }

  decorateJwtContainer(app, jwtProvider);

  const logger = LoggerFactory.create('auth-core');
  const dbAdapter = {
    executeQuery: (query: string, params?: unknown[]) =>
      deps.executeQuery(query, params),
  };

  const cache = CacheServiceFactory.create({
    driver: config.CACHE_DRIVER === 'redis' ? 'redis' : 'memory',
    redisUrl: config.REDIS_URL,
  });

  const captchaProvider = new CaptchaProvider();
  const deliveryEndpoint = config.DELIVERY_ENDPOINT?.trim();
  const deliveryPsk = config.DELIVERY_PSK?.trim();
  const deliveryClient =
    deliveryEndpoint && deliveryPsk
      ? new DeliveryClient(deliveryEndpoint, deliveryPsk)
      : undefined;

  const systemConfigService = new SystemConfigService({ db: dbAdapter });
  const validationService = new ValidationService({
    systemConfig: systemConfigService,
  });
  const storageService = new StorageService({
    bucket: config.S3_BUCKET || 'vipaa-media',
    publicDomain: '',
    region: config.S3_REGION || 'auto',
    endpoint: config.S3_ENDPOINT || 'https://s3.placeholder.local',
    accessKeyId: config.S3_ACCESS_KEY_ID || 'placeholder',
    secretAccessKey: config.S3_SECRET_ACCESS_KEY || 'placeholder',
  });

  const verificationCodeService = new VerificationCodeService({
    db: dbAdapter,
    cache,
    delivery: deliveryClient,
    systemConfig: systemConfigService,
    logger,
  });

  const authService = new AuthService({
    db: dbAdapter,
    cache,
    jwt: jwtProvider,
    captcha: captchaProvider,
    delivery: deliveryClient,
    verificationCode: verificationCodeService,
    systemConfig: systemConfigService,
    validation: validationService,
    storage: storageService,
    logger,
  });

  const authController = new AuthController(authService);
  const policyController = new PolicyController({
    getByFilename: async () => null,
  });
  const verificationCodeController = new VerificationCodeController(
    verificationCodeService,
    authService,
  );

  await app.register(
    async (authScope) => {
      authScope.addHook('preHandler', authAccountPolicyGuard);
      await authScope.register(
        createAuthFastifyPlugin({
          authController,
          policyController,
          verificationCodeController,
          authHook: JwtAuthHook,
        }),
      );
    },
    { prefix: '/api/auth/v1' },
  );

  await app.register(createJwksFastifyPlugin(jwtProvider), {
    prefix: '/api/auth/.well-known',
  });
}
