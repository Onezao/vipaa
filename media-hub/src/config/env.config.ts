/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError } from '@topeetop/shared-core';
import { z } from 'zod';
import { DEFAULT_DASHSCOPE_TTS_WS_URL } from '../adapters/dashscopeTts.adapter.js';
import { DEFAULT_MEDIA_HUB_QUEUE_NAME } from '../adapters/taskRelay.adapter.js';
import { DEFAULT_GLOBAL_PROD_DAILY_BUDGET_FEN } from '../services/AppAuthAndBudgetService.js';
import {
  DEFAULT_DASHSCOPE_RESERVE_FEN_PER_1K_CHARS,
  DEFAULT_GOOGLE_RESERVE_FEN_PER_1K_CHARS,
  DEFAULT_TTS_JOB_TIMEOUT_SEC,
} from '../services/MediaHubTtsService.js';
import {
  DEFAULT_WEBHOOK_MAX_ATTEMPTS,
  DEFAULT_WEBHOOK_TIMEOUT_MS,
} from '../services/WebhookDispatcherService.js';

export const DEFAULT_MEDIA_HUB_PORT = 8083;
export const DEFAULT_MEDIA_HUB_HOST = '0.0.0.0';
export const DEFAULT_DB_POOL_MAX = 3;
export const MAX_DB_POOL_MAX = 5;
export const DEFAULT_DB_SSL_MODE = 'require';
export const DEFAULT_DB_IDLE_TIMEOUT_MS = 15_000;
export const DEFAULT_DB_CONNECTION_TIMEOUT_MS = 5_000;
export const DEFAULT_METADATA_CACHE_TTL_SEC = 60;
export const DEFAULT_DASHSCOPE_REQUEST_TIMEOUT_MS = 60_000;
export const DEFAULT_GOOGLE_TTS_REQUEST_TIMEOUT_MS = 30_000;

const FORBIDDEN_MOCK_ENV_KEYS: readonly string[] = [
  'MOCK_TTS',
  'ALLOW_MOCK_TTS',
  'USE_MOCK_TTS',
  'ENABLE_MOCK_TTS',
  'TTS_MOCK',
  'MEDIA_HUB_MOCK_TTS',
  'MOCK_PROVIDER',
];

const EXPLICIT_FALSE_VALUES = new Set(['', 'false', '0', 'no', 'off']);

function normalizeOptionalString(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function firstNonEmptyEnv(
  env: NodeJS.ProcessEnv,
  ...keys: string[]
): string | undefined {
  for (const key of keys) {
    const normalized = normalizeOptionalString(env[key]);
    if (normalized !== undefined) {
      return normalized;
    }
  }
  return undefined;
}

function envInt(options: {
  defaultValue: number;
  min: number;
  max?: number;
}) {
  const baseSchema =
    options.max !== undefined
      ? z.number().int().min(options.min).max(options.max)
      : z.number().int().min(options.min);

  return z
    .preprocess((value) => {
      if (value === undefined || value === null) {
        return options.defaultValue;
      }
      if (typeof value === 'string') {
        const trimmed = value.trim();
        if (trimmed.length === 0) {
          return options.defaultValue;
        }
        return Number(trimmed);
      }
      return value;
    }, baseSchema)
    .default(options.defaultValue);
}

function parseWebhookSecretsJson(raw: string | undefined): Record<string, string> {
  if (!raw) {
    return {};
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new ApiError(
      'WEBHOOK_SECRETS_JSON must be a valid JSON object mapping secretRef to secret string',
      500,
      'INVALID_WEBHOOK_SECRETS_JSON',
    );
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new ApiError(
      'WEBHOOK_SECRETS_JSON must be a JSON object mapping secretRef to secret string',
      500,
      'INVALID_WEBHOOK_SECRETS_JSON',
    );
  }

  const record: Record<string, string> = {};
  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (typeof value !== 'string') {
      throw new ApiError(
        'WEBHOOK_SECRETS_JSON values must be strings',
        500,
        'INVALID_WEBHOOK_SECRETS_JSON',
      );
    }
    const trimmedKey = key.trim();
    const trimmedValue = value.trim();
    if (trimmedKey.length > 0 && trimmedValue.length > 0) {
      record[trimmedKey] = trimmedValue;
    }
  }

  return record;
}

/**
 * Hard startup guard preventing any mock TTS switch from ever booting on shared Media Hub.
 */
export function assertNoMockTtsEnabled(env: NodeJS.ProcessEnv): void {
  for (const key of FORBIDDEN_MOCK_ENV_KEYS) {
    const rawValue = env[key];
    if (rawValue === undefined) {
      continue;
    }
    const normalized = rawValue.trim().toLowerCase();
    if (!EXPLICIT_FALSE_VALUES.has(normalized)) {
      throw new ApiError(
        `MOCK_TTS_FORBIDDEN_ON_SHARED_HUB: Environment variable ${key} cannot be enabled on shared Media Hub`,
        500,
        'MOCK_TTS_FORBIDDEN_ON_SHARED_HUB',
      );
    }
  }
}

export const dbSslModeSchema = z.enum([
  'require',
  'verify-ca',
  'verify-full',
  'disable',
]);

export type DbSslMode = z.infer<typeof dbSslModeSchema>;

export const mediaHubEnvSchema = z.object({
  NODE_ENV: z
    .enum(['development', 'production', 'test'])
    .default('development'),
  PORT: envInt({ defaultValue: DEFAULT_MEDIA_HUB_PORT, min: 1, max: 65535 }),
  HOST: z.string().trim().min(1).default(DEFAULT_MEDIA_HUB_HOST),

  // Guangzhou PostgreSQL (cross-internet small pool guardrails for Hong Kong SCF)
  DATABASE_URL: z.string().trim().min(1).optional(),
  DB_POOL_MAX: envInt({
    defaultValue: DEFAULT_DB_POOL_MAX,
    min: 1,
    max: MAX_DB_POOL_MAX,
  }),
  DB_SSL_MODE: dbSslModeSchema.default(DEFAULT_DB_SSL_MODE),
  DB_IDLE_TIMEOUT_MS: envInt({
    defaultValue: DEFAULT_DB_IDLE_TIMEOUT_MS,
    min: 1000,
    max: 600_000,
  }),
  DB_CONNECTION_TIMEOUT_MS: envInt({
    defaultValue: DEFAULT_DB_CONNECTION_TIMEOUT_MS,
    min: 500,
    max: 60_000,
  }),

  // Budget & Caching
  GLOBAL_PROD_DAILY_BUDGET_FEN: envInt({
    defaultValue: DEFAULT_GLOBAL_PROD_DAILY_BUDGET_FEN,
    min: 0,
  }),
  METADATA_CACHE_TTL_SEC: envInt({
    defaultValue: DEFAULT_METADATA_CACHE_TTL_SEC,
    min: 0,
    max: 3600,
  }),
  TTS_JOB_TIMEOUT_SEC: envInt({
    defaultValue: DEFAULT_TTS_JOB_TIMEOUT_SEC,
    min: 10,
    max: 3600,
  }),
  DASHSCOPE_FEN_PER_1K_CHARS: envInt({
    defaultValue: DEFAULT_DASHSCOPE_RESERVE_FEN_PER_1K_CHARS,
    min: 0,
  }),
  GOOGLE_FEN_PER_1K_CHARS: envInt({
    defaultValue: DEFAULT_GOOGLE_RESERVE_FEN_PER_1K_CHARS,
    min: 0,
  }),

  // TaskRelay Async Queue
  TASK_RELAY_ENDPOINT: z.string().trim().min(1).optional(),
  TASK_RELAY_PSK: z.string().trim().min(1).optional(),
  TASK_RELAY_CALLBACK_PSK: z.string().trim().min(1).optional(),
  TASK_RELAY_QUEUE_NAME: z
    .string()
    .trim()
    .min(1)
    .default(DEFAULT_MEDIA_HUB_QUEUE_NAME),
  WORKER_CALLBACK_URL: z.string().trim().min(1).optional(),

  // Object Storage (Guangzhou COS / S3) & Domestic CDN
  S3_BUCKET: z.string().trim().min(1).optional(),
  S3_REGION: z.string().trim().min(1).optional(),
  S3_ENDPOINT: z.string().trim().min(1).optional(),
  S3_ACCESS_KEY_ID: z.string().trim().min(1).optional(),
  S3_SECRET_ACCESS_KEY: z.string().trim().min(1).optional(),
  PUBLIC_CDN_BASE_URL: z.string().trim().min(1).optional(),

  // DashScope TTS (zh-CN)
  DASHSCOPE_API_KEY: z.string().trim().min(1).optional(),
  DASHSCOPE_TTS_WS_URL: z
    .string()
    .trim()
    .min(1)
    .default(DEFAULT_DASHSCOPE_TTS_WS_URL),
  DASHSCOPE_REQUEST_TIMEOUT_MS: envInt({
    defaultValue: DEFAULT_DASHSCOPE_REQUEST_TIMEOUT_MS,
    min: 1000,
    max: 300_000,
  }),

  // Google Cloud TTS (en-*)
  GCP_SERVICE_ACCOUNT_JSON: z.string().trim().min(1).optional(),
  GOOGLE_TTS_API_KEY: z.string().trim().min(1).optional(),
  GOOGLE_TTS_REQUEST_TIMEOUT_MS: envInt({
    defaultValue: DEFAULT_GOOGLE_TTS_REQUEST_TIMEOUT_MS,
    min: 1000,
    max: 300_000,
  }),

  // Webhook Secrets Map (secret_ref -> HMAC secret) & Delivery Tunables
  WEBHOOK_SECRETS_JSON: z.record(z.string(), z.string()).default({}),
  WEBHOOK_TIMEOUT_MS: envInt({
    defaultValue: DEFAULT_WEBHOOK_TIMEOUT_MS,
    min: 1000,
    max: 60_000,
  }),
  WEBHOOK_MAX_ATTEMPTS: envInt({
    defaultValue: DEFAULT_WEBHOOK_MAX_ATTEMPTS,
    min: 1,
    max: 10,
  }),
});

export type MediaHubEnvConfig = z.infer<typeof mediaHubEnvSchema>;

export function loadMediaHubEnv(
  env: NodeJS.ProcessEnv = process.env,
): MediaHubEnvConfig {
  assertNoMockTtsEnabled(env);

  const rawWebhookSecrets = firstNonEmptyEnv(
    env,
    'WEBHOOK_SECRETS_JSON',
    'WEBHOOK_SECRET_REFS_JSON',
  );
  const webhookSecrets = parseWebhookSecretsJson(rawWebhookSecrets);

  const candidate: Record<string, unknown> = {
    NODE_ENV: normalizeOptionalString(env.NODE_ENV),
    PORT: env.PORT,
    HOST: normalizeOptionalString(env.HOST),
    DATABASE_URL: firstNonEmptyEnv(env, 'DATABASE_URL'),
    DB_POOL_MAX: env.DB_POOL_MAX,
    DB_SSL_MODE: normalizeOptionalString(env.DB_SSL_MODE),
    DB_IDLE_TIMEOUT_MS: env.DB_IDLE_TIMEOUT_MS,
    DB_CONNECTION_TIMEOUT_MS: env.DB_CONNECTION_TIMEOUT_MS,
    GLOBAL_PROD_DAILY_BUDGET_FEN: env.GLOBAL_PROD_DAILY_BUDGET_FEN,
    METADATA_CACHE_TTL_SEC: env.METADATA_CACHE_TTL_SEC,
    TTS_JOB_TIMEOUT_SEC: env.TTS_JOB_TIMEOUT_SEC,
    DASHSCOPE_FEN_PER_1K_CHARS: env.DASHSCOPE_FEN_PER_1K_CHARS,
    GOOGLE_FEN_PER_1K_CHARS: env.GOOGLE_FEN_PER_1K_CHARS,
    TASK_RELAY_ENDPOINT: firstNonEmptyEnv(
      env,
      'TASK_RELAY_ENDPOINT',
      'TASK_RELAY_BASE_URL',
    ),
    TASK_RELAY_PSK: firstNonEmptyEnv(
      env,
      'TASK_RELAY_PSK',
      'TASK_RELAY_API_KEY',
    ),
    TASK_RELAY_CALLBACK_PSK: firstNonEmptyEnv(
      env,
      'TASK_RELAY_CALLBACK_PSK',
      'TASK_RELAY_PSK',
    ),
    TASK_RELAY_QUEUE_NAME: normalizeOptionalString(env.TASK_RELAY_QUEUE_NAME),
    WORKER_CALLBACK_URL: firstNonEmptyEnv(
      env,
      'WORKER_CALLBACK_URL',
      'MEDIA_HUB_INTERNAL_BASE_URL',
    ),
    S3_BUCKET: firstNonEmptyEnv(env, 'S3_BUCKET', 'COS_BUCKET'),
    S3_REGION: firstNonEmptyEnv(env, 'S3_REGION', 'COS_REGION'),
    S3_ENDPOINT: firstNonEmptyEnv(env, 'S3_ENDPOINT', 'COS_ENDPOINT'),
    S3_ACCESS_KEY_ID: firstNonEmptyEnv(
      env,
      'S3_ACCESS_KEY_ID',
      'COS_ACCESS_KEY_ID',
    ),
    S3_SECRET_ACCESS_KEY: firstNonEmptyEnv(
      env,
      'S3_SECRET_ACCESS_KEY',
      'COS_SECRET_ACCESS_KEY',
    ),
    PUBLIC_CDN_BASE_URL: firstNonEmptyEnv(
      env,
      'PUBLIC_CDN_BASE_URL',
      'PUBLIC_AUDIO_CDN_BASE_URL',
    ),
    DASHSCOPE_API_KEY: firstNonEmptyEnv(env, 'DASHSCOPE_API_KEY'),
    DASHSCOPE_TTS_WS_URL: normalizeOptionalString(env.DASHSCOPE_TTS_WS_URL),
    DASHSCOPE_REQUEST_TIMEOUT_MS: env.DASHSCOPE_REQUEST_TIMEOUT_MS,
    GCP_SERVICE_ACCOUNT_JSON: firstNonEmptyEnv(
      env,
      'GCP_SERVICE_ACCOUNT_JSON',
      'GOOGLE_TTS_CREDENTIALS_JSON',
    ),
    GOOGLE_TTS_API_KEY: firstNonEmptyEnv(env, 'GOOGLE_TTS_API_KEY'),
    GOOGLE_TTS_REQUEST_TIMEOUT_MS: env.GOOGLE_TTS_REQUEST_TIMEOUT_MS,
    WEBHOOK_SECRETS_JSON: webhookSecrets,
    WEBHOOK_TIMEOUT_MS: env.WEBHOOK_TIMEOUT_MS,
    WEBHOOK_MAX_ATTEMPTS: env.WEBHOOK_MAX_ATTEMPTS,
  };

  return mediaHubEnvSchema.parse(candidate);
}
