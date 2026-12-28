/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

export const OFFLINE_DRAFT_DB_NAME = 'vipaa_offline_drafts';
export const OFFLINE_DRAFT_STORE_NAME = 'drafts';
export const OFFLINE_DRAFT_DB_VERSION = 1;
export const DRAFT_TTL_MS = 24 * 3600 * 1000;

export interface OfflineDraftRecord {
  draftKey: string;
  accountId: string;
  taskId: string;
  stepId: string;
  capabilityKey: string;
  practiceMode?: string;
  idempotencyKey: string;
  mediaBlobs: Blob[];
  uploadedMediaKeys: string[];
  updatedAt: number;
  expiresAt: number;
  payload?: Record<string, unknown>;
}

export interface SaveOfflineDraftInput {
  accountId: string;
  taskId: string;
  stepId: string;
  capabilityKey: string;
  practiceMode?: string;
  idempotencyKey?: string;
  mediaBlobs: Blob[];
  uploadedMediaKeys?: string[];
  updatedAt?: number;
  expiresAt?: number;
  payload?: Record<string, unknown>;
}

export function buildDraftKey(accountId: string, taskId: string, stepId: string): string {
  return `${accountId}:${taskId}:${stepId}`;
}

export function generateIdempotencyKey(): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  const timestamp = Date.now().toString(36);
  const randomBytes = new Uint8Array(8);
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(randomBytes);
  } else {
    for (let i = 0; i < randomBytes.length; i += 1) {
      randomBytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const randomHex = Array.from(randomBytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `idem_${timestamp}_${randomHex}`;
}

/**
 * Rotate idempotencyKey whenever draft media changes (re-record, add/delete/replace/reorder photo)
 * or after receiving 422 IMAGE_UNREADABLE_BLURRY, so retries never hit stale 422 backend cache.
 */
export function rotateIdempotencyKey(draft: OfflineDraftRecord, now: number = Date.now()): OfflineDraftRecord {
  return {
    ...draft,
    idempotencyKey: generateIdempotencyKey(),
    updatedAt: now,
    expiresAt: now + DRAFT_TTL_MS,
  };
}

function isQuotaExceededError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  return error.name === 'QuotaExceededError' || error.name === 'NS_ERROR_DOM_QUOTA_REACHED';
}

function openDraftDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = globalThis.indexedDB.open(OFFLINE_DRAFT_DB_NAME, OFFLINE_DRAFT_DB_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(OFFLINE_DRAFT_STORE_NAME)) {
        database.createObjectStore(OFFLINE_DRAFT_STORE_NAME, { keyPath: 'draftKey' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('INDEXEDDB_OPEN_FAILED'));
  });
}

function runIdbRequest<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('INDEXEDDB_REQUEST_FAILED'));
  });
}

export class OfflineDraftStore {
  private readonly memoryFallback = new Map<string, OfflineDraftRecord>();
  private dbPromise: Promise<IDBDatabase> | null = null;
  private forceMemoryFallback = false;

  private canUseIndexedDb(): boolean {
    return !this.forceMemoryFallback && typeof globalThis.indexedDB !== 'undefined';
  }

  private async getDatabase(): Promise<IDBDatabase | null> {
    if (!this.canUseIndexedDb()) {
      return null;
    }
    if (!this.dbPromise) {
      this.dbPromise = openDraftDatabase();
    }
    try {
      return await this.dbPromise;
    } catch {
      this.dbPromise = null;
      this.forceMemoryFallback = true;
      return null;
    }
  }

  rotateIdempotencyKey(draft: OfflineDraftRecord, now: number = Date.now()): OfflineDraftRecord {
    return rotateIdempotencyKey(draft, now);
  }

  async saveDraft(input: SaveOfflineDraftInput): Promise<OfflineDraftRecord> {
    const updatedAt = input.updatedAt ?? Date.now();
    const record: OfflineDraftRecord = {
      draftKey: buildDraftKey(input.accountId, input.taskId, input.stepId),
      accountId: input.accountId,
      taskId: input.taskId,
      stepId: input.stepId,
      capabilityKey: input.capabilityKey,
      practiceMode: input.practiceMode,
      idempotencyKey: input.idempotencyKey ?? generateIdempotencyKey(),
      mediaBlobs: input.mediaBlobs,
      uploadedMediaKeys: input.uploadedMediaKeys ?? [],
      updatedAt,
      expiresAt: input.expiresAt ?? updatedAt + DRAFT_TTL_MS,
      payload: input.payload,
    };

    const database = await this.getDatabase();
    if (!database) {
      this.memoryFallback.set(record.draftKey, record);
      return record;
    }

    try {
      const tx = database.transaction(OFFLINE_DRAFT_STORE_NAME, 'readwrite');
      const store = tx.objectStore(OFFLINE_DRAFT_STORE_NAME);
      await runIdbRequest(store.put(record));
      this.memoryFallback.delete(record.draftKey);
    } catch (error) {
      if (isQuotaExceededError(error)) {
        this.forceMemoryFallback = true;
      }
      this.memoryFallback.set(record.draftKey, record);
    }
    return record;
  }

  async getDraft(
    accountId: string,
    taskId: string,
    stepId: string,
    now: number = Date.now()
  ): Promise<OfflineDraftRecord | null> {
    const draftKey = buildDraftKey(accountId, taskId, stepId);
    let record: OfflineDraftRecord | undefined;

    const database = await this.getDatabase();
    if (database) {
      try {
        const tx = database.transaction(OFFLINE_DRAFT_STORE_NAME, 'readonly');
        const store = tx.objectStore(OFFLINE_DRAFT_STORE_NAME);
        record = (await runIdbRequest(store.get(draftKey))) as OfflineDraftRecord | undefined;
      } catch {
        record = undefined;
      }
    }

    if (!record) {
      record = this.memoryFallback.get(draftKey);
    }
    if (!record) {
      return null;
    }

    if (record.expiresAt < now) {
      await this.deleteDraft(accountId, taskId, stepId);
      return null;
    }

    return record;
  }

  async deleteDraft(accountId: string, taskId: string, stepId: string): Promise<void> {
    const draftKey = buildDraftKey(accountId, taskId, stepId);
    this.memoryFallback.delete(draftKey);

    const database = await this.getDatabase();
    if (!database) {
      return;
    }

    try {
      const tx = database.transaction(OFFLINE_DRAFT_STORE_NAME, 'readwrite');
      const store = tx.objectStore(OFFLINE_DRAFT_STORE_NAME);
      await runIdbRequest(store.delete(draftKey));
    } catch {
      // Ignore storage cleanup errors so caller flow is not disrupted.
    }
  }

  async clearAccountDrafts(accountId: string): Promise<number> {
    const prefix = `${accountId}:`;
    let removed = 0;

    for (const key of Array.from(this.memoryFallback.keys())) {
      if (key.startsWith(prefix)) {
        this.memoryFallback.delete(key);
        removed += 1;
      }
    }

    const database = await this.getDatabase();
    if (!database) {
      return removed;
    }

    try {
      const tx = database.transaction(OFFLINE_DRAFT_STORE_NAME, 'readwrite');
      const store = tx.objectStore(OFFLINE_DRAFT_STORE_NAME);
      const keys = (await runIdbRequest(store.getAllKeys())) as IDBValidKey[];
      for (const rawKey of keys) {
        if (typeof rawKey === 'string' && rawKey.startsWith(prefix)) {
          await runIdbRequest(store.delete(rawKey));
          removed += 1;
        }
      }
    } catch {
      // Keep best-effort cleanup result.
    }

    return removed;
  }

  async purgeExpired(now: number = Date.now()): Promise<number> {
    let removed = 0;

    for (const [key, draft] of Array.from(this.memoryFallback.entries())) {
      if (draft.expiresAt < now) {
        this.memoryFallback.delete(key);
        removed += 1;
      }
    }

    const database = await this.getDatabase();
    if (!database) {
      return removed;
    }

    try {
      const tx = database.transaction(OFFLINE_DRAFT_STORE_NAME, 'readwrite');
      const store = tx.objectStore(OFFLINE_DRAFT_STORE_NAME);
      const allDrafts = (await runIdbRequest(store.getAll())) as OfflineDraftRecord[];
      for (const draft of allDrafts) {
        if (draft.expiresAt < now) {
          await runIdbRequest(store.delete(draft.draftKey));
          removed += 1;
        }
      }
    } catch {
      // Keep best-effort purge result.
    }

    return removed;
  }
}
