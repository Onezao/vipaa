/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { Component } from 'vue';
import type { OfflineDraftRecord } from '@/pwa/offlineDraftStore';

export type StepLockLevel = 'L1' | 'L2' | 'L3';

export interface StepRunnerLockEvent {
  level: StepLockLevel;
  active: boolean;
}

export interface StepRunnerPropsContract {
  task: Record<string, unknown>;
  step: Record<string, unknown>;
  draft: OfflineDraftRecord | null;
  quotaState: Record<string, unknown>;
  practiceMode: string;
  isCircuitBroken: boolean;
}

export interface StepRunnerRegistration {
  capabilityKey: string;
  displayNameKey: string;
  loadComponent: () => Promise<{ default: Component }>;
}

/**
 * Compile-time static registry of step runner UI components (mirrors backend CapabilityRegistry).
 */
export class StepRunnerRegistry {
  private readonly registrations = new Map<string, StepRunnerRegistration>();

  register(registration: StepRunnerRegistration): void {
    this.registrations.set(registration.capabilityKey, registration);
  }

  get(capabilityKey: string): StepRunnerRegistration | undefined {
    return this.registrations.get(capabilityKey);
  }

  has(capabilityKey: string): boolean {
    return this.registrations.has(capabilityKey);
  }

  listKeys(): string[] {
    return Array.from(this.registrations.keys());
  }
}
