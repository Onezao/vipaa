/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

export type UpdateLockLevel = 'L1' | 'L2' | 'L3';
export type ChunkErrorAction = 'RELOADED' | 'DEFERRED_L1';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface BroadcastChannelLike {
  postMessage(message: unknown): void;
  addEventListener(type: 'message', listener: (event: MessageEvent<unknown>) => void): void;
  removeEventListener(type: 'message', listener: (event: MessageEvent<unknown>) => void): void;
  close(): void;
}

export interface ClockLike {
  now(): number;
  setTimeout(callback: () => void, ms: number): ReturnType<typeof setTimeout>;
  clearTimeout(id: ReturnType<typeof setTimeout>): void;
}

export interface PwaUpdateCoordinatorOptions {
  storage?: StorageLike | null;
  broadcastChannelFactory?: (name: string) => BroadcastChannelLike | null;
  clock?: ClockLike;
  tabId?: string;
}

interface PendingUpdate {
  version: string;
  applySkipWaiting: () => void;
}

interface UpdateBroadcastMessage {
  type: 'PROBE_L1_LOCK' | 'REPLY_L1_LOCK' | 'L1_RELEASED';
  senderId: string;
  probeId?: string;
  hasL1?: boolean;
}

export const BROADCAST_CHANNEL_NAME = 'vipaa-pwa-update';
export const L2_MAX_WAIT_MS = 60_000;
export const L3_MAX_WAIT_MS = 30_000;
export const TAB_PROBE_TIMEOUT_MS = 100;

export const RELOADED_VERSION_STORAGE_KEY = 'vipaa_pwa_reloaded_version';
export const CHUNK_RELOAD_STORAGE_KEY = 'vipaa_pwa_chunk_reloaded';
export const POST_UPDATE_CHECK_STORAGE_KEY = 'vipaa_pwa_needs_post_update_check';

const DEFAULT_CLOCK: ClockLike = {
  now: () => Date.now(),
  setTimeout: (callback, ms) => globalThis.setTimeout(callback, ms),
  clearTimeout: (id) => globalThis.clearTimeout(id),
};

function getDefaultSessionStorage(): StorageLike | null {
  try {
    if (typeof globalThis.sessionStorage !== 'undefined') {
      return globalThis.sessionStorage;
    }
  } catch {
    return null;
  }
  return null;
}

function defaultBroadcastChannelFactory(name: string): BroadcastChannelLike | null {
  try {
    if (typeof globalThis.BroadcastChannel === 'function') {
      return new globalThis.BroadcastChannel(name);
    }
  } catch {
    return null;
  }
  return null;
}

function safeGetItem(storage: StorageLike | null, key: string): string | null {
  if (!storage) {
    return null;
  }
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

function safeSetItem(storage: StorageLike | null, key: string, value: string): void {
  if (!storage) {
    return;
  }
  try {
    storage.setItem(key, value);
  } catch {
    // Ignore storage quota or privacy-mode errors.
  }
}

function safeRemoveItem(storage: StorageLike | null, key: string): void {
  if (!storage) {
    return;
  }
  try {
    storage.removeItem(key);
  } catch {
    // Ignore storage errors.
  }
}

function createFallbackId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function isBroadcastMessage(data: unknown): data is UpdateBroadcastMessage {
  if (!data || typeof data !== 'object') {
    return false;
  }
  const candidate = data as Record<string, unknown>;
  return (
    (candidate.type === 'PROBE_L1_LOCK' ||
      candidate.type === 'REPLY_L1_LOCK' ||
      candidate.type === 'L1_RELEASED') &&
    typeof candidate.senderId === 'string'
  );
}

export class PwaUpdateCoordinator {
  private readonly storage: StorageLike | null;
  private readonly clock: ClockLike;
  private readonly tabId: string;
  private readonly channel: BroadcastChannelLike | null;

  private readonly locks: Record<UpdateLockLevel, Map<string, number>> = {
    L1: new Map(),
    L2: new Map(),
    L3: new Map(),
  };

  private pendingUpdate: PendingUpdate | null = null;
  private waitTimer: ReturnType<typeof setTimeout> | null = null;
  private activeWaitLevel: 'L2' | 'L3' | null = null;
  private probeTimer: ReturnType<typeof setTimeout> | null = null;
  private activeProbeId: string | null = null;
  private probeCounter = 0;
  private deferredByRemoteTab = false;
  private disposed = false;

  private readonly handleBroadcastMessage = (event: MessageEvent<unknown>): void => {
    if (this.disposed || !isBroadcastMessage(event.data)) {
      return;
    }
    const message = event.data;
    if (message.senderId === this.tabId) {
      return;
    }

    if (message.type === 'PROBE_L1_LOCK' && message.probeId) {
      if (this.hasActiveL1Lock()) {
        this.postMessage({
          type: 'REPLY_L1_LOCK',
          senderId: this.tabId,
          probeId: message.probeId,
          hasL1: true,
        });
      }
      return;
    }

    if (
      message.type === 'REPLY_L1_LOCK' &&
      message.probeId &&
      message.probeId === this.activeProbeId &&
      message.hasL1
    ) {
      this.clearProbeTimer();
      this.activeProbeId = null;
      this.deferredByRemoteTab = true;
      return;
    }

    if (message.type === 'L1_RELEASED' && this.deferredByRemoteTab && this.pendingUpdate) {
      this.deferredByRemoteTab = false;
      this.evaluatePendingUpdate();
    }
  };

  constructor(options: PwaUpdateCoordinatorOptions = {}) {
    this.storage =
      options.storage === undefined ? getDefaultSessionStorage() : options.storage;
    this.clock = options.clock ?? DEFAULT_CLOCK;
    this.tabId = options.tabId ?? createFallbackId();
    const factory = options.broadcastChannelFactory ?? defaultBroadcastChannelFactory;
    this.channel = factory(BROADCAST_CHANNEL_NAME);
    this.channel?.addEventListener('message', this.handleBroadcastMessage);
  }

  public acquireUpdateLock(level: UpdateLockLevel, ownerKey: string): () => void {
    const levelMap = this.locks[level];
    const tokenCount = (levelMap.get(ownerKey) ?? 0) + 1;
    levelMap.set(ownerKey, tokenCount);

    let released = false;
    return () => {
      if (released || this.disposed) {
        return;
      }
      released = true;

      const current = levelMap.get(ownerKey);
      if (current === undefined) {
        return;
      }
      if (current <= 1) {
        levelMap.delete(ownerKey);
      } else {
        levelMap.set(ownerKey, current - 1);
      }

      if (level === 'L1' && !this.hasActiveL1Lock()) {
        this.postMessage({
          type: 'L1_RELEASED',
          senderId: this.tabId,
        });
      }

      if (this.pendingUpdate) {
        this.evaluatePendingUpdate();
      }
    };
  }

  public hasActiveL1Lock(): boolean {
    return this.locks.L1.size > 0;
  }

  public notifyWaitingUpdate(version: string, applySkipWaiting: () => void): void {
    if (this.disposed) {
      return;
    }

    const reloadedVersion = safeGetItem(this.storage, RELOADED_VERSION_STORAGE_KEY);
    if (reloadedVersion === version) {
      return;
    }

    this.pendingUpdate = { version, applySkipWaiting };
    this.deferredByRemoteTab = false;
    this.evaluatePendingUpdate();
  }

  public handleChunkLoadError(reloadFn: () => void): ChunkErrorAction {
    if (this.hasActiveL1Lock()) {
      return 'DEFERRED_L1';
    }

    if (safeGetItem(this.storage, CHUNK_RELOAD_STORAGE_KEY) !== '1') {
      safeSetItem(this.storage, CHUNK_RELOAD_STORAGE_KEY, '1');
      reloadFn();
    }
    return 'RELOADED';
  }

  public consumePostUpdateCheck(): boolean {
    const flag = safeGetItem(this.storage, POST_UPDATE_CHECK_STORAGE_KEY);
    if (flag === '1') {
      safeRemoveItem(this.storage, POST_UPDATE_CHECK_STORAGE_KEY);
      return true;
    }
    return false;
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.clearWaitTimer();
    this.clearProbeTimer();
    this.pendingUpdate = null;
    this.activeProbeId = null;
    this.locks.L1.clear();
    this.locks.L2.clear();
    this.locks.L3.clear();
    this.channel?.removeEventListener('message', this.handleBroadcastMessage);
    this.channel?.close();
  }

  private hasActiveLevel(level: UpdateLockLevel): boolean {
    return this.locks[level].size > 0;
  }

  private postMessage(message: UpdateBroadcastMessage): void {
    try {
      this.channel?.postMessage(message);
    } catch {
      // Ignore broadcast errors on closed channels.
    }
  }

  private clearWaitTimer(): void {
    if (this.waitTimer !== null) {
      this.clock.clearTimeout(this.waitTimer);
      this.waitTimer = null;
    }
    this.activeWaitLevel = null;
  }

  private clearProbeTimer(): void {
    if (this.probeTimer !== null) {
      this.clock.clearTimeout(this.probeTimer);
      this.probeTimer = null;
    }
  }

  private evaluatePendingUpdate(): void {
    if (this.disposed || !this.pendingUpdate) {
      return;
    }

    if (this.hasActiveL1Lock()) {
      this.clearWaitTimer();
      this.clearProbeTimer();
      this.activeProbeId = null;
      return;
    }

    if (this.hasActiveLevel('L2')) {
      if (this.activeWaitLevel !== 'L2') {
        this.clearWaitTimer();
        this.activeWaitLevel = 'L2';
        this.waitTimer = this.clock.setTimeout(() => {
          this.waitTimer = null;
          this.activeWaitLevel = null;
          this.onWaitTimeoutTriggered();
        }, L2_MAX_WAIT_MS);
      }
      return;
    }

    if (this.hasActiveLevel('L3')) {
      if (this.activeWaitLevel !== 'L3') {
        this.clearWaitTimer();
        this.activeWaitLevel = 'L3';
        this.waitTimer = this.clock.setTimeout(() => {
          this.waitTimer = null;
          this.activeWaitLevel = null;
          this.onWaitTimeoutTriggered();
        }, L3_MAX_WAIT_MS);
      }
      return;
    }

    this.clearWaitTimer();
    this.probeOtherTabsAndApply(false);
  }

  private onWaitTimeoutTriggered(): void {
    if (this.disposed || !this.pendingUpdate) {
      return;
    }
    if (this.hasActiveL1Lock()) {
      return;
    }
    this.probeOtherTabsAndApply(true);
  }

  private probeOtherTabsAndApply(markPostUpdateCheck: boolean): void {
    if (this.disposed || !this.pendingUpdate) {
      return;
    }

    if (!this.channel) {
      this.commitUpdate(markPostUpdateCheck);
      return;
    }

    this.clearProbeTimer();
    this.probeCounter += 1;
    const probeId = `${this.tabId}-p${this.probeCounter}`;
    this.activeProbeId = probeId;

    this.postMessage({
      type: 'PROBE_L1_LOCK',
      senderId: this.tabId,
      probeId,
    });

    this.probeTimer = this.clock.setTimeout(() => {
      this.probeTimer = null;
      if (this.disposed || this.activeProbeId !== probeId) {
        return;
      }
      this.activeProbeId = null;
      if (this.hasActiveL1Lock()) {
        return;
      }
      this.commitUpdate(markPostUpdateCheck);
    }, TAB_PROBE_TIMEOUT_MS);
  }

  private commitUpdate(markPostUpdateCheck: boolean): void {
    if (this.disposed || !this.pendingUpdate) {
      return;
    }

    const { version, applySkipWaiting } = this.pendingUpdate;
    if (safeGetItem(this.storage, RELOADED_VERSION_STORAGE_KEY) === version) {
      this.pendingUpdate = null;
      return;
    }

    if (markPostUpdateCheck) {
      safeSetItem(this.storage, POST_UPDATE_CHECK_STORAGE_KEY, '1');
    }
    safeSetItem(this.storage, RELOADED_VERSION_STORAGE_KEY, version);
    this.pendingUpdate = null;
    this.clearWaitTimer();
    this.clearProbeTimer();
    applySkipWaiting();
  }
}
