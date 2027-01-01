/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import crypto from 'node:crypto';
import { EnvSecureConf } from '@topeetop/env-secure-conf';
import { z } from 'zod';

const CRITICAL_PLAIN_SECRETS: ReadonlyArray<{ plain: string; cipher: string }> = [
  { plain: 'DB_URL', cipher: 'DB_URL_CIPHER' },
  {
    plain: 'JWT_CURRENT_PRIVATE_KEY',
    cipher: 'JWT_CURRENT_PRIVATE_KEY_CIPHER',
  },
  {
    plain: 'JWT_PRIVATE_KEY',
    cipher: 'JWT_CURRENT_PRIVATE_KEY_CIPHER',
  },
  {
    plain: 'DASHSCOPE_API_KEY',
    cipher: 'DASHSCOPE_API_KEY_CIPHER',
  },
];

const envBoolean = (defaultValue: boolean) =>
  z
    .preprocess((val) => {
      if (typeof val === 'string') {
        const normalized = val.trim().toLowerCase();
        if (
          normalized === 'false' ||
          normalized === '0' ||
          normalized === 'no' ||
          normalized === ''
        ) {
          return false;
        }
        if (normalized === 'true' || normalized === '1' || normalized === 'yes') {
          return true;
        }
      }
      return val;
    }, z.boolean())
    .default(defaultValue);

/**
 * Parse a non-negative finite number from an env string; empty or unset falls back to default.
 */
const envNonNegativeNumber = (defaultValue: number) =>
  z
    .preprocess((val) => {
      if (val === undefined || val === null) {
        return defaultValue;
      }
      if (typeof val === 'string') {
        const trimmed = val.trim();
        if (trimmed === '') {
          return defaultValue;
        }
        return Number(trimmed);
      }
      return val;
    }, z.number().finite().min(0))
    .default(defaultValue);

/**
 * Mask database connection string credentials for safe logging.
 */
export function maskDbUrl(url: string): string {
  return url.replace(/\/\/([^:]+):([^@]+)@/, '//***:***@');
}

/**
 * Normalize PEM/DER asymmetric keys (supports escaped `\n`, PKCS#1, PKCS#8/SPKI, and headerless base64).
 */
export function normalizePemKey(
  rawKey: string | undefined,
  labelHint: 'auto' | 'public' | 'private' = 'auto',
): string | undefined {
  if (!rawKey || typeof rawKey !== 'string') {
    return rawKey;
  }

  const trimmed = rawKey.replace(/\\n/g, '\n').trim();
  const isPublic =
    labelHint === 'public' ||
    (/PUBLIC/i.test(trimmed) && !/PRIVATE/i.test(trimmed));

  try {
    if (isPublic) {
      const publicKeyObj = crypto.createPublicKey(trimmed);
      if (trimmed.includes('-----BEGIN RSA PUBLIC KEY-----')) {
        return publicKeyObj
          .export({ type: 'spki', format: 'pem' })
          .toString()
          .trim();
      }
      return trimmed;
    }
    crypto.createPrivateKey(trimmed);
    return trimmed;
  } catch {
    // Continue to structural PEM reconstruction
  }

  const body = trimmed
    .replace(/-----BEGIN[^-]+-----/g, '')
    .replace(/-----END[^-]+-----/g, '')
    .replace(/[\r\n\s"']/g, '');

  if (!body) {
    return trimmed;
  }

  const lines: string[] = [];
  for (let i = 0; i < body.length; i += 64) {
    lines.push(body.substring(i, i + 64));
  }
  const formattedBody = lines.join('\n');

  const assemble = (type: string) =>
    `-----BEGIN ${type}-----\n${formattedBody}\n-----END ${type}-----\n`;

  const candidates = isPublic
    ? ['PUBLIC KEY', 'RSA PUBLIC KEY']
    : ['PRIVATE KEY', 'RSA PRIVATE KEY'];

  for (const type of candidates) {
    const pem = assemble(type);
    try {
      if (isPublic) {
        const keyObj = crypto.createPublicKey(pem);
        return keyObj.export({ type: 'spki', format: 'pem' }).toString().trim();
      }
      crypto.createPrivateKey(pem);
      return pem.trim();
    } catch {
      // Try next PEM header
    }
  }

  try {
    const der = Buffer.from(body, 'base64');
    if (isPublic) {
      try {
        return crypto
          .createPublicKey({ key: der, format: 'der', type: 'spki' })
          .export({ type: 'spki', format: 'pem' })
          .toString()
          .trim();
      } catch {
        return crypto
          .createPublicKey({ key: der, format: 'der', type: 'pkcs1' })
          .export({ type: 'spki', format: 'pem' })
          .toString()
          .trim();
      }
    }

    try {
      return crypto
        .createPrivateKey({ key: der, format: 'der', type: 'pkcs8' })
        .export({ type: 'pkcs8', format: 'pem' })
        .toString()
        .trim();
    } catch {
      return crypto
        .createPrivateKey({ key: der, format: 'der', type: 'pkcs1' })
        .export({ type: 'pkcs8', format: 'pem' })
        .toString()
        .trim();
    }
  } catch {
    return assemble(candidates[0]).trim();
  }
}

export interface ResolveSecretOptions {
  keyType?: 'auto' | 'public' | 'private';
  isPem?: boolean;
}

/**
 * Resolve an encrypted `*_CIPHER` env var via EnvSecureConf, or fall back to its plaintext sibling.
 */
export function resolveCipherOrPlain(
  env: NodeJS.ProcessEnv,
  cipherKey: string,
  plainKey?: string,
  options?: ResolveSecretOptions,
): string | undefined {
  const cipherVal = env[cipherKey]?.trim();
  const plainVal = plainKey ? env[plainKey]?.trim() : undefined;
  const masterKey = env.SECRET_MASTER_KEY?.trim();
  const labelHint = options?.keyType ?? (options?.isPem ? 'auto' : undefined);

  if (cipherVal) {
    if (labelHint && cipherVal.startsWith('-----BEGIN')) {
      throw new Error(
        `${cipherKey} must contain an EnvSecureConf-encrypted value, not plaintext PEM. Encrypt it with EnvSecureConf or use ${plainKey ?? 'the plaintext env var'} in non-production.`,
      );
    }
    if (!masterKey) {
      throw new Error(
        `SECRET_MASTER_KEY is required to decrypt ${cipherKey}`,
      );
    }
    const decrypted = EnvSecureConf.decrypt(cipherVal, masterKey);
    return labelHint ? normalizePemKey(decrypted, labelHint) : decrypted;
  }

  if (plainVal) {
    return labelHint ? normalizePemKey(plainVal, labelHint) : plainVal;
  }

  return undefined;
}

export const backendEnvSchema = z.object({
  NODE_ENV: z
    .enum(['development', 'production', 'test'])
    .default('development'),
  PREVIEW_MODE: envBoolean(false),
  PORT: z.coerce.number().int().min(1).max(65535).default(8080),
  HOST: z.string().min(1).default('0.0.0.0'),
  SECRET_MASTER_KEY: z.string().optional(),
  CORS_ORIGIN: z.string().default('*'),
  DB_URL: z.string().optional(),
  DB_USE_SSL: envBoolean(false),
  MOUNT_AUTH_PLUGIN: envBoolean(false),
  CACHE_DRIVER: z.enum(['redis', 'memory', 'db']).default('memory'),
  REDIS_URL: z.string().optional(),

  // JWT Two-Slot (Dream convention)
  JWT_CURRENT_VERSION: z.string().min(1).default('v1'),
  JWT_CURRENT_PUBLIC_KEY: z.string().optional(),
  JWT_CURRENT_PRIVATE_KEY: z.string().optional(),
  JWT_PREVIOUS_VERSION: z.string().optional(),
  JWT_PREVIOUS_PUBLIC_KEY: z.string().optional(),

  // S3 Private Storage
  S3_BUCKET: z.string().optional(),
  S3_REGION: z.string().optional(),
  S3_ENDPOINT: z.string().optional(),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),

  // Delivery (optional)
  DELIVERY_ENDPOINT: z.string().optional(),
  DELIVERY_PSK: z.string().optional(),

  // TaskRelay
  TASK_RELAY_ENDPOINT: z.string().optional(),
  TASK_RELAY_PSK: z.string().optional(),
  TASK_RELAY_QUEUE_NAME: z.string().min(1).default('default'),
  WORKER_TTS_CALLBACK_URL: z.string().optional(),

  // DashScope AI
  DASHSCOPE_API_KEY: z.string().optional(),
  DASHSCOPE_API_KEY_CIPHER: z.string().optional(),
  DASHSCOPE_BASE_URL: z
    .string()
    .min(1)
    .default('https://dashscope.aliyuncs.com'),
  DASHSCOPE_ASR_MODEL: z
    .string()
    .min(1)
    .default('qwen-audio-3.1-understanding'),
  VOICE_RECITE_TRANSCRIBE_MODE: z
    .enum(['UNDERSTANDING', 'PLAIN_ASR'])
    .default('UNDERSTANDING'),
  DASHSCOPE_PLAIN_ASR_MODEL: z
    .string()
    .min(1)
    .default('fun-asr-flash-2026-06-15'),
  DASHSCOPE_UNDERSTANDING_INPUT_PRICE_PER_M_TOKENS: envNonNegativeNumber(0),
  DASHSCOPE_UNDERSTANDING_OUTPUT_PRICE_PER_M_TOKENS: envNonNegativeNumber(0),
  DASHSCOPE_VLM_MODEL: z.string().min(1).default('qwen3.8-flash'),
});

export type BackendEnvConfig = z.infer<typeof backendEnvSchema>;

function assertStrictProductionPolicy(
  env: NodeJS.ProcessEnv,
  config: BackendEnvConfig,
): void {
  const isStrictProd = config.NODE_ENV === 'production' && !config.PREVIEW_MODE;
  if (!isStrictProd) {
    return;
  }

  for (const secret of CRITICAL_PLAIN_SECRETS) {
    if (env[secret.plain]?.trim() && !env[secret.cipher]?.trim()) {
      throw new Error(
        `Plaintext ${secret.plain} is prohibited in production. Use ${secret.cipher} instead.`,
      );
    }
  }

  if (!config.DB_URL?.trim()) {
    throw new Error('DB_URL or DB_URL_CIPHER is required in production.');
  }

  if (config.MOUNT_AUTH_PLUGIN && !config.JWT_CURRENT_PUBLIC_KEY?.trim()) {
    throw new Error(
      'JWT_CURRENT_PUBLIC_KEY is required when MOUNT_AUTH_PLUGIN is enabled in production.',
    );
  }
}

export function loadBackendEnv(
  env: NodeJS.ProcessEnv = process.env,
): BackendEnvConfig {
  const resolvedDbUrl = resolveCipherOrPlain(env, 'DB_URL_CIPHER', 'DB_URL');
  const resolvedJwtPublicKey = resolveCipherOrPlain(
    env,
    'JWT_CURRENT_PUBLIC_KEY_CIPHER',
    'JWT_CURRENT_PUBLIC_KEY',
    { keyType: 'public' },
  );
  const resolvedJwtPrivateKey =
    resolveCipherOrPlain(
      env,
      'JWT_CURRENT_PRIVATE_KEY_CIPHER',
      'JWT_CURRENT_PRIVATE_KEY',
      { keyType: 'private' },
    ) ?? normalizePemKey(env.JWT_PRIVATE_KEY?.trim(), 'private');
  const resolvedJwtPrevPublicKey = resolveCipherOrPlain(
    env,
    'JWT_PREVIOUS_PUBLIC_KEY_CIPHER',
    'JWT_PREVIOUS_PUBLIC_KEY',
    { keyType: 'public' },
  );
  const resolvedS3SecretAccessKey = resolveCipherOrPlain(
    env,
    'S3_SECRET_ACCESS_KEY_CIPHER',
    'S3_SECRET_ACCESS_KEY',
  );
  const resolvedTaskRelayPsk =
    resolveCipherOrPlain(env, 'TASK_RELAY_PSK_CIPHER', 'TASK_RELAY_PSK') ??
    env.TASK_RELAY_TOKEN?.trim();
  const resolvedDashScopeApiKey = resolveCipherOrPlain(
    env,
    'DASHSCOPE_API_KEY_CIPHER',
    'DASHSCOPE_API_KEY',
  );

  const candidate: Record<string, unknown> = {
    NODE_ENV: env.NODE_ENV,
    PREVIEW_MODE: env.PREVIEW_MODE,
    PORT: env.PORT,
    HOST: env.HOST,
    SECRET_MASTER_KEY: env.SECRET_MASTER_KEY,
    CORS_ORIGIN: env.CORS_ORIGIN,
    DB_URL: resolvedDbUrl,
    DB_USE_SSL: env.DB_USE_SSL,
    MOUNT_AUTH_PLUGIN: env.MOUNT_AUTH_PLUGIN,
    CACHE_DRIVER: env.CACHE_DRIVER,
    REDIS_URL: env.REDIS_URL,
    JWT_CURRENT_VERSION: env.JWT_CURRENT_VERSION,
    JWT_CURRENT_PUBLIC_KEY: resolvedJwtPublicKey,
    JWT_CURRENT_PRIVATE_KEY: resolvedJwtPrivateKey,
    JWT_PREVIOUS_VERSION: env.JWT_PREVIOUS_VERSION,
    JWT_PREVIOUS_PUBLIC_KEY: resolvedJwtPrevPublicKey,
    S3_BUCKET: env.S3_BUCKET,
    S3_REGION: env.S3_REGION,
    S3_ENDPOINT: env.S3_ENDPOINT,
    S3_ACCESS_KEY_ID: env.S3_ACCESS_KEY_ID,
    S3_SECRET_ACCESS_KEY: resolvedS3SecretAccessKey,
    DELIVERY_ENDPOINT: env.DELIVERY_ENDPOINT,
    DELIVERY_PSK: env.DELIVERY_PSK,
    TASK_RELAY_ENDPOINT: env.TASK_RELAY_ENDPOINT,
    TASK_RELAY_PSK: resolvedTaskRelayPsk || undefined,
    TASK_RELAY_QUEUE_NAME: env.TASK_RELAY_QUEUE_NAME,
    WORKER_TTS_CALLBACK_URL: env.WORKER_TTS_CALLBACK_URL,
    DASHSCOPE_API_KEY: resolvedDashScopeApiKey,
    DASHSCOPE_API_KEY_CIPHER: env.DASHSCOPE_API_KEY_CIPHER,
    DASHSCOPE_BASE_URL: env.DASHSCOPE_BASE_URL,
    DASHSCOPE_ASR_MODEL: env.DASHSCOPE_ASR_MODEL,
    VOICE_RECITE_TRANSCRIBE_MODE: env.VOICE_RECITE_TRANSCRIBE_MODE,
    DASHSCOPE_PLAIN_ASR_MODEL: env.DASHSCOPE_PLAIN_ASR_MODEL,
    DASHSCOPE_UNDERSTANDING_INPUT_PRICE_PER_M_TOKENS:
      env.DASHSCOPE_UNDERSTANDING_INPUT_PRICE_PER_M_TOKENS,
    DASHSCOPE_UNDERSTANDING_OUTPUT_PRICE_PER_M_TOKENS:
      env.DASHSCOPE_UNDERSTANDING_OUTPUT_PRICE_PER_M_TOKENS,
    DASHSCOPE_VLM_MODEL: env.DASHSCOPE_VLM_MODEL,
  };

  const config = backendEnvSchema.parse(candidate);
  assertStrictProductionPolicy(env, config);
  return config;
}
