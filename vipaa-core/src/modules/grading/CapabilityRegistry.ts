/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError } from '@topeetop/shared-core';
import type { CapabilityKey, LocaleCode, MediaType, PracticeMode } from '../../types/index.js';
import type { QuotaResource } from '../shared/QuotaAndBreakerService.js';

export interface CapabilityEvaluationMediaItem {
  mediaKey: string;
  mediaType: MediaType;
  url: string;
  sortOrder: number;
  bytes?: Uint8Array;
}

export interface CapabilityEvaluationContext {
  accountId: string;
  taskId: string;
  stepId: string;
  capabilityKey: CapabilityKey;
  stepPayload: Record<string, unknown>;
  mediaUrls: CapabilityEvaluationMediaItem[];
  practiceMode: PracticeMode;
  locale: LocaleCode;
  taskTitle?: string;
  fuzzyPinyinEnabled?: boolean;
}

export interface StandardGradedResult {
  outcome: 'GRADED';
  score: number;
  passed: boolean;
  hasMistakes: boolean;
  rawResult: Record<string, unknown>;
  consumptionAmount: number;
  audioDurationSec?: number | null;
  photoCount?: number | null;
  estimatedCostFen: number;
  wrongItems: Array<Record<string, unknown>>;
}

export interface UnreadableBlurryResult {
  outcome: 'UNREADABLE_BLURRY';
  unreadableIndices: number[];
  blurryCount: number;
  estimatedCostFen: number;
  message: string;
}

export type StandardGradingResult = StandardGradedResult | UnreadableBlurryResult;

export interface CapabilityHandler {
  readonly key: CapabilityKey;
  readonly quotaResource: QuotaResource;
  validateStepPayload(payload: Record<string, unknown>): Record<string, unknown>;
  evaluate(context: CapabilityEvaluationContext): Promise<StandardGradingResult>;
}

export class CapabilityRegistry {
  private readonly handlers = new Map<CapabilityKey, CapabilityHandler>();

  register(handler: CapabilityHandler): this {
    if (this.handlers.has(handler.key)) {
      throw new ApiError(
        `Capability already registered: ${handler.key}`,
        500,
        'DUPLICATE_CAPABILITY_KEY',
      );
    }
    this.handlers.set(handler.key, handler);
    return this;
  }

  get(key: CapabilityKey): CapabilityHandler {
    const handler = this.handlers.get(key);
    if (!handler) {
      throw new ApiError(
        `Unsupported capability key: ${key}`,
        400,
        'UNSUPPORTED_CAPABILITY_KEY',
      );
    }
    return handler;
  }

  has(key: CapabilityKey): boolean {
    return this.handlers.has(key);
  }

  listKeys(): CapabilityKey[] {
    return Array.from(this.handlers.keys());
  }
}
