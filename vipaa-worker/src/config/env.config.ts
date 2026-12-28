/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { EnvSecureConf } from '@topeetop/env-secure-conf';
import { z } from 'zod';

const previewModeSchema = z.preprocess((value) => {
  if (typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    return normalized === 'true' || normalized === '1';
  }
  return false;
}, z.boolean());

export const workerEnvSchema = z.object({
  NODE_ENV: z
    .enum(['development', 'production', 'test'])
    .default('development'),
  PREVIEW_MODE: previewModeSchema.default(false),
  PORT: z.coerce.number().int().min(1).max(65535).default(8082),
  HOST: z.string().min(1).default('0.0.0.0'),
  SECRET_MASTER_KEY: z.string().optional(),
  DB_URL: z.string().optional(),
  DB_URL_CIPHER: z.string().optional(),
  S3_BUCKET: z.string().optional(),
  S3_REGION: z.string().optional(),
  S3_ENDPOINT: z.string().optional(),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  S3_SECRET_ACCESS_KEY_CIPHER: z.string().optional(),
  TASK_RELAY_CALLBACK_TOKEN: z.string().optional(),
  TASK_RELAY_CALLBACK_TOKEN_CIPHER: z.string().optional(),
  INTERNAL_API_SECRET: z.string().optional(),
  INTERNAL_API_SECRET_CIPHER: z.string().optional(),
  TASK_RELAY_ENDPOINT: z.string().optional(),
  TASK_RELAY_PSK: z.string().optional(),
  TASK_RELAY_PSK_CIPHER: z.string().optional(),
  TASK_RELAY_TOKEN: z.string().optional(),
  TASK_RELAY_QUEUE_NAME: z.string().min(1).default('vipaa-jobs'),
  WORKER_TTS_CALLBACK_URL: z.string().optional(),
  DASHSCOPE_API_KEY: z.string().optional(),
  DASHSCOPE_API_KEY_CIPHER: z.string().optional(),
  DASHSCOPE_BASE_URL: z.string().min(1).default('https://dashscope.aliyuncs.com'),
  DASHSCOPE_TTS_WS_URL: z
    .string()
    .min(1)
    .default('wss://dashscope.aliyuncs.com/api-ws/v1/inference'),
  DASHSCOPE_WORKSPACE_ID: z.string().optional(),
  DASHSCOPE_TTS_MODEL: z.string().min(1).default('qwen-audio-3.1-tts-flash'),
  DASHSCOPE_TTS_VOICE: z.string().min(1).default('longanhuan_v3.1'),
});

export interface WorkerEnvConfig {
  NODE_ENV: 'development' | 'production' | 'test';
  PREVIEW_MODE: boolean;
  PORT: number;
  HOST: string;
  SECRET_MASTER_KEY?: string;
  DB_URL?: string;
  S3_BUCKET?: string;
  S3_REGION?: string;
  S3_ENDPOINT?: string;
  S3_ACCESS_KEY_ID?: string;
  S3_SECRET_ACCESS_KEY?: string;
  TASK_RELAY_CALLBACK_TOKEN?: string;
  INTERNAL_API_SECRET?: string;
  TASK_RELAY_ENDPOINT?: string;
  TASK_RELAY_PSK?: string;
  TASK_RELAY_QUEUE_NAME: string;
  WORKER_TTS_CALLBACK_URL?: string;
  DASHSCOPE_API_KEY?: string;
  DASHSCOPE_BASE_URL: string;
  DASHSCOPE_TTS_WS_URL: string;
  DASHSCOPE_WORKSPACE_ID?: string;
  DASHSCOPE_TTS_MODEL: string;
  DASHSCOPE_TTS_VOICE: string;
}

function normalizeOptional(value: string | undefined): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function resolveEncryptedSecret(
  cipherName: string,
  cipherValue: string | undefined,
  masterKey: string | undefined,
  plainFallback: string | undefined,
): string | undefined {
  const normalizedCipher = normalizeOptional(cipherValue);
  if (!normalizedCipher) {
    return normalizeOptional(plainFallback);
  }
  if (!masterKey) {
    throw new Error(
      `SECRET_MASTER_KEY is required to decrypt ${cipherName}`,
    );
  }
  return EnvSecureConf.decrypt(normalizedCipher, masterKey);
}

function validateStrictProductionEnv(
  config: WorkerEnvConfig,
  rawPlainDbUrl: string | undefined,
  rawCipherDbUrl: string | undefined,
  rawPlainDashscopeKey: string | undefined,
  rawCipherDashscopeKey: string | undefined,
): void {
  if (config.NODE_ENV !== 'production' || config.PREVIEW_MODE) {
    return;
  }
  if (!config.DB_URL) {
    throw new Error(
      'DB_URL_CIPHER (or decrypted DB_URL) is required in production mode',
    );
  }
  if (rawPlainDbUrl && !rawCipherDbUrl) {
    throw new Error(
      'Plaintext DB_URL is prohibited in production mode; provide DB_URL_CIPHER with SECRET_MASTER_KEY',
    );
  }
  if (rawPlainDashscopeKey && !rawCipherDashscopeKey) {
    throw new Error(
      'Plaintext DASHSCOPE_API_KEY is prohibited in production mode; provide DASHSCOPE_API_KEY_CIPHER with SECRET_MASTER_KEY',
    );
  }
  if (!config.TASK_RELAY_CALLBACK_TOKEN && !config.INTERNAL_API_SECRET) {
    throw new Error(
      'At least one of TASK_RELAY_CALLBACK_TOKEN or INTERNAL_API_SECRET is required in production mode',
    );
  }
}

export function loadWorkerEnv(
  env: NodeJS.ProcessEnv = process.env,
): WorkerEnvConfig {
  const raw = workerEnvSchema.parse(env);
  const masterKey = normalizeOptional(raw.SECRET_MASTER_KEY);
  const rawPlainDbUrl = normalizeOptional(raw.DB_URL);
  const rawCipherDbUrl = normalizeOptional(raw.DB_URL_CIPHER);
  const rawPlainDashscopeKey = normalizeOptional(raw.DASHSCOPE_API_KEY);
  const rawCipherDashscopeKey = normalizeOptional(raw.DASHSCOPE_API_KEY_CIPHER);

  const dbUrl = resolveEncryptedSecret(
    'DB_URL_CIPHER',
    rawCipherDbUrl,
    masterKey,
    rawPlainDbUrl,
  );
  const s3SecretAccessKey = resolveEncryptedSecret(
    'S3_SECRET_ACCESS_KEY_CIPHER',
    raw.S3_SECRET_ACCESS_KEY_CIPHER,
    masterKey,
    raw.S3_SECRET_ACCESS_KEY,
  );
  const taskRelayCallbackToken = resolveEncryptedSecret(
    'TASK_RELAY_CALLBACK_TOKEN_CIPHER',
    raw.TASK_RELAY_CALLBACK_TOKEN_CIPHER,
    masterKey,
    raw.TASK_RELAY_CALLBACK_TOKEN,
  );
  const internalApiSecret = resolveEncryptedSecret(
    'INTERNAL_API_SECRET_CIPHER',
    raw.INTERNAL_API_SECRET_CIPHER,
    masterKey,
    raw.INTERNAL_API_SECRET,
  );
  const taskRelayPskFallback =
    normalizeOptional(raw.TASK_RELAY_PSK) ??
    normalizeOptional(raw.TASK_RELAY_TOKEN);
  const taskRelayPsk = resolveEncryptedSecret(
    'TASK_RELAY_PSK_CIPHER',
    raw.TASK_RELAY_PSK_CIPHER,
    masterKey,
    taskRelayPskFallback,
  );
  const dashscopeApiKey = resolveEncryptedSecret(
    'DASHSCOPE_API_KEY_CIPHER',
    rawCipherDashscopeKey,
    masterKey,
    rawPlainDashscopeKey,
  );

  const config: WorkerEnvConfig = {
    NODE_ENV: raw.NODE_ENV,
    PREVIEW_MODE: raw.PREVIEW_MODE,
    PORT: raw.PORT,
    HOST: raw.HOST,
    SECRET_MASTER_KEY: masterKey,
    DB_URL: dbUrl,
    S3_BUCKET: normalizeOptional(raw.S3_BUCKET),
    S3_REGION: normalizeOptional(raw.S3_REGION),
    S3_ENDPOINT: normalizeOptional(raw.S3_ENDPOINT),
    S3_ACCESS_KEY_ID: normalizeOptional(raw.S3_ACCESS_KEY_ID),
    S3_SECRET_ACCESS_KEY: s3SecretAccessKey,
    TASK_RELAY_CALLBACK_TOKEN: taskRelayCallbackToken,
    INTERNAL_API_SECRET: internalApiSecret,
    TASK_RELAY_ENDPOINT: normalizeOptional(raw.TASK_RELAY_ENDPOINT),
    TASK_RELAY_PSK: taskRelayPsk,
    TASK_RELAY_QUEUE_NAME: raw.TASK_RELAY_QUEUE_NAME,
    WORKER_TTS_CALLBACK_URL: normalizeOptional(raw.WORKER_TTS_CALLBACK_URL),
    DASHSCOPE_API_KEY: dashscopeApiKey,
    DASHSCOPE_BASE_URL: raw.DASHSCOPE_BASE_URL,
    DASHSCOPE_TTS_WS_URL: raw.DASHSCOPE_TTS_WS_URL,
    DASHSCOPE_WORKSPACE_ID: normalizeOptional(raw.DASHSCOPE_WORKSPACE_ID),
    DASHSCOPE_TTS_MODEL: raw.DASHSCOPE_TTS_MODEL,
    DASHSCOPE_TTS_VOICE: raw.DASHSCOPE_TTS_VOICE,
  };

  validateStrictProductionEnv(
    config,
    rawPlainDbUrl,
    rawCipherDbUrl,
    rawPlainDashscopeKey,
    rawCipherDashscopeKey,
  );

  return config;
}
