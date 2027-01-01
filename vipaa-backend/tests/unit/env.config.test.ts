/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import crypto from 'node:crypto';
import { EnvSecureConf } from '@topeetop/env-secure-conf';
import {
  loadBackendEnv,
  maskDbUrl,
  normalizePemKey,
  resolveCipherOrPlain,
} from '../../src/config/env.config.js';

const { publicKey: TEST_PUB_PEM, privateKey: TEST_PRIV_PEM } =
  crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

const TEST_MASTER_KEY = 'unit-test-master-key-32-chars-ok';

describe('env.config', () => {
  it('applies default values when env vars are omitted', () => {
    const config = loadBackendEnv({});
    expect(config).toEqual({
      NODE_ENV: 'development',
      PREVIEW_MODE: false,
      PORT: 8080,
      HOST: '0.0.0.0',
      CORS_ORIGIN: '*',
      DB_USE_SSL: false,
      MOUNT_AUTH_PLUGIN: false,
      CACHE_DRIVER: 'memory',
      JWT_CURRENT_VERSION: 'v1',
      TASK_RELAY_QUEUE_NAME: 'default',
      DASHSCOPE_BASE_URL: 'https://dashscope.aliyuncs.com',
      DASHSCOPE_ASR_MODEL: 'qwen-audio-3.1-understanding',
      VOICE_RECITE_TRANSCRIBE_MODE: 'UNDERSTANDING',
      DASHSCOPE_PLAIN_ASR_MODEL: 'fun-asr-flash-2026-06-15',
      DASHSCOPE_UNDERSTANDING_INPUT_PRICE_PER_M_TOKENS: 0,
      DASHSCOPE_UNDERSTANDING_OUTPUT_PRICE_PER_M_TOKENS: 0,
      DASHSCOPE_VLM_MODEL: 'qwen3.8-flash',
    });
  });

  it('parses listening-check mode and non-negative token prices from env strings', () => {
    const config = loadBackendEnv({
      VOICE_RECITE_TRANSCRIBE_MODE: 'PLAIN_ASR',
      DASHSCOPE_PLAIN_ASR_MODEL: 'fun-asr-legacy',
      DASHSCOPE_UNDERSTANDING_INPUT_PRICE_PER_M_TOKENS: '1.25',
      DASHSCOPE_UNDERSTANDING_OUTPUT_PRICE_PER_M_TOKENS: ' 0.6 ',
    });

    expect(config.VOICE_RECITE_TRANSCRIBE_MODE).toBe('PLAIN_ASR');
    expect(config.DASHSCOPE_PLAIN_ASR_MODEL).toBe('fun-asr-legacy');
    expect(config.DASHSCOPE_UNDERSTANDING_INPUT_PRICE_PER_M_TOKENS).toBe(1.25);
    expect(config.DASHSCOPE_UNDERSTANDING_OUTPUT_PRICE_PER_M_TOKENS).toBe(0.6);

    const emptyPriceConfig = loadBackendEnv({
      DASHSCOPE_UNDERSTANDING_INPUT_PRICE_PER_M_TOKENS: '',
      DASHSCOPE_UNDERSTANDING_OUTPUT_PRICE_PER_M_TOKENS: '   ',
    });
    expect(emptyPriceConfig.DASHSCOPE_UNDERSTANDING_INPUT_PRICE_PER_M_TOKENS).toBe(0);
    expect(emptyPriceConfig.DASHSCOPE_UNDERSTANDING_OUTPUT_PRICE_PER_M_TOKENS).toBe(0);
  });

  it('rejects invalid listening-check mode and token prices', () => {
    expect(() =>
      loadBackendEnv({ VOICE_RECITE_TRANSCRIBE_MODE: 'LEGACY' }),
    ).toThrow();
    expect(() =>
      loadBackendEnv({ DASHSCOPE_UNDERSTANDING_INPUT_PRICE_PER_M_TOKENS: '-1' }),
    ).toThrow();
    expect(() =>
      loadBackendEnv({ DASHSCOPE_UNDERSTANDING_OUTPUT_PRICE_PER_M_TOKENS: 'abc' }),
    ).toThrow();
    expect(() =>
      loadBackendEnv({ DASHSCOPE_UNDERSTANDING_INPUT_PRICE_PER_M_TOKENS: 'Infinity' }),
    ).toThrow();
  });

  it('coerces numeric string PORT and preserves optional DB/S3 fields', () => {
    const config = loadBackendEnv({
      PORT: '9090',
      HOST: '127.0.0.1',
      DB_URL: 'postgres://user:pass@localhost:5432/vipaa',
      S3_BUCKET: 'vipaa-media',
      S3_REGION: 'ap-southeast-1',
      S3_ENDPOINT: 'https://s3.example.com',
      S3_ACCESS_KEY_ID: 'key-id',
      S3_SECRET_ACCESS_KEY: 'secret-key',
    });

    expect(config.PORT).toBe(9090);
    expect(config.HOST).toBe('127.0.0.1');
    expect(config.DB_URL).toBe('postgres://user:pass@localhost:5432/vipaa');
    expect(config.S3_BUCKET).toBe('vipaa-media');
    expect(config.S3_REGION).toBe('ap-southeast-1');
    expect(config.S3_ENDPOINT).toBe('https://s3.example.com');
    expect(config.S3_ACCESS_KEY_ID).toBe('key-id');
    expect(config.S3_SECRET_ACCESS_KEY).toBe('secret-key');
  });

  it('masks DB_URL credentials safely', () => {
    expect(maskDbUrl('postgres://admin:supersecret@db.local:5432/vipaa')).toBe(
      'postgres://***:***@db.local:5432/vipaa',
    );
  });

  it('normalizes escaped \\n PEM keys for JWT two-slot configuration', () => {
    const escapedPub = TEST_PUB_PEM.replace(/\n/g, '\\n');
    const escapedPriv = TEST_PRIV_PEM.replace(/\n/g, '\\n');

    expect(normalizePemKey(escapedPub, 'public')).toBe(TEST_PUB_PEM.trim());
    expect(normalizePemKey(escapedPriv, 'private')).toBe(TEST_PRIV_PEM.trim());

    const config = loadBackendEnv({
      JWT_CURRENT_VERSION: 'v2',
      JWT_CURRENT_PUBLIC_KEY: escapedPub,
      JWT_CURRENT_PRIVATE_KEY: escapedPriv,
      JWT_PREVIOUS_VERSION: 'v1',
      JWT_PREVIOUS_PUBLIC_KEY: escapedPub,
    });

    expect(config.JWT_CURRENT_VERSION).toBe('v2');
    expect(config.JWT_CURRENT_PUBLIC_KEY).toBe(TEST_PUB_PEM.trim());
    expect(config.JWT_CURRENT_PRIVATE_KEY).toBe(TEST_PRIV_PEM.trim());
    expect(config.JWT_PREVIOUS_VERSION).toBe('v1');
    expect(config.JWT_PREVIOUS_PUBLIC_KEY).toBe(TEST_PUB_PEM.trim());
  });

  it('decrypts *_CIPHER variables via EnvSecureConf and SECRET_MASTER_KEY', () => {
    const encryptedDbUrl = EnvSecureConf.encrypt(
      'postgres://vipaa:secret@db.internal:5432/vipaa',
      TEST_MASTER_KEY,
    );
    const encryptedPrivKey = EnvSecureConf.encrypt(
      TEST_PRIV_PEM,
      TEST_MASTER_KEY,
    );
    const encryptedTaskPsk = EnvSecureConf.encrypt(
      'relay-psk-secret',
      TEST_MASTER_KEY,
    );
    const encryptedS3Secret = EnvSecureConf.encrypt(
      's3-secret-val',
      TEST_MASTER_KEY,
    );
    const encryptedDashScopeKey = EnvSecureConf.encrypt(
      'sk-dashscope-unit-test',
      TEST_MASTER_KEY,
    );

    const config = loadBackendEnv({
      SECRET_MASTER_KEY: TEST_MASTER_KEY,
      DB_URL_CIPHER: encryptedDbUrl,
      JWT_CURRENT_PRIVATE_KEY_CIPHER: encryptedPrivKey,
      TASK_RELAY_PSK_CIPHER: encryptedTaskPsk,
      S3_SECRET_ACCESS_KEY_CIPHER: encryptedS3Secret,
      DASHSCOPE_API_KEY_CIPHER: encryptedDashScopeKey,
    });

    expect(config.DB_URL).toBe('postgres://vipaa:secret@db.internal:5432/vipaa');
    expect(config.JWT_CURRENT_PRIVATE_KEY).toBe(TEST_PRIV_PEM.trim());
    expect(config.TASK_RELAY_PSK).toBe('relay-psk-secret');
    expect(config.S3_SECRET_ACCESS_KEY).toBe('s3-secret-val');
    expect(config.DASHSCOPE_API_KEY).toBe('sk-dashscope-unit-test');
  });

  it('throws when *_CIPHER is set without SECRET_MASTER_KEY', () => {
    const encryptedDbUrl = EnvSecureConf.encrypt(
      'postgres://vipaa:secret@db.internal:5432/vipaa',
      TEST_MASTER_KEY,
    );
    expect(() =>
      resolveCipherOrPlain({ DB_URL_CIPHER: encryptedDbUrl }, 'DB_URL_CIPHER'),
    ).toThrow(/SECRET_MASTER_KEY/);
  });

  it('rejects plaintext PEM inside *_CIPHER variables', () => {
    expect(() =>
      loadBackendEnv({
        SECRET_MASTER_KEY: TEST_MASTER_KEY,
        JWT_CURRENT_PRIVATE_KEY_CIPHER: TEST_PRIV_PEM,
      }),
    ).toThrow(/JWT_CURRENT_PRIVATE_KEY_CIPHER must contain an EnvSecureConf-encrypted value/);
  });

  it('supports TASK_RELAY_* defaults and TASK_RELAY_TOKEN fallback', () => {
    const config = loadBackendEnv({
      TASK_RELAY_ENDPOINT: 'https://relay.example.com',
      TASK_RELAY_TOKEN: 'legacy-token-123',
      WORKER_TTS_CALLBACK_URL: 'https://worker.example.com/tts',
    });

    expect(config.TASK_RELAY_ENDPOINT).toBe('https://relay.example.com');
    expect(config.TASK_RELAY_PSK).toBe('legacy-token-123');
    expect(config.TASK_RELAY_QUEUE_NAME).toBe('default');
    expect(config.WORKER_TTS_CALLBACK_URL).toBe(
      'https://worker.example.com/tts',
    );
  });

  it('enforces strict production policy', () => {
    const encryptedDbUrl = EnvSecureConf.encrypt(
      'postgres://vipaa:secret@db.internal:5432/vipaa',
      TEST_MASTER_KEY,
    );

    expect(() => loadBackendEnv({ NODE_ENV: 'production' })).toThrow(
      /DB_URL or DB_URL_CIPHER is required/,
    );

    expect(() =>
      loadBackendEnv({
        NODE_ENV: 'production',
        DB_URL: 'postgres://plain:pass@localhost:5432/vipaa',
      }),
    ).toThrow(/Plaintext DB_URL is prohibited/);

    expect(() =>
      loadBackendEnv({
        NODE_ENV: 'production',
        SECRET_MASTER_KEY: TEST_MASTER_KEY,
        DB_URL_CIPHER: encryptedDbUrl,
        JWT_CURRENT_PRIVATE_KEY: TEST_PRIV_PEM,
      }),
    ).toThrow(/Plaintext JWT_CURRENT_PRIVATE_KEY is prohibited/);

    expect(() =>
      loadBackendEnv({
        NODE_ENV: 'production',
        SECRET_MASTER_KEY: TEST_MASTER_KEY,
        DB_URL_CIPHER: encryptedDbUrl,
        JWT_PRIVATE_KEY: TEST_PRIV_PEM,
      }),
    ).toThrow(/Plaintext JWT_PRIVATE_KEY is prohibited/);

    expect(() =>
      loadBackendEnv({
        NODE_ENV: 'production',
        SECRET_MASTER_KEY: TEST_MASTER_KEY,
        DB_URL_CIPHER: encryptedDbUrl,
        DASHSCOPE_API_KEY: 'sk-plain-dashscope-key',
      }),
    ).toThrow(/Plaintext DASHSCOPE_API_KEY is prohibited/);

    expect(() =>
      loadBackendEnv({
        NODE_ENV: 'production',
        PREVIEW_MODE: 'false',
      }),
    ).toThrow(/DB_URL or DB_URL_CIPHER is required/);

    expect(() =>
      loadBackendEnv({
        NODE_ENV: 'production',
        PREVIEW_MODE: 'false',
        DB_URL: 'postgres://plain:pass@localhost:5432/vipaa',
      }),
    ).toThrow(/Plaintext DB_URL is prohibited/);

    expect(() =>
      loadBackendEnv({
        NODE_ENV: 'production',
        SECRET_MASTER_KEY: TEST_MASTER_KEY,
        DB_URL_CIPHER: encryptedDbUrl,
        MOUNT_AUTH_PLUGIN: 'true',
      }),
    ).toThrow(/JWT_CURRENT_PUBLIC_KEY is required/);

    const validProd = loadBackendEnv({
      NODE_ENV: 'production',
      SECRET_MASTER_KEY: TEST_MASTER_KEY,
      DB_URL_CIPHER: encryptedDbUrl,
      MOUNT_AUTH_PLUGIN: 'true',
      JWT_CURRENT_PUBLIC_KEY: TEST_PUB_PEM,
    });
    expect(validProd.MOUNT_AUTH_PLUGIN).toBe(true);
    expect(validProd.DB_URL).toBe('postgres://vipaa:secret@db.internal:5432/vipaa');
    expect(validProd.VOICE_RECITE_TRANSCRIBE_MODE).toBe('UNDERSTANDING');
    expect(validProd.DASHSCOPE_UNDERSTANDING_INPUT_PRICE_PER_M_TOKENS).toBe(0);
    expect(validProd.DASHSCOPE_UNDERSTANDING_OUTPUT_PRICE_PER_M_TOKENS).toBe(0);
  });

  it('throws on invalid PORT values', () => {
    expect(() => loadBackendEnv({ PORT: 'not-a-number' })).toThrow();
    expect(() => loadBackendEnv({ PORT: '0' })).toThrow();
    expect(() => loadBackendEnv({ PORT: '70000' })).toThrow();
  });
});
