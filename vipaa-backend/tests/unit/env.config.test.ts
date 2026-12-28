/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { loadBackendEnv } from '../../src/config/env.config.js';

describe('env.config', () => {
  it('applies default PORT and HOST when env vars are omitted', () => {
    const config = loadBackendEnv({});
    expect(config).toEqual({
      PORT: 8080,
      HOST: '0.0.0.0',
    });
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

  it('throws on invalid PORT values', () => {
    expect(() => loadBackendEnv({ PORT: 'not-a-number' })).toThrow();
    expect(() => loadBackendEnv({ PORT: '0' })).toThrow();
    expect(() => loadBackendEnv({ PORT: '70000' })).toThrow();
  });
});
