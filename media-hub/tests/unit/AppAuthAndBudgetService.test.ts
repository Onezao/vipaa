/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { createHash } from 'node:crypto';
import type { DatabaseService } from '@topeetop/shared-core';
import {
  ClientAppMapper,
  DailyProviderCostMapper,
  VoiceRouteMapper,
  type DbClient,
} from '../../src/db/index.js';
import {
  AppAuthAndBudgetService,
  GLOBAL_PROD_SCOPE_KEY,
} from '../../src/services/AppAuthAndBudgetService.js';
import { VoiceRoutingService } from '../../src/services/VoiceRoutingService.js';
import type { ClientAppRow, VoiceRouteRow } from '../../src/types/index.js';

function createMockDb(): DatabaseService {
  return {
    executeQuery: jest.fn().mockResolvedValue([]),
    executeTx: jest.fn(),
  } as unknown as DatabaseService;
}

function makeApp(overrides: Partial<ClientAppRow> = {}): ClientAppRow {
  return {
    id: 'app123456789',
    app_code: 'vipaa-prod',
    env: 'PROD',
    key_hash: createHash('sha256').update('secret-prod-key').digest('hex'),
    callback_secret_current_ref: 'vipaa_prod_v2',
    callback_secret_previous_ref: 'vipaa_prod_v1',
    allowed_callback_hosts: ['api.vipaa.topee.top', 'hooks.vipaa.topee.top'],
    daily_budget_fen: 5000,
    status: 'ACTIVE',
    created_at: new Date('2027-01-01T00:00:00.000Z'),
    updated_at: new Date('2027-01-01T00:00:00.000Z'),
    ...overrides,
  };
}

function makeVoiceRoute(overrides: Partial<VoiceRouteRow> = {}): VoiceRouteRow {
  return {
    voice_code: 'ZH_FEMALE_STANDARD',
    locale: 'zh-CN',
    is_default: true,
    enabled: true,
    is_experimental: false,
    primary_provider: 'DASHSCOPE',
    provider_model: 'qwen-audio-3.1-tts-flash',
    provider_voice: 'longanhuan_v3.1',
    fallback_provider: null,
    provider_config: { format: 'mp3', sampleRate: 24000 },
    created_at: new Date('2027-01-01T00:00:00.000Z'),
    updated_at: new Date('2027-01-01T00:00:00.000Z'),
    ...overrides,
  };
}

describe('AppAuthAndBudgetService', () => {
  it('authenticates API key via SHA-256 with 60s TTL cache and rejects unknown (401) or DISABLED (403) apps', async () => {
    const prodApp = makeApp();
    const disabledKey = 'secret-disabled-key';
    const disabledApp = makeApp({
      app_code: 'legacy-app',
      key_hash: createHash('sha256').update(disabledKey).digest('hex'),
      status: 'DISABLED',
    });

    const clientAppMapper = new ClientAppMapper(createMockDb());
    const findByKeyHashSpy = jest
      .spyOn(clientAppMapper, 'findByKeyHash')
      .mockImplementation(async (hash: string) => {
        if (hash === prodApp.key_hash) return prodApp;
        if (hash === disabledApp.key_hash) return disabledApp;
        return null;
      });

    let nowMs = 1_800_000_000_000;
    const service = new AppAuthAndBudgetService({
      clientAppMapper,
      dailyProviderCostMapper: new DailyProviderCostMapper(createMockDb()),
      globalProdDailyBudgetFen: 5000,
      cacheTtlMs: 60_000,
      nowMs: () => nowMs,
    });

    // 1st call hits DB
    const first = await service.authenticateApp('secret-prod-key');
    expect(first.app_code).toBe('vipaa-prod');
    expect(findByKeyHashSpy).toHaveBeenCalledTimes(1);

    // 2nd call within 60s hits cache (0 extra DB queries)
    nowMs += 59_000;
    const second = await service.authenticateApp('secret-prod-key');
    expect(second.app_code).toBe('vipaa-prod');
    expect(findByKeyHashSpy).toHaveBeenCalledTimes(1);

    // After 60s expires -> queries DB again
    nowMs += 2_000;
    await service.authenticateApp('secret-prod-key');
    expect(findByKeyHashSpy).toHaveBeenCalledTimes(2);

    // Unknown key -> 401
    await expect(service.authenticateApp('non-existent-key')).rejects.toMatchObject({
      statusCode: 401,
      errorCode: 'UNAUTHORIZED_APP',
    });

    // Disabled app -> 403
    await expect(service.authenticateApp(disabledKey)).rejects.toMatchObject({
      statusCode: 403,
      errorCode: 'CLIENT_APP_DISABLED',
    });
  });

  it('enforces combined DASHSCOPE + GOOGLE daily budget per scope and isolates DEV so it never trips PROD', async () => {
    // Stateful in-memory ledger keyed by `${costDate}|${scopeKey}|${provider}`
    const ledger = new Map<string, number>();

    const txClient: DbClient = {
      query: jest.fn(async (sql: string, params: unknown[] = []) => {
        if (sql.includes('pg_advisory_xact_lock')) {
          return { rows: [{}], rowCount: 1 };
        }
        if (sql.includes('FOR UPDATE')) {
          const [costDate, scopeKey] = params as [string, string];
          const rows: Record<string, unknown>[] = [];
          for (const [key, cost] of ledger.entries()) {
            if (key.startsWith(`${costDate}|${scopeKey}|`)) {
              rows.push({ estimated_cost_fen: cost });
            }
          }
          return { rows, rowCount: rows.length };
        }
        if (sql.includes('INSERT INTO audio.daily_provider_costs')) {
          const [costDate, scopeKey, provider, reserved] = params as [
            string,
            string,
            string,
            number,
          ];
          const key = `${costDate}|${scopeKey}|${provider}`;
          const next = (ledger.get(key) ?? 0) + reserved;
          ledger.set(key, next);
          return {
            rows: [
              {
                cost_date: costDate,
                scope_key: scopeKey,
                provider,
                estimated_cost_fen: next,
              },
            ],
            rowCount: 1,
          };
        }
        return { rows: [], rowCount: 0 };
      }),
    };

    const service = new AppAuthAndBudgetService({
      clientAppMapper: new ClientAppMapper(createMockDb()),
      dailyProviderCostMapper: new DailyProviderCostMapper(createMockDb()),
      globalProdDailyBudgetFen: 1000,
    });

    const devApp = makeApp({
      app_code: 'vipaa-dev',
      env: 'DEV',
      daily_budget_fen: 100,
    });
    const prodApp = makeApp({
      app_code: 'vipaa-prod',
      env: 'PROD',
      daily_budget_fen: 999999, // PROD always capped by globalProdDailyBudgetFen (1000)
    });

    expect(service.resolveScopeAndBudget(devApp)).toEqual({
      scopeKey: 'APP:vipaa-dev',
      dailyBudgetFen: 100,
    });
    expect(service.resolveScopeAndBudget(prodApp)).toEqual({
      scopeKey: GLOBAL_PROD_SCOPE_KEY,
      dailyBudgetFen: 1000,
    });

    // DEV spends 60 fen on DASHSCOPE + 40 fen on GOOGLE = 100 fen (hits DEV cap)
    await service.reserveBudgetInTx(
      devApp,
      { costDate: '2027-01-02', provider: 'DASHSCOPE', reservedCostFen: 60 },
      txClient,
    );
    await service.reserveBudgetInTx(
      devApp,
      { costDate: '2027-01-02', provider: 'GOOGLE', reservedCostFen: 40 },
      txClient,
    );

    // Next 1 fen on DEV across EITHER provider is rejected (429) — combined DASHSCOPE + GOOGLE capped!
    await expect(
      service.reserveBudgetInTx(
        devApp,
        { costDate: '2027-01-02', provider: 'DASHSCOPE', reservedCostFen: 1 },
        txClient,
      ),
    ).rejects.toMatchObject({ statusCode: 429, errorCode: 'DAILY_BUDGET_EXCEEDED' });

    // PROD is completely unaffected by DEV exhaustion!
    const prodRes1 = await service.reserveBudgetInTx(
      prodApp,
      { costDate: '2027-01-02', provider: 'DASHSCOPE', reservedCostFen: 700 },
      txClient,
    );
    expect(prodRes1.scope_key).toBe('GLOBAL_PROD');

    // PROD combined DASHSCOPE (700) + GOOGLE (301) > 1000 -> rejected!
    await expect(
      service.reserveBudgetInTx(
        prodApp,
        { costDate: '2027-01-02', provider: 'GOOGLE', reservedCostFen: 301 },
        txClient,
      ),
    ).rejects.toMatchObject({ statusCode: 429, errorCode: 'DAILY_BUDGET_EXCEEDED' });

    // PROD combined DASHSCOPE (700) + GOOGLE (300) <= 1000 -> allowed!
    const prodRes2 = await service.reserveBudgetInTx(
      prodApp,
      { costDate: '2027-01-02', provider: 'GOOGLE', reservedCostFen: 300 },
      txClient,
    );
    expect(prodRes2.estimated_cost_fen).toBe(300);
  });

  it('validates callback_url against https, whitelist hosts, and blocks private/loopback/metadata SSRF targets', () => {
    const service = new AppAuthAndBudgetService({
      clientAppMapper: new ClientAppMapper(createMockDb()),
      dailyProviderCostMapper: new DailyProviderCostMapper(createMockDb()),
    });

    const app = makeApp({
      allowed_callback_hosts: [
        'api.vipaa.topee.top',
        // Even if someone accidentally put a private IP or localhost in DB config, SSRF guard must still block it!
        '127.0.0.1',
        'localhost',
        '169.254.169.254',
      ],
    });

    expect(
      service.validateCallbackUrl(
        app,
        'https://api.vipaa.topee.top/api/vipaa/v1/internal/callbacks/media-hub',
      ),
    ).toBe('https://api.vipaa.topee.top/api/vipaa/v1/internal/callbacks/media-hub');

    // Non-HTTPS rejected
    expect(() =>
      service.validateCallbackUrl(app, 'http://api.vipaa.topee.top/cb'),
    ).toThrow(/https/);

    // Unwhitelisted public host rejected with 403
    expect(() =>
      service.validateCallbackUrl(app, 'https://evil.example.com/cb'),
    ).toThrow(expect.objectContaining({ statusCode: 403, errorCode: 'CALLBACK_HOST_NOT_ALLOWED' }));

    // Subdomain bypass rejected
    expect(() =>
      service.validateCallbackUrl(app, 'https://sub.api.vipaa.topee.top/cb'),
    ).toThrow(expect.objectContaining({ statusCode: 403, errorCode: 'CALLBACK_HOST_NOT_ALLOWED' }));

    // Private / loopback / metadata / IPv6 SSRF addresses strictly blocked
    const forbiddenUrls = [
      'https://127.0.0.1/cb',
      'https://localhost/cb',
      'https://10.0.0.1/cb',
      'https://169.254.169.254/latest/meta-data',
      'https://172.16.5.1/cb',
      'https://172.31.255.254/cb',
      'https://192.168.1.10/cb',
      'https://[::1]/cb',
      'https://[::ffff:127.0.0.1]/cb',
      'https://[::ffff:169.254.169.254]/cb',
    ];
    for (const url of forbiddenUrls) {
      expect(() => service.validateCallbackUrl(app, url)).toThrow(
        expect.objectContaining({ statusCode: 400, errorCode: 'CALLBACK_URL_FORBIDDEN' }),
      );
    }
  });

  it('assertCallbackTargetSafe blocks DNS resolution returning any private/loopback/metadata IP or DNS failure', async () => {
    const app = makeApp({
      allowed_callback_hosts: ['api.vipaa.topee.top'],
    });

    // Public DNS resolution succeeds
    const publicService = new AppAuthAndBudgetService({
      clientAppMapper: new ClientAppMapper(createMockDb()),
      dailyProviderCostMapper: new DailyProviderCostMapper(createMockDb()),
      dnsLookup: async () => [{ address: '203.0.113.42', family: 4 }],
    });
    await expect(
      publicService.assertCallbackTargetSafe(app, 'https://api.vipaa.topee.top/cb'),
    ).resolves.toBe('https://api.vipaa.topee.top/cb');

    // Mixed public + private IPv4 (DNS rebinding / split-horizon) -> blocked!
    const mixedPrivateService = new AppAuthAndBudgetService({
      clientAppMapper: new ClientAppMapper(createMockDb()),
      dailyProviderCostMapper: new DailyProviderCostMapper(createMockDb()),
      dnsLookup: async () => [
        { address: '203.0.113.42', family: 4 },
        { address: '169.254.169.254', family: 4 },
      ],
    });
    await expect(
      mixedPrivateService.assertCallbackTargetSafe(app, 'https://api.vipaa.topee.top/cb'),
    ).rejects.toMatchObject({ statusCode: 400, errorCode: 'CALLBACK_URL_FORBIDDEN' });

    // IPv6 loopback / unique-local DNS resolution -> blocked!
    const privateIpv6Service = new AppAuthAndBudgetService({
      clientAppMapper: new ClientAppMapper(createMockDb()),
      dailyProviderCostMapper: new DailyProviderCostMapper(createMockDb()),
      dnsLookup: async () => [{ address: 'fd00::1', family: 6 }],
    });
    await expect(
      privateIpv6Service.assertCallbackTargetSafe(app, 'https://api.vipaa.topee.top/cb'),
    ).rejects.toMatchObject({ statusCode: 400, errorCode: 'CALLBACK_URL_FORBIDDEN' });

    // DNS failure -> blocked!
    const failingDnsService = new AppAuthAndBudgetService({
      clientAppMapper: new ClientAppMapper(createMockDb()),
      dailyProviderCostMapper: new DailyProviderCostMapper(createMockDb()),
      dnsLookup: async () => {
        throw new Error('ENOTFOUND');
      },
    });
    await expect(
      failingDnsService.assertCallbackTargetSafe(app, 'https://api.vipaa.topee.top/cb'),
    ).rejects.toMatchObject({ statusCode: 400, errorCode: 'CALLBACK_DNS_RESOLUTION_FAILED' });
  });
});

describe('VoiceRoutingService', () => {
  it('caches public voice catalog for 60s and exposes only non-experimental enabled voices without internal config', async () => {
    const mapper = new VoiceRouteMapper(createMockDb());
    const listSpy = jest.spyOn(mapper, 'listEnabledNonExperimentalByLocale').mockResolvedValue([
      makeVoiceRoute(),
      makeVoiceRoute({ voice_code: 'ZH_BETA', is_experimental: true }),
      makeVoiceRoute({ voice_code: 'ZH_OLD', enabled: false }),
    ]);

    let nowMs = 1_800_000_000_000;
    const service = new VoiceRoutingService({
      voiceRouteMapper: mapper,
      cacheTtlMs: 60_000,
      nowMs: () => nowMs,
    });

    const items1 = await service.listPublicVoices('zh-CN');
    expect(items1).toEqual([
      {
        voice_code: 'ZH_FEMALE_STANDARD',
        locale: 'zh-CN',
        is_default: true,
        primary_provider: 'DASHSCOPE',
      },
    ]);
    expect(listSpy).toHaveBeenCalledTimes(1);

    // Within 60s -> cached
    nowMs += 30_000;
    await service.listPublicVoices('zh-CN');
    expect(listSpy).toHaveBeenCalledTimes(1);

    // Expired -> refreshes
    nowMs += 31_000;
    await service.listPublicVoices('zh-CN');
    expect(listSpy).toHaveBeenCalledTimes(2);
  });

  it('validates route existence, enabled status, experimental flag, and locale match', async () => {
    const mapper = new VoiceRouteMapper(createMockDb());
    jest.spyOn(mapper, 'findByVoiceCode').mockImplementation(async (code) => {
      if (code === 'ZH_FEMALE_STANDARD') return makeVoiceRoute();
      if (code === 'ZH_BETA') return makeVoiceRoute({ voice_code: 'ZH_BETA', is_experimental: true });
      if (code === 'ZH_OFF') return makeVoiceRoute({ voice_code: 'ZH_OFF', enabled: false });
      return null;
    });

    const service = new VoiceRoutingService({ voiceRouteMapper: mapper });

    const route = await service.resolveRoute('zh-CN', 'ZH_FEMALE_STANDARD');
    expect(route.primary_provider).toBe('DASHSCOPE');

    await expect(service.resolveRoute('en-US', 'ZH_FEMALE_STANDARD')).rejects.toMatchObject({
      statusCode: 400,
      errorCode: 'VOICE_LOCALE_MISMATCH',
    });

    await expect(service.resolveRoute('zh-CN', 'ZH_BETA', false)).rejects.toMatchObject({
      statusCode: 403,
      errorCode: 'VOICE_ROUTE_EXPERIMENTAL_NOT_ALLOWED',
    });

    const betaRoute = await service.resolveRoute('zh-CN', 'ZH_BETA', true);
    expect(betaRoute.voice_code).toBe('ZH_BETA');

    await expect(service.resolveRoute('zh-CN', 'ZH_OFF')).rejects.toMatchObject({
      statusCode: 400,
      errorCode: 'VOICE_ROUTE_DISABLED',
    });

    await expect(service.resolveRoute('zh-CN', 'UNKNOWN_VOICE')).rejects.toMatchObject({
      statusCode: 404,
      errorCode: 'VOICE_ROUTE_NOT_FOUND',
    });
  });
});
