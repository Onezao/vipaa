/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError } from '@topeetop/shared-core';
import type { VoiceRouteMapper } from '../db/VoiceRouteMapper.js';
import type { VoiceCatalogItem, VoiceRouteRow } from '../types/index.js';

export const DEFAULT_VOICE_ROUTE_CACHE_TTL_MS = 60_000;

export interface VoiceRoutingServiceOptions {
  voiceRouteMapper: VoiceRouteMapper;
  cacheTtlMs?: number;
  nowMs?: () => number;
}

interface CacheEntry<T> {
  value: T;
  expiresAtMs: number;
}

export class VoiceRoutingService {
  private readonly voiceRouteMapper: VoiceRouteMapper;
  private readonly cacheTtlMs: number;
  private readonly nowMs: () => number;

  private readonly publicVoicesCache = new Map<
    string,
    CacheEntry<VoiceCatalogItem[]>
  >();
  private readonly routeByCodeCache = new Map<string, CacheEntry<VoiceRouteRow>>();

  constructor(options: VoiceRoutingServiceOptions) {
    this.voiceRouteMapper = options.voiceRouteMapper;
    this.cacheTtlMs = options.cacheTtlMs ?? DEFAULT_VOICE_ROUTE_CACHE_TTL_MS;
    this.nowMs = options.nowMs ?? (() => Date.now());
  }

  clearCache(): void {
    this.publicVoicesCache.clear();
    this.routeByCodeCache.clear();
  }

  async listPublicVoices(locale?: string): Promise<VoiceCatalogItem[]> {
    const trimmedLocale = locale?.trim() || undefined;
    const cacheKey = trimmedLocale ?? '__ALL__';
    const now = this.nowMs();

    const cached = this.publicVoicesCache.get(cacheKey);
    if (cached && now < cached.expiresAtMs) {
      return cached.value;
    }

    const rows =
      await this.voiceRouteMapper.listEnabledNonExperimentalByLocale(
        trimmedLocale,
      );

    const items: VoiceCatalogItem[] = rows
      .filter((row) => row.enabled && !row.is_experimental)
      .map((row) => ({
        voice_code: row.voice_code,
        locale: row.locale,
        is_default: row.is_default,
        primary_provider: row.primary_provider,
      }));

    this.publicVoicesCache.set(cacheKey, {
      value: items,
      expiresAtMs: now + this.cacheTtlMs,
    });

    return items;
  }

  async resolveRoute(
    locale: string,
    voiceCode: string,
    allowExperimental = false,
  ): Promise<VoiceRouteRow> {
    const trimmedLocale = locale.trim();
    const trimmedVoiceCode = voiceCode.trim();

    if (!trimmedLocale) {
      throw new ApiError('Locale is required', 400, 'INVALID_LOCALE');
    }
    if (!trimmedVoiceCode) {
      throw new ApiError('Voice code is required', 400, 'INVALID_VOICE_CODE');
    }

    const now = this.nowMs();
    const cached = this.routeByCodeCache.get(trimmedVoiceCode);
    let route: VoiceRouteRow | null;

    if (cached && now < cached.expiresAtMs) {
      route = cached.value;
    } else {
      route = await this.voiceRouteMapper.findByVoiceCode(trimmedVoiceCode);
      if (route) {
        this.routeByCodeCache.set(trimmedVoiceCode, {
          value: route,
          expiresAtMs: now + this.cacheTtlMs,
        });
      }
    }

    if (!route) {
      throw new ApiError(
        `Voice route not found: ${trimmedVoiceCode}`,
        404,
        'VOICE_ROUTE_NOT_FOUND',
      );
    }

    if (!route.enabled) {
      throw new ApiError(
        `Voice route is disabled: ${trimmedVoiceCode}`,
        400,
        'VOICE_ROUTE_DISABLED',
      );
    }

    if (route.is_experimental && !allowExperimental) {
      throw new ApiError(
        `Experimental voice route is not allowed: ${trimmedVoiceCode}`,
        403,
        'VOICE_ROUTE_EXPERIMENTAL_NOT_ALLOWED',
      );
    }

    if (route.locale.trim().toLowerCase() !== trimmedLocale.toLowerCase()) {
      throw new ApiError(
        `Voice route ${trimmedVoiceCode} does not match locale ${trimmedLocale}`,
        400,
        'VOICE_LOCALE_MISMATCH',
      );
    }

    return route;
  }
}
