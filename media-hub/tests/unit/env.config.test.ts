/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError } from '@topeetop/shared-core';
import {
  buildDatabasePoolConfig,
  resolvePgSslConfig,
  stripSslQueryParams,
} from '../../src/composition/mediaHub.composition.js';
import {
  assertNoMockTtsEnabled,
  DEFAULT_DB_CONNECTION_TIMEOUT_MS,
  DEFAULT_DB_IDLE_TIMEOUT_MS,
  DEFAULT_DB_POOL_MAX,
  DEFAULT_MEDIA_HUB_HOST,
  DEFAULT_MEDIA_HUB_PORT,
  loadMediaHubEnv,
  MAX_DB_POOL_MAX,
} from '../../src/config/env.config.js';

describe('media-hub env.config', () => {
  it('loads safe Hong Kong SCF defaults with small PG pool guardrail', () => {
    const config = loadMediaHubEnv({});

    expect(config.PORT).toBe(DEFAULT_MEDIA_HUB_PORT);
    expect(config.HOST).toBe(DEFAULT_MEDIA_HUB_HOST);
    expect(config.NODE_ENV).toBe('development');
    expect(config.DB_POOL_MAX).toBe(DEFAULT_DB_POOL_MAX);
    expect(config.DB_POOL_MAX).toBeLessThanOrEqual(MAX_DB_POOL_MAX);
    expect(config.DB_SSL_MODE).toBe('require');
    expect(config.DB_IDLE_TIMEOUT_MS).toBe(DEFAULT_DB_IDLE_TIMEOUT_MS);
    expect(config.DB_CONNECTION_TIMEOUT_MS).toBe(
      DEFAULT_DB_CONNECTION_TIMEOUT_MS,
    );
    expect(config.GLOBAL_PROD_DAILY_BUDGET_FEN).toBe(5000);
    expect(config.WEBHOOK_SECRETS_JSON).toEqual({});
  });

  it('rejects DB_POOL_MAX exceeding upper cap of 5 or below 1', () => {
    expect(() => loadMediaHubEnv({ DB_POOL_MAX: '6' })).toThrow();
    expect(() => loadMediaHubEnv({ DB_POOL_MAX: '20' })).toThrow();
    expect(() => loadMediaHubEnv({ DB_POOL_MAX: '0' })).toThrow();
    expect(loadMediaHubEnv({ DB_POOL_MAX: '2' }).DB_POOL_MAX).toBe(2);
    expect(loadMediaHubEnv({ DB_POOL_MAX: '5' }).DB_POOL_MAX).toBe(5);
  });

  it('hard-blocks startup whenever MOCK_TTS or any mock TTS switch is enabled', () => {
    const forbiddenCases: NodeJS.ProcessEnv[] = [
      { MOCK_TTS: 'true' },
      { MOCK_TTS: '1' },
      { MOCK_TTS: 'TRUE' },
      { ALLOW_MOCK_TTS: 'true' },
      { ALLOW_MOCK_TTS: '1' },
      { USE_MOCK_TTS: 'true' },
      { ENABLE_MOCK_TTS: 'yes' },
      { TTS_MOCK: 'on' },
      { MEDIA_HUB_MOCK_TTS: 'true' },
      { MOCK_PROVIDER: 'fake' },
    ];

    for (const envCase of forbiddenCases) {
      let caught: unknown;
      try {
        loadMediaHubEnv(envCase);
      } catch (error) {
        caught = error;
      }

      expect(ApiError.isApiError(caught)).toBe(true);
      if (ApiError.isApiError(caught)) {
        expect(caught.errorCode).toBe('MOCK_TTS_FORBIDDEN_ON_SHARED_HUB');
        expect(caught.message).toContain('MOCK_TTS_FORBIDDEN_ON_SHARED_HUB');
      }
    }
  });

  it('allows explicit false/0/empty mock flags', () => {
    expect(() =>
      assertNoMockTtsEnabled({
        MOCK_TTS: 'false',
        ALLOW_MOCK_TTS: '0',
        USE_MOCK_TTS: '',
      }),
    ).not.toThrow();

    const config = loadMediaHubEnv({
      MOCK_TTS: 'false',
      ALLOW_MOCK_TTS: 'false',
    });
    expect(config.PORT).toBe(8083);
  });

  it('parses WEBHOOK_SECRETS_JSON mapping and rejects invalid JSON payloads', () => {
    const config = loadMediaHubEnv({
      WEBHOOK_SECRETS_JSON: JSON.stringify({
        vipaa_prod_v2: 'secret-current-value',
        vipaa_prod_v1: 'secret-previous-value',
      }),
    });

    expect(config.WEBHOOK_SECRETS_JSON).toEqual({
      vipaa_prod_v2: 'secret-current-value',
      vipaa_prod_v1: 'secret-previous-value',
    });

    expect(() =>
      loadMediaHubEnv({ WEBHOOK_SECRETS_JSON: '{invalid-json' }),
    ).toThrow(/WEBHOOK_SECRETS_JSON/);

    expect(() =>
      loadMediaHubEnv({ WEBHOOK_SECRETS_JSON: '["not-an-object"]' }),
    ).toThrow(/WEBHOOK_SECRETS_JSON/);

    expect(() =>
      loadMediaHubEnv({ WEBHOOK_SECRETS_JSON: '{"k": 123}' }),
    ).toThrow(/WEBHOOK_SECRETS_JSON/);
  });

  it('builds cross-internet Hong Kong SCF -> Guangzhou PG pool config with keepAlive and strips sslmode/uselibpqcompat from connectionString', () => {
    const env = loadMediaHubEnv({
      DATABASE_URL:
        'postgresql://media_hub_app:pass@gz-pg.example.com:5432/topee?sslmode=require&uselibpqcompat=true&application_name=media-hub',
      DB_POOL_MAX: '3',
      DB_SSL_MODE: 'require',
      DB_IDLE_TIMEOUT_MS: '15000',
      DB_CONNECTION_TIMEOUT_MS: '5000',
    });

    const poolConfig = buildDatabasePoolConfig(env);
    expect(poolConfig).toEqual({
      connectionString:
        'postgresql://media_hub_app:pass@gz-pg.example.com:5432/topee?application_name=media-hub',
      max: 3,
      keepAlive: true,
      idleTimeoutMillis: 15_000,
      connectionTimeoutMillis: 5_000,
      ssl: resolvePgSslConfig('require'),
    });
    expect(poolConfig.connectionString).not.toContain('sslmode=');
    expect(poolConfig.connectionString).not.toContain('uselibpqcompat=');

    const onlySslModeEnv = loadMediaHubEnv({
      DATABASE_URL:
        'postgresql://media_hub_app:pass@gz-pg.example.com:5432/topee?sslmode=require',
      DB_SSL_MODE: 'require',
    });
    const onlySslPoolConfig = buildDatabasePoolConfig(onlySslModeEnv);
    expect(onlySslPoolConfig.connectionString).toBe(
      'postgresql://media_hub_app:pass@gz-pg.example.com:5432/topee',
    );
    expect(onlySslPoolConfig.ssl).toEqual(resolvePgSslConfig('require'));

    expect(
      stripSslQueryParams(
        'postgresql://user:pass@host:5432/db?SSLMODE=verify-full&useLibpqCompat=true',
      ),
    ).toBe('postgresql://user:pass@host:5432/db');

    expect(resolvePgSslConfig('verify-full')).toEqual({
      rejectUnauthorized: true,
    });
    expect(resolvePgSslConfig('disable')).toBe(false);
  });

  it('throws DATABASE_CONFIG_ERROR when building pool config without DATABASE_URL', () => {
    const env = loadMediaHubEnv({});
    expect(() => buildDatabasePoolConfig(env)).toThrow(/DATABASE_URL/);
  });
});
