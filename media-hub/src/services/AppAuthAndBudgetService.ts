/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { createHash } from 'node:crypto';
import { lookup as dnsLookupAll } from 'node:dns/promises';
import { isIP } from 'node:net';
import { ApiError } from '@topeetop/shared-core';
import type { ClientAppMapper } from '../db/ClientAppMapper.js';
import type { DailyProviderCostMapper } from '../db/DailyProviderCostMapper.js';
import type { DbClient } from '../db/BaseMapper.js';
import type {
  ClientAppRow,
  CostProviderCode,
  DailyProviderCostRow,
  TtsProviderCode,
} from '../types/index.js';

export const DEFAULT_GLOBAL_PROD_DAILY_BUDGET_FEN = 5000;
export const DEFAULT_CLIENT_APP_CACHE_TTL_MS = 60_000;
export const GLOBAL_PROD_SCOPE_KEY = 'GLOBAL_PROD';

export interface DnsLookupAddress {
  address: string;
  family: number;
}

export type DnsLookupFn = (hostname: string) => Promise<DnsLookupAddress[]>;

export interface AppAuthAndBudgetServiceOptions {
  clientAppMapper: ClientAppMapper;
  dailyProviderCostMapper: DailyProviderCostMapper;
  globalProdDailyBudgetFen?: number;
  cacheTtlMs?: number;
  nowMs?: () => number;
  dnsLookup?: DnsLookupFn;
}

export interface ScopeAndBudgetResolution {
  scopeKey: string;
  dailyBudgetFen: number;
}

export interface ReserveBudgetTxInput {
  costDate: string;
  provider: TtsProviderCode;
  reservedCostFen: number;
}

export interface SettleBudgetDeltaTxInput {
  costDate: string;
  provider: TtsProviderCode;
  reservedCostFen: number;
  actualCostFen: number;
  inputCharCount: number;
  inputTokens?: number;
  outputTokens?: number;
}

export interface RefundReservedBudgetTxInput {
  costDate: string;
  provider: TtsProviderCode;
  reservedCostFen: number;
}

export interface RecordCacheHitTxInput {
  costDate: string;
  inputCharCount: number;
  provider?: CostProviderCode;
}

interface CacheEntry<T> {
  value: T;
  expiresAtMs: number;
}

function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = ip.split('.');
  if (parts.length !== 4) {
    return true;
  }

  const octets = parts.map((segment) => Number.parseInt(segment, 10));
  if (octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)) {
    return true;
  }

  const [a, b] = octets as [number, number, number, number];
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a >= 224) return true; // multicast / reserved
  return false;
}

function extractMappedIpv4FromIpv6(ip: string): string | null {
  const normalized = ip.toLowerCase();
  if (!normalized.startsWith('::ffff:')) {
    return null;
  }

  const suffix = normalized.slice('::ffff:'.length);
  if (isIP(suffix) === 4) {
    return suffix;
  }

  const hexMatch = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(suffix);
  if (!hexMatch) {
    return null;
  }

  const high = Number.parseInt(hexMatch[1] ?? '0', 16);
  const low = Number.parseInt(hexMatch[2] ?? '0', 16);
  return `${(high >> 8) & 0xff}.${high & 0xff}.${(low >> 8) & 0xff}.${low & 0xff}`;
}

function isPrivateOrReservedIpv6(ip: string): boolean {
  const normalized = ip.toLowerCase();
  if (normalized === '::' || normalized === '::1') {
    return true;
  }

  const mappedIpv4 = extractMappedIpv4FromIpv6(normalized);
  if (mappedIpv4) {
    return isPrivateOrReservedIpv4(mappedIpv4);
  }

  const firstSegment = normalized.split(':')[0] ?? '';
  if (firstSegment.length > 0) {
    const firstWord = Number.parseInt(firstSegment, 16);
    if (!Number.isNaN(firstWord)) {
      // fc00::/7 Unique local address
      if ((firstWord & 0xfe00) === 0xfc00) {
        return true;
      }
      // fe80::/10 Link-local unicast
      if ((firstWord & 0xffc0) === 0xfe80) {
        return true;
      }
      // ff00::/8 Multicast
      if ((firstWord & 0xff00) === 0xff00) {
        return true;
      }
    }
  }

  return false;
}

function isPrivateOrReservedIp(rawIp: string): boolean {
  const unwrapped = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, '');
  const ipVersion = isIP(unwrapped);
  if (ipVersion === 4) {
    return isPrivateOrReservedIpv4(unwrapped);
  }
  if (ipVersion === 6) {
    return isPrivateOrReservedIpv6(unwrapped);
  }
  return true;
}

function isForbiddenCallbackHost(rawHostname: string): boolean {
  const hostname = rawHostname.toLowerCase().replace(/\.$/, '');
  const unwrapped = hostname.replace(/^\[|\]$/g, '');

  if (
    !unwrapped ||
    unwrapped === 'localhost' ||
    unwrapped.endsWith('.localhost') ||
    unwrapped === 'metadata' ||
    unwrapped === 'metadata.google.internal'
  ) {
    return true;
  }

  const ipVersion = isIP(unwrapped);
  if (ipVersion === 4 || ipVersion === 6) {
    return isPrivateOrReservedIp(unwrapped);
  }

  return false;
}

const defaultDnsLookup: DnsLookupFn = async (
  hostname: string,
): Promise<DnsLookupAddress[]> => {
  const records = await dnsLookupAll(hostname, { all: true });
  return records.map((record) => ({
    address: record.address,
    family: record.family,
  }));
};

export class AppAuthAndBudgetService {
  private readonly clientAppMapper: ClientAppMapper;
  private readonly dailyProviderCostMapper: DailyProviderCostMapper;
  private readonly globalProdDailyBudgetFen: number;
  private readonly cacheTtlMs: number;
  private readonly nowMs: () => number;
  private readonly dnsLookup: DnsLookupFn;

  private readonly appByKeyHashCache = new Map<string, CacheEntry<ClientAppRow>>();
  private readonly appByCodeCache = new Map<string, CacheEntry<ClientAppRow>>();

  constructor(options: AppAuthAndBudgetServiceOptions) {
    this.clientAppMapper = options.clientAppMapper;
    this.dailyProviderCostMapper = options.dailyProviderCostMapper;
    this.globalProdDailyBudgetFen =
      options.globalProdDailyBudgetFen ?? DEFAULT_GLOBAL_PROD_DAILY_BUDGET_FEN;
    this.cacheTtlMs = options.cacheTtlMs ?? DEFAULT_CLIENT_APP_CACHE_TTL_MS;
    this.nowMs = options.nowMs ?? (() => Date.now());
    this.dnsLookup = options.dnsLookup ?? defaultDnsLookup;
  }

  clearCache(): void {
    this.appByKeyHashCache.clear();
    this.appByCodeCache.clear();
  }

  async authenticateApp(apiKey: string): Promise<ClientAppRow> {
    const trimmedKey = apiKey.trim();
    if (trimmedKey.length === 0) {
      throw new ApiError(
        'Missing or invalid application API key',
        401,
        'UNAUTHORIZED_APP',
      );
    }

    const keyHash = createHash('sha256')
      .update(trimmedKey, 'utf8')
      .digest('hex');

    const now = this.nowMs();
    const cached = this.appByKeyHashCache.get(keyHash);
    let app: ClientAppRow | null = null;

    if (cached && now < cached.expiresAtMs) {
      app = cached.value;
    } else {
      app = await this.clientAppMapper.findByKeyHash(keyHash);
      if (app) {
        const entry: CacheEntry<ClientAppRow> = {
          value: app,
          expiresAtMs: now + this.cacheTtlMs,
        };
        this.appByKeyHashCache.set(keyHash, entry);
        this.appByCodeCache.set(app.app_code, entry);
      }
    }

    if (!app) {
      throw new ApiError(
        'Invalid application API key',
        401,
        'UNAUTHORIZED_APP',
      );
    }

    if (app.status !== 'ACTIVE') {
      throw new ApiError(
        'Client application is disabled',
        403,
        'CLIENT_APP_DISABLED',
      );
    }

    return app;
  }

  async getAppByCode(appCode: string): Promise<ClientAppRow | null> {
    const trimmedCode = appCode.trim();
    if (!trimmedCode) {
      return null;
    }

    const now = this.nowMs();
    const cached = this.appByCodeCache.get(trimmedCode);
    if (cached && now < cached.expiresAtMs) {
      return cached.value;
    }

    const app = await this.clientAppMapper.findByAppCode(trimmedCode);
    if (app) {
      this.appByCodeCache.set(trimmedCode, {
        value: app,
        expiresAtMs: now + this.cacheTtlMs,
      });
    }
    return app;
  }

  resolveScopeKey(app: Pick<ClientAppRow, 'app_code' | 'env'>): string {
    if (app.env === 'PROD') {
      return GLOBAL_PROD_SCOPE_KEY;
    }
    return `APP:${app.app_code}`;
  }

  resolveScopeAndBudget(
    app: Pick<ClientAppRow, 'app_code' | 'env' | 'daily_budget_fen'>,
  ): ScopeAndBudgetResolution {
    if (app.env === 'PROD') {
      return {
        scopeKey: GLOBAL_PROD_SCOPE_KEY,
        dailyBudgetFen: this.globalProdDailyBudgetFen,
      };
    }

    return {
      scopeKey: `APP:${app.app_code}`,
      dailyBudgetFen: app.daily_budget_fen,
    };
  }

  validateCallbackUrl(
    app: Pick<ClientAppRow, 'allowed_callback_hosts'>,
    callbackUrl: string,
  ): string {
    const trimmed = callbackUrl.trim();
    if (!trimmed) {
      throw new ApiError(
        'Callback URL must be non-empty',
        400,
        'INVALID_CALLBACK_URL',
      );
    }

    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      throw new ApiError(
        'Callback URL is not a valid URL',
        400,
        'INVALID_CALLBACK_URL',
      );
    }

    if (parsed.protocol !== 'https:') {
      throw new ApiError(
        'Callback URL must use https protocol',
        400,
        'INVALID_CALLBACK_URL',
      );
    }

    if (parsed.username || parsed.password) {
      throw new ApiError(
        'Callback URL must not contain embedded credentials',
        400,
        'INVALID_CALLBACK_URL',
      );
    }

    const hostname = parsed.hostname.toLowerCase();
    if (isForbiddenCallbackHost(hostname)) {
      throw new ApiError(
        'Callback URL targets a forbidden or private network host',
        400,
        'CALLBACK_URL_FORBIDDEN',
      );
    }

    const allowedHosts = Array.isArray(app.allowed_callback_hosts)
      ? app.allowed_callback_hosts
          .map((host) => host.trim().toLowerCase())
          .filter((host) => host.length > 0)
      : [];

    if (!allowedHosts.includes(hostname)) {
      throw new ApiError(
        'Callback URL host is not in allowed_callback_hosts whitelist',
        403,
        'CALLBACK_HOST_NOT_ALLOWED',
      );
    }

    return parsed.toString();
  }

  /**
   * Performs full SSRF validation including static URL/whitelist checks AND DNS resolution
   * verification ensuring every resolved A/AAAA IP address is public (anti-DNS-rebinding).
   */
  async assertCallbackTargetSafe(
    app: Pick<ClientAppRow, 'allowed_callback_hosts'>,
    callbackUrl: string,
  ): Promise<string> {
    const validatedUrl = this.validateCallbackUrl(app, callbackUrl);
    const hostname = new URL(validatedUrl).hostname
      .toLowerCase()
      .replace(/^\[|\]$/g, '');

    if (isIP(hostname) === 0) {
      let records: DnsLookupAddress[];
      try {
        records = await this.dnsLookup(hostname);
      } catch {
        throw new ApiError(
          'Failed to resolve callback URL hostname via DNS',
          400,
          'CALLBACK_DNS_RESOLUTION_FAILED',
        );
      }

      if (!Array.isArray(records) || records.length === 0) {
        throw new ApiError(
          'Callback URL hostname resolved to no IP addresses',
          400,
          'CALLBACK_DNS_RESOLUTION_FAILED',
        );
      }

      for (const record of records) {
        if (!record.address || isPrivateOrReservedIp(record.address)) {
          throw new ApiError(
            'Callback URL hostname resolved to a forbidden or private network address',
            400,
            'CALLBACK_URL_FORBIDDEN',
          );
        }
      }
    }

    return validatedUrl;
  }

  async reserveBudgetInTx(
    app: Pick<ClientAppRow, 'app_code' | 'env' | 'daily_budget_fen'>,
    input: ReserveBudgetTxInput,
    client: DbClient,
  ): Promise<DailyProviderCostRow> {
    const { scopeKey, dailyBudgetFen } = this.resolveScopeAndBudget(app);
    const reserved =
      await this.dailyProviderCostMapper.reserveScopeBudgetIfWithinLimit(
        {
          costDate: input.costDate,
          scopeKey,
          provider: input.provider,
          reservedCostFen: input.reservedCostFen,
          dailyBudgetFen,
        },
        client,
      );

    if (!reserved) {
      throw new ApiError(
        'Daily TTS budget limit exceeded for scope',
        429,
        'DAILY_BUDGET_EXCEEDED',
      );
    }

    return reserved;
  }

  async settleBudgetDeltaInTx(
    app: Pick<ClientAppRow, 'app_code' | 'env'>,
    input: SettleBudgetDeltaTxInput,
    client: DbClient,
  ): Promise<DailyProviderCostRow | null> {
    const scopeKey = this.resolveScopeKey(app);
    const costDeltaFen = input.actualCostFen - input.reservedCostFen;

    return this.dailyProviderCostMapper.adjustAfterSettlement(
      {
        costDate: input.costDate,
        scopeKey,
        provider: input.provider,
        costDeltaFen,
        inputCharCountDelta: input.inputCharCount,
        inputTokensDelta: input.inputTokens ?? 0,
        outputTokensDelta: input.outputTokens ?? 0,
      },
      client,
    );
  }

  async refundReservedBudgetInTx(
    app: Pick<ClientAppRow, 'app_code' | 'env'>,
    input: RefundReservedBudgetTxInput,
    client: DbClient,
  ): Promise<DailyProviderCostRow | null> {
    if (input.reservedCostFen <= 0) {
      return null;
    }

    const scopeKey = this.resolveScopeKey(app);
    return this.dailyProviderCostMapper.refundReservedCost(
      {
        costDate: input.costDate,
        scopeKey,
        provider: input.provider,
        reservedCostFen: input.reservedCostFen,
      },
      client,
    );
  }

  async recordCacheHitInTx(
    app: Pick<ClientAppRow, 'app_code' | 'env'>,
    input: RecordCacheHitTxInput,
    client?: DbClient,
  ): Promise<DailyProviderCostRow> {
    const scopeKey = this.resolveScopeKey(app);
    return this.dailyProviderCostMapper.recordCacheHit(
      {
        costDate: input.costDate,
        scopeKey,
        provider: input.provider ?? 'CACHE',
        inputCharCountDelta: input.inputCharCount,
      },
      client,
    );
  }
}
