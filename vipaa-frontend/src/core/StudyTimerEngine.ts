/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { formatBeijingDate } from '../utils/beijingTime';

export const STUDY_IDLE_PAUSE_MS = 60_000;
export const STUDY_HEARTBEAT_INTERVAL_MS = 30_000;
export const STUDY_HEARTBEAT_MIN_DELTA_SEC = 1;
export const STUDY_HEARTBEAT_MAX_DELTA_SEC = 90;
const HEARTBEAT_STORAGE_PREFIX = 'vipaa_study_heartbeat:';

export interface HeartbeatPayload {
  batchId: string;
  studyDate: string;
  deltaSec: number;
}

export interface HeartbeatSendOptions {
  keepalive?: boolean;
}

export interface HeartbeatSendResult {
  status: number;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface StudyTimerEngineOptions {
  accountId: string;
  sendHeartbeat: (payload: HeartbeatPayload, options?: HeartbeatSendOptions) => Promise<HeartbeatSendResult>;
  onBackgroundPause?: () => void;
  storage?: StorageLike | null;
  now?: () => number;
  idlePauseMs?: number;
  heartbeatIntervalMs?: number;
}

function generateBatchId(): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `hb_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function getDefaultStorage(): StorageLike | null {
  try {
    return typeof globalThis.localStorage !== 'undefined' ? globalThis.localStorage : null;
  } catch {
    return null;
  }
}

function clampDeltaSec(rawSeconds: number): number {
  const rounded = Math.round(rawSeconds);
  if (rounded < STUDY_HEARTBEAT_MIN_DELTA_SEC) {
    return STUDY_HEARTBEAT_MIN_DELTA_SEC;
  }
  if (rounded > STUDY_HEARTBEAT_MAX_DELTA_SEC) {
    return STUDY_HEARTBEAT_MAX_DELTA_SEC;
  }
  return rounded;
}

function isClearableHeartbeatStatus(status: number): boolean {
  return (status >= 200 && status < 300) || status === 400 || status === 422;
}

export class StudyTimerEngine {
  private readonly accountId: string;
  private readonly storageKey: string;
  private readonly sendHeartbeat: StudyTimerEngineOptions['sendHeartbeat'];
  private readonly onBackgroundPause?: () => void;
  private readonly storage: StorageLike | null;
  private readonly now: () => number;
  private readonly idlePauseMs: number;
  private readonly heartbeatIntervalMs: number;

  private active = false;
  private paused = false;
  private visibilityHidden = false;
  private mediaActive = false;
  private lastTickAt: number | null = null;
  private lastInteractionAt = 0;
  private accumulatedActiveMs = 0;
  private flushing = false;

  constructor(options: StudyTimerEngineOptions) {
    this.accountId = options.accountId;
    this.storageKey = `${HEARTBEAT_STORAGE_PREFIX}${options.accountId}`;
    this.sendHeartbeat = options.sendHeartbeat;
    this.onBackgroundPause = options.onBackgroundPause;
    this.storage = options.storage !== undefined ? options.storage : getDefaultStorage();
    this.now = options.now ?? (() => Date.now());
    this.idlePauseMs = options.idlePauseMs ?? STUDY_IDLE_PAUSE_MS;
    this.heartbeatIntervalMs = options.heartbeatIntervalMs ?? STUDY_HEARTBEAT_INTERVAL_MS;
  }

  getAccountId(): string {
    return this.accountId;
  }

  isRunning(): boolean {
    return this.active && !this.paused && !this.visibilityHidden;
  }

  isPaused(): boolean {
    return this.paused;
  }

  getAccumulatedMs(): number {
    return this.accumulatedActiveMs;
  }

  start(now: number = this.now()): void {
    this.active = true;
    this.paused = this.visibilityHidden;
    this.lastTickAt = now;
    this.lastInteractionAt = now;
  }

  stop(now: number = this.now()): void {
    if (!this.active) {
      return;
    }
    this.tick(now);
    this.active = false;
    this.paused = false;
    this.lastTickAt = null;
  }

  setVisibilityHidden(hidden: boolean, now: number = this.now()): void {
    if (this.active) {
      this.tick(now);
    }
    this.visibilityHidden = hidden;
    if (hidden) {
      this.paused = true;
      this.lastTickAt = now;
      this.onBackgroundPause?.();
    } else if (this.active) {
      this.paused = false;
      this.lastInteractionAt = now;
      this.lastTickAt = now;
    }
  }

  setMediaActive(mediaActive: boolean, now: number = this.now()): void {
    if (this.active) {
      this.tick(now);
    }
    this.mediaActive = mediaActive;
    if (mediaActive && this.active && !this.visibilityHidden) {
      this.paused = false;
      this.lastInteractionAt = now;
      this.lastTickAt = now;
    }
  }

  recordInteraction(now: number = this.now()): void {
    if (!this.active || this.visibilityHidden) {
      return;
    }
    this.tick(now);
    this.lastInteractionAt = now;
    if (this.paused) {
      this.paused = false;
      this.lastTickAt = now;
    }
  }

  tick(now: number = this.now()): void {
    if (!this.active || this.lastTickAt === null) {
      return;
    }

    const elapsedMs = Math.max(0, now - this.lastTickAt);
    this.lastTickAt = now;

    if (this.visibilityHidden || this.paused) {
      return;
    }

    if (!this.mediaActive && now - this.lastInteractionAt >= this.idlePauseMs) {
      this.paused = true;
      return;
    }

    this.accumulatedActiveMs += elapsedMs;
  }

  readPendingQueue(): HeartbeatPayload[] {
    if (!this.storage) {
      return [];
    }
    try {
      const raw = this.storage.getItem(this.storageKey);
      if (!raw) {
        return [];
      }
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) {
        return [];
      }
      return parsed.filter(
        (item): item is HeartbeatPayload =>
          typeof item === 'object' &&
          item !== null &&
          typeof (item as HeartbeatPayload).batchId === 'string' &&
          typeof (item as HeartbeatPayload).studyDate === 'string' &&
          typeof (item as HeartbeatPayload).deltaSec === 'number'
      );
    } catch {
      return [];
    }
  }

  private writePendingQueue(queue: HeartbeatPayload[]): void {
    if (!this.storage) {
      return;
    }
    try {
      if (queue.length === 0) {
        this.storage.removeItem(this.storageKey);
      } else {
        this.storage.setItem(this.storageKey, JSON.stringify(queue));
      }
    } catch {
      // Ignore storage write errors (e.g. private browsing quota restrictions).
    }
  }

  private enqueuePending(payload: HeartbeatPayload): void {
    const queue = this.readPendingQueue();
    queue.push(payload);
    this.writePendingQueue(queue);
  }

  private removePending(batchId: string): void {
    const queue = this.readPendingQueue().filter((item) => item.batchId !== batchId);
    this.writePendingQueue(queue);
  }

  async flushHeartbeat(
    options: { now?: number; force?: boolean; keepalive?: boolean } = {}
  ): Promise<void> {
    const now = options.now ?? this.now();
    this.tick(now);

    const shouldEnqueue =
      this.accumulatedActiveMs >= this.heartbeatIntervalMs ||
      (Boolean(options.force) && this.accumulatedActiveMs >= 1000);

    if (shouldEnqueue) {
      const deltaSec = clampDeltaSec(this.accumulatedActiveMs / 1000);
      this.accumulatedActiveMs = 0;
      const payload: HeartbeatPayload = {
        batchId: generateBatchId(),
        studyDate: formatBeijingDate(new Date(now)),
        deltaSec,
      };
      this.enqueuePending(payload);
    }

    await this.flushPendingQueue(Boolean(options.keepalive));
  }

  async flushPendingQueue(keepalive: boolean = false): Promise<void> {
    if (this.flushing) {
      return;
    }
    const queue = this.readPendingQueue();
    if (queue.length === 0) {
      return;
    }

    this.flushing = true;
    try {
      for (const payload of queue) {
        try {
          const result = await this.sendHeartbeat(payload, { keepalive });
          if (isClearableHeartbeatStatus(result.status)) {
            this.removePending(payload.batchId);
          }
        } catch {
          // Keep payload in localStorage for automatic retry on next flush / token refresh.
        }
      }
    } finally {
      this.flushing = false;
    }
  }
}
