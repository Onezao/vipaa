/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { EnvSecureConf } from '@topeetop/env-secure-conf';
import { loadWorkerEnv } from '../../src/config/env.config.js';

const TEST_MASTER_KEY = '0123456789abcdef0123456789abcdef';

describe('vipaa-worker env.config', () => {
  it('applies default NODE_ENV, PREVIEW_MODE, PORT, HOST, and TASK_RELAY_QUEUE_NAME when omitted', () => {
    const config = loadWorkerEnv({});

    expect(config.NODE_ENV).toBe('development');
    expect(config.PREVIEW_MODE).toBe(false);
    expect(config.PORT).toBe(8082);
    expect(config.HOST).toBe('0.0.0.0');
    expect(config.TASK_RELAY_QUEUE_NAME).toBe('vipaa-jobs');
    expect(config.DB_URL).toBeUndefined();
    expect(config.TASK_RELAY_CALLBACK_TOKEN).toBeUndefined();
    expect(config.INTERNAL_API_SECRET).toBeUndefined();
    expect(config.TASK_RELAY_PSK).toBeUndefined();
    expect(config.WORKER_TTS_CALLBACK_URL).toBeUndefined();
  });

  it('coerces PORT from numeric string and preserves optional fields', () => {
    const config = loadWorkerEnv({
      PORT: '9090',
      HOST: '127.0.0.1',
      DB_URL: 'postgres://user:pass@localhost:5432/vipaa',
      S3_BUCKET: 'vipaa-media',
      S3_REGION: 'us-east-1',
      S3_ENDPOINT: 'https://s3.example.com',
      S3_ACCESS_KEY_ID: 'key-id',
      S3_SECRET_ACCESS_KEY: 'secret-key',
      TASK_RELAY_CALLBACK_TOKEN: 'relay-token',
      INTERNAL_API_SECRET: 'internal-secret',
      TASK_RELAY_ENDPOINT: 'https://relay.example.com',
      TASK_RELAY_PSK: 'relay-psk',
      TASK_RELAY_QUEUE_NAME: 'vipaa-custom-jobs',
      WORKER_TTS_CALLBACK_URL: 'https://worker.example.com/internal/tts',
    });

    expect(config.PORT).toBe(9090);
    expect(config.HOST).toBe('127.0.0.1');
    expect(config.DB_URL).toBe('postgres://user:pass@localhost:5432/vipaa');
    expect(config.S3_BUCKET).toBe('vipaa-media');
    expect(config.S3_REGION).toBe('us-east-1');
    expect(config.S3_ENDPOINT).toBe('https://s3.example.com');
    expect(config.S3_ACCESS_KEY_ID).toBe('key-id');
    expect(config.S3_SECRET_ACCESS_KEY).toBe('secret-key');
    expect(config.TASK_RELAY_CALLBACK_TOKEN).toBe('relay-token');
    expect(config.INTERNAL_API_SECRET).toBe('internal-secret');
    expect(config.TASK_RELAY_ENDPOINT).toBe('https://relay.example.com');
    expect(config.TASK_RELAY_PSK).toBe('relay-psk');
    expect(config.TASK_RELAY_QUEUE_NAME).toBe('vipaa-custom-jobs');
    expect(config.WORKER_TTS_CALLBACK_URL).toBe(
      'https://worker.example.com/internal/tts',
    );
  });

  it('decrypts *_CIPHER variables via EnvSecureConf and SECRET_MASTER_KEY', () => {
    const config = loadWorkerEnv({
      NODE_ENV: 'production',
      SECRET_MASTER_KEY: TEST_MASTER_KEY,
      DB_URL_CIPHER: EnvSecureConf.encrypt(
        'postgres://enc:secret@db.internal:5432/vipaa',
        TEST_MASTER_KEY,
      ),
      S3_SECRET_ACCESS_KEY_CIPHER: EnvSecureConf.encrypt(
        's3-decrypted-secret',
        TEST_MASTER_KEY,
      ),
      TASK_RELAY_CALLBACK_TOKEN_CIPHER: EnvSecureConf.encrypt(
        'callback-decrypted-token',
        TEST_MASTER_KEY,
      ),
      INTERNAL_API_SECRET_CIPHER: EnvSecureConf.encrypt(
        'internal-decrypted-secret',
        TEST_MASTER_KEY,
      ),
      TASK_RELAY_PSK_CIPHER: EnvSecureConf.encrypt(
        'psk-decrypted-secret',
        TEST_MASTER_KEY,
      ),
    });

    expect(config.DB_URL).toBe('postgres://enc:secret@db.internal:5432/vipaa');
    expect(config.S3_SECRET_ACCESS_KEY).toBe('s3-decrypted-secret');
    expect(config.TASK_RELAY_CALLBACK_TOKEN).toBe('callback-decrypted-token');
    expect(config.INTERNAL_API_SECRET).toBe('internal-decrypted-secret');
    expect(config.TASK_RELAY_PSK).toBe('psk-decrypted-secret');
  });

  it('throws when *_CIPHER is provided without SECRET_MASTER_KEY', () => {
    expect(() =>
      loadWorkerEnv({
        DB_URL_CIPHER: EnvSecureConf.encrypt(
          'postgres://enc:secret@db.internal:5432/vipaa',
          TEST_MASTER_KEY,
        ),
      }),
    ).toThrow(/SECRET_MASTER_KEY/);
  });

  it('falls back to TASK_RELAY_TOKEN when TASK_RELAY_PSK is unset', () => {
    const config = loadWorkerEnv({
      TASK_RELAY_TOKEN: 'legacy-relay-token',
    });

    expect(config.TASK_RELAY_PSK).toBe('legacy-relay-token');
  });

  it('enforces fail-fast rules in strict production mode', () => {
    // Missing DB_URL
    expect(() =>
      loadWorkerEnv({
        NODE_ENV: 'production',
        INTERNAL_API_SECRET: 'internal-secret',
      }),
    ).toThrow(/DB_URL/);

    // Plaintext DB_URL without DB_URL_CIPHER
    expect(() =>
      loadWorkerEnv({
        NODE_ENV: 'production',
        DB_URL: 'postgres://plain:pass@localhost:5432/vipaa',
        INTERNAL_API_SECRET: 'internal-secret',
      }),
    ).toThrow(/Plaintext DB_URL/);

    // Missing both TASK_RELAY_CALLBACK_TOKEN and INTERNAL_API_SECRET
    expect(() =>
      loadWorkerEnv({
        NODE_ENV: 'production',
        SECRET_MASTER_KEY: TEST_MASTER_KEY,
        DB_URL_CIPHER: EnvSecureConf.encrypt(
          'postgres://enc:secret@db.internal:5432/vipaa',
          TEST_MASTER_KEY,
        ),
      }),
    ).toThrow(/TASK_RELAY_CALLBACK_TOKEN.*INTERNAL_API_SECRET/);
  });

  it('skips strict production fail-fast checks when PREVIEW_MODE is enabled', () => {
    const config = loadWorkerEnv({
      NODE_ENV: 'production',
      PREVIEW_MODE: 'true',
      DB_URL: 'postgres://preview:pass@localhost:5432/vipaa',
    });

    expect(config.NODE_ENV).toBe('production');
    expect(config.PREVIEW_MODE).toBe(true);
    expect(config.DB_URL).toBe('postgres://preview:pass@localhost:5432/vipaa');
  });

  it('throws on invalid PORT values', () => {
    expect(() => loadWorkerEnv({ PORT: 'not-a-number' })).toThrow();
    expect(() => loadWorkerEnv({ PORT: '0' })).toThrow();
    expect(() => loadWorkerEnv({ PORT: '70000' })).toThrow();
    expect(() => loadWorkerEnv({ PORT: '8082.5' })).toThrow();
  });
});
