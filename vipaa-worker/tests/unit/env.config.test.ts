/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { loadWorkerEnv } from '../../src/config/env.config.js';

describe('vipaa-worker env.config', () => {
  it('applies default PORT and HOST when omitted', () => {
    const config = loadWorkerEnv({});

    expect(config.PORT).toBe(8082);
    expect(config.HOST).toBe('0.0.0.0');
    expect(config.DB_URL).toBeUndefined();
    expect(config.TASK_RELAY_CALLBACK_TOKEN).toBeUndefined();
    expect(config.INTERNAL_API_SECRET).toBeUndefined();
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
  });

  it('throws on invalid PORT values', () => {
    expect(() => loadWorkerEnv({ PORT: 'not-a-number' })).toThrow();
    expect(() => loadWorkerEnv({ PORT: '0' })).toThrow();
    expect(() => loadWorkerEnv({ PORT: '70000' })).toThrow();
    expect(() => loadWorkerEnv({ PORT: '8082.5' })).toThrow();
  });
});
