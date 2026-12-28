/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

declare module '@topeetop/auth-core' {
  import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
  import type { DeliveryClient } from '@topeetop/delivery-client';
  import type { CaptchaProvider, JwtTokenProvider } from '@topeetop/security-core';

  export interface AuthDbAdapter {
    executeQuery(query: string, params?: unknown[]): Promise<unknown[]>;
  }

  export interface AuthCacheAdapter {
    get(key: string): Promise<string | null>;
    set(key: string, value: string, ttlSeconds?: number): Promise<void>;
    del(key: string): Promise<void>;
    incr(key: string, ttlSeconds?: number): Promise<number>;
  }

  export interface AuthLogger {
    info(message: string, ...args: unknown[]): void;
    warn(message: string, ...args: unknown[]): void;
    error(message: string, ...args: unknown[]): void;
    debug?(message: string, ...args: unknown[]): void;
  }

  export class SystemConfigService {
    constructor(deps: { db: AuthDbAdapter });
  }

  export class ValidationService {
    constructor(deps: { systemConfig: SystemConfigService });
  }

  export class StorageService {
    constructor(config: {
      bucket: string;
      publicDomain: string;
      region: string;
      endpoint: string;
      accessKeyId: string;
      secretAccessKey: string;
    });
  }

  export class VerificationCodeService {
    constructor(deps: {
      db: AuthDbAdapter;
      cache: AuthCacheAdapter;
      delivery?: DeliveryClient;
      systemConfig: SystemConfigService;
      logger?: AuthLogger;
    });
  }

  export class AuthService {
    constructor(deps: {
      db: AuthDbAdapter;
      cache: AuthCacheAdapter;
      jwt: JwtTokenProvider;
      captcha: CaptchaProvider;
      delivery?: DeliveryClient;
      verificationCode: VerificationCodeService;
      systemConfig: SystemConfigService;
      validation: ValidationService;
      storage: StorageService;
      logger?: AuthLogger;
    });
  }

  export class AuthController {
    constructor(authService: AuthService);
  }

  export class PolicyController {
    constructor(policyService: {
      getByFilename(filename: string): Promise<unknown | null>;
    });
  }

  export class VerificationCodeController {
    constructor(
      verificationCodeService: VerificationCodeService,
      authService: AuthService,
    );
  }

  export type AuthFastifyHook = (
    request: FastifyRequest,
    reply: FastifyReply,
  ) => Promise<void> | void;

  export function createAuthFastifyPlugin(deps: {
    authController: AuthController;
    policyController: PolicyController;
    verificationCodeController: VerificationCodeController;
    authHook: AuthFastifyHook;
  }): FastifyPluginAsync;

  export function createJwksFastifyPlugin(
    jwtProvider: JwtTokenProvider,
  ): FastifyPluginAsync;
}
