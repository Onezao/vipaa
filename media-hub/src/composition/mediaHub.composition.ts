/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError, DatabaseService } from '@topeetop/shared-core';
import type { PoolConfig } from 'pg';
import {
  createMapSecretResolver,
  DashScopeTtsAdapter,
  GoogleTtsAdapter,
  S3AudioStorageUploader,
  TaskRelayMediaEnqueuer,
  type AudioStorageUploader,
  type MediaTaskEnqueuer,
  type SecretResolver,
  type TtsProviderAdapter,
} from '../adapters/index.js';
import type { MediaHubAppDeps } from '../app.js';
import type { DbSslMode, MediaHubEnvConfig } from '../config/env.config.js';
import {
  ClientAppMapper,
  DailyProviderCostMapper,
  GlobalAudioAssetMapper,
  MediaJobMapper,
  VoiceRouteMapper,
} from '../db/index.js';
import {
  AppAuthAndBudgetService,
  MediaHubTtsService,
  VoiceRoutingService,
  WebhookDispatcherService,
} from '../services/index.js';
import type { TtsProviderCode } from '../types/index.js';

export interface MediaHubRuntime {
  readonly db: DatabaseService;
  readonly authAndBudgetService: AppAuthAndBudgetService;
  readonly voiceRoutingService: VoiceRoutingService;
  readonly webhookDispatcher: WebhookDispatcherService;
  readonly mediaHubTtsService: MediaHubTtsService;
  readonly internalPsks: readonly string[];
  checkDatabaseHealth(): Promise<boolean>;
  close(): Promise<void>;
}

export interface CreateMediaHubRuntimeOverrides {
  db?: DatabaseService;
  providerAdapters?: Map<TtsProviderCode, TtsProviderAdapter>;
  storageUploader?: AudioStorageUploader;
  taskEnqueuer?: MediaTaskEnqueuer;
  secretResolver?: SecretResolver;
}

export function resolvePgSslConfig(
  sslMode: DbSslMode,
): false | { rejectUnauthorized: boolean } {
  if (sslMode === 'disable') {
    return false;
  }
  if (sslMode === 'verify-ca' || sslMode === 'verify-full') {
    return { rejectUnauthorized: true };
  }
  return { rejectUnauthorized: false };
}

/**
 * Removes `sslmode` and `uselibpqcompat` query parameters from DATABASE_URL so that
 * `pg-connection-string` cannot silently override `PoolConfig.ssl` managed by `resolvePgSslConfig`.
 */
export function stripSslQueryParams(databaseUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(databaseUrl);
  } catch {
    throw new ApiError(
      'DATABASE_URL must be a valid PostgreSQL connection URL',
      500,
      'DATABASE_CONFIG_ERROR',
    );
  }

  const keysToDelete: string[] = [];
  for (const key of parsed.searchParams.keys()) {
    const normalized = key.toLowerCase();
    if (normalized === 'sslmode' || normalized === 'uselibpqcompat') {
      keysToDelete.push(key);
    }
  }
  for (const key of keysToDelete) {
    parsed.searchParams.delete(key);
  }

  return parsed.toString();
}

/**
 * Builds cross-internet PostgreSQL PoolConfig tuned for Hong Kong SCF -> Guangzhou PG:
 * - Small pool (max 2~3, hard cap <= 5) to protect Guangzhou PG connection limits under SCF scaling
 * - TCP keepAlive enabled & 15s idle timeout to reclaim sockets before NAT idle termination
 * - TLS controlled authoritatively by DB_SSL_MODE (query sslmode/uselibpqcompat stripped)
 */
export function buildDatabasePoolConfig(env: MediaHubEnvConfig): PoolConfig {
  if (!env.DATABASE_URL) {
    throw new ApiError(
      'DATABASE_URL is required to initialize Media Hub database pool',
      500,
      'DATABASE_CONFIG_ERROR',
    );
  }

  return {
    connectionString: stripSslQueryParams(env.DATABASE_URL),
    max: env.DB_POOL_MAX,
    keepAlive: true,
    idleTimeoutMillis: env.DB_IDLE_TIMEOUT_MS,
    connectionTimeoutMillis: env.DB_CONNECTION_TIMEOUT_MS,
    ssl: resolvePgSslConfig(env.DB_SSL_MODE),
  };
}

function createUnconfiguredStorageUploader(): AudioStorageUploader {
  return {
    async upload() {
      throw new ApiError(
        'Audio object storage uploader is not configured',
        503,
        'STORAGE_NOT_CONFIGURED',
      );
    },
  };
}

function createUnconfiguredTaskEnqueuer(): MediaTaskEnqueuer {
  return {
    async enqueueTtsJob() {
      throw new ApiError(
        'TaskRelay async enqueuer is not configured',
        503,
        'TASK_RELAY_NOT_CONFIGURED',
      );
    },
  };
}

function buildProviderAdaptersFromEnv(
  env: MediaHubEnvConfig,
): Map<TtsProviderCode, TtsProviderAdapter> {
  const adapters = new Map<TtsProviderCode, TtsProviderAdapter>();

  if (env.DASHSCOPE_API_KEY) {
    adapters.set(
      'DASHSCOPE',
      new DashScopeTtsAdapter({
        apiKey: env.DASHSCOPE_API_KEY,
        wsUrl: env.DASHSCOPE_TTS_WS_URL,
        timeoutMs: env.DASHSCOPE_REQUEST_TIMEOUT_MS,
      }),
    );
  }

  if (env.GCP_SERVICE_ACCOUNT_JSON || env.GOOGLE_TTS_API_KEY) {
    adapters.set(
      'GOOGLE',
      new GoogleTtsAdapter({
        ...(env.GCP_SERVICE_ACCOUNT_JSON
          ? { serviceAccountJson: env.GCP_SERVICE_ACCOUNT_JSON }
          : {}),
        ...(env.GOOGLE_TTS_API_KEY ? { apiKey: env.GOOGLE_TTS_API_KEY } : {}),
        timeoutMs: env.GOOGLE_TTS_REQUEST_TIMEOUT_MS,
        fenPer1kChars: env.GOOGLE_FEN_PER_1K_CHARS,
      }),
    );
  }

  return adapters;
}

function buildStorageUploaderFromEnv(
  env: MediaHubEnvConfig,
): AudioStorageUploader {
  if (
    env.S3_BUCKET &&
    env.PUBLIC_CDN_BASE_URL &&
    env.S3_REGION &&
    env.S3_ACCESS_KEY_ID &&
    env.S3_SECRET_ACCESS_KEY
  ) {
    return new S3AudioStorageUploader({
      bucket: env.S3_BUCKET,
      publicCdnBaseUrl: env.PUBLIC_CDN_BASE_URL,
      region: env.S3_REGION,
      ...(env.S3_ENDPOINT ? { endpoint: env.S3_ENDPOINT } : {}),
      accessKeyId: env.S3_ACCESS_KEY_ID,
      secretAccessKey: env.S3_SECRET_ACCESS_KEY,
    });
  }

  return createUnconfiguredStorageUploader();
}

function buildTaskEnqueuerFromEnv(
  env: MediaHubEnvConfig,
): MediaTaskEnqueuer {
  if (env.WORKER_CALLBACK_URL && env.TASK_RELAY_ENDPOINT && env.TASK_RELAY_PSK) {
    const callbackPsk = env.TASK_RELAY_CALLBACK_PSK ?? env.TASK_RELAY_PSK;
    return new TaskRelayMediaEnqueuer({
      internalBaseUrl: env.WORKER_CALLBACK_URL,
      queueName: env.TASK_RELAY_QUEUE_NAME,
      endpoint: env.TASK_RELAY_ENDPOINT,
      apiKey: env.TASK_RELAY_PSK,
      extraHeaders: {
        'x-task-relay-psk': callbackPsk,
      },
    });
  }

  return createUnconfiguredTaskEnqueuer();
}

function collectInternalPsks(env: MediaHubEnvConfig): string[] {
  const unique = new Set<string>();
  if (env.TASK_RELAY_CALLBACK_PSK) {
    unique.add(env.TASK_RELAY_CALLBACK_PSK);
  }
  if (env.TASK_RELAY_PSK) {
    unique.add(env.TASK_RELAY_PSK);
  }
  return Array.from(unique);
}

export function createMediaHubRuntime(
  env: MediaHubEnvConfig,
  overrides: CreateMediaHubRuntimeOverrides = {},
): MediaHubRuntime {
  const db = overrides.db ?? new DatabaseService(buildDatabasePoolConfig(env));

  const clientAppMapper = new ClientAppMapper(db);
  const voiceRouteMapper = new VoiceRouteMapper(db);
  const globalAudioAssetMapper = new GlobalAudioAssetMapper(db);
  const mediaJobMapper = new MediaJobMapper(db);
  const dailyProviderCostMapper = new DailyProviderCostMapper(db);

  const cacheTtlMs = env.METADATA_CACHE_TTL_SEC * 1000;

  const authAndBudgetService = new AppAuthAndBudgetService({
    clientAppMapper,
    dailyProviderCostMapper,
    globalProdDailyBudgetFen: env.GLOBAL_PROD_DAILY_BUDGET_FEN,
    cacheTtlMs,
  });

  const voiceRoutingService = new VoiceRoutingService({
    voiceRouteMapper,
    cacheTtlMs,
  });

  const secretResolver =
    overrides.secretResolver ??
    createMapSecretResolver(env.WEBHOOK_SECRETS_JSON);

  const webhookDispatcher = new WebhookDispatcherService({
    secretResolver,
    maxAttempts: env.WEBHOOK_MAX_ATTEMPTS,
    timeoutMs: env.WEBHOOK_TIMEOUT_MS,
  });

  const providerAdapters =
    overrides.providerAdapters ?? buildProviderAdaptersFromEnv(env);
  const storageUploader =
    overrides.storageUploader ?? buildStorageUploaderFromEnv(env);
  const taskEnqueuer =
    overrides.taskEnqueuer ?? buildTaskEnqueuerFromEnv(env);

  const mediaHubTtsService = new MediaHubTtsService({
    db,
    globalAudioAssetMapper,
    mediaJobMapper,
    authAndBudgetService,
    voiceRoutingService,
    providerAdapters,
    storageUploader,
    taskEnqueuer,
    webhookDispatcher,
    jobTimeoutSec: env.TTS_JOB_TIMEOUT_SEC,
    dashscopeFenPer1kChars: env.DASHSCOPE_FEN_PER_1K_CHARS,
    googleFenPer1kChars: env.GOOGLE_FEN_PER_1K_CHARS,
  });

  const internalPsks = collectInternalPsks(env);

  return {
    db,
    authAndBudgetService,
    voiceRoutingService,
    webhookDispatcher,
    mediaHubTtsService,
    internalPsks,
    async checkDatabaseHealth(): Promise<boolean> {
      await db.executeQuery('SELECT 1 AS ok');
      return true;
    },
    async close(): Promise<void> {
      await db.close();
    },
  };
}

export function buildMediaHubDeps(
  runtime: MediaHubRuntime,
  overrides: Partial<MediaHubAppDeps> = {},
): MediaHubAppDeps {
  return {
    authAndBudgetService: runtime.authAndBudgetService,
    voiceRoutingService: runtime.voiceRoutingService,
    mediaHubTtsService: runtime.mediaHubTtsService,
    internalPsks: runtime.internalPsks,
    checkDatabaseHealth: () => runtime.checkDatabaseHealth(),
    ...overrides,
  };
}
