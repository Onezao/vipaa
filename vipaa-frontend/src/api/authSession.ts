/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

export type AuthInvalidationCode =
  | 'TOKEN_REVOKED'
  | 'REFRESH_EXPIRED'
  | 'ACCOUNT_BANNED'
  | 'ACCOUNT_DELETED';

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface AuthSessionClientOptions {
  baseUrl?: string;
  refreshPath?: string;
  fetchImpl?: FetchLike;
  onSessionInvalidated?: (code: AuthInvalidationCode) => void;
  onLogout?: () => void;
  onTokenChanged?: (token: string | null) => void;
}

interface ErrorPayload {
  code?: unknown;
  message?: unknown;
  error?: {
    code?: unknown;
    message?: unknown;
  };
}

interface RefreshPayload {
  accessToken?: unknown;
  access_token?: unknown;
  data?: {
    accessToken?: unknown;
    access_token?: unknown;
  };
}

const INVALIDATING_401_CODES = new Set<AuthInvalidationCode>([
  'TOKEN_REVOKED',
  'REFRESH_EXPIRED',
]);

const INVALIDATING_403_CODES = new Set<AuthInvalidationCode>([
  'ACCOUNT_BANNED',
  'ACCOUNT_DELETED',
]);

const DEFAULT_REFRESH_PATH = '/api/auth/v1/token?grant_type=refresh_token';
const CSRF_HEADER_NAME = 'X-Requested-With';
const CSRF_HEADER_VALUE = 'vipaa-pwa';

export class AuthSessionError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly retryable: boolean;
  public readonly data?: unknown;

  constructor(
    message: string,
    options: {
      status: number;
      code: string;
      retryable: boolean;
      data?: unknown;
    }
  ) {
    super(message);
    this.name = 'AuthSessionError';
    this.status = options.status;
    this.code = options.code;
    this.retryable = options.retryable;
    this.data = options.data;
  }
}

function isInvalidatingCode(status: number, code: string): code is AuthInvalidationCode {
  if (status === 401 && INVALIDATING_401_CODES.has(code as AuthInvalidationCode)) {
    return true;
  }
  if (status === 403 && INVALIDATING_403_CODES.has(code as AuthInvalidationCode)) {
    return true;
  }
  return false;
}

function extractErrorCode(payload: unknown, status: number): string {
  if (payload && typeof payload === 'object') {
    const record = payload as ErrorPayload;
    if (typeof record.code === 'string' && record.code.length > 0) {
      return record.code;
    }
    if (record.error && typeof record.error.code === 'string' && record.error.code.length > 0) {
      return record.error.code;
    }
  }
  return `HTTP_${status}`;
}

function extractErrorMessage(payload: unknown, fallback: string): string {
  if (payload && typeof payload === 'object') {
    const record = payload as ErrorPayload;
    if (typeof record.message === 'string' && record.message.length > 0) {
      return record.message;
    }
    if (
      record.error &&
      typeof record.error.message === 'string' &&
      record.error.message.length > 0
    ) {
      return record.error.message;
    }
  }
  return fallback;
}

function extractAccessToken(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object') {
    return null;
  }
  const record = payload as RefreshPayload;
  if (typeof record.accessToken === 'string' && record.accessToken.length > 0) {
    return record.accessToken;
  }
  if (typeof record.access_token === 'string' && record.access_token.length > 0) {
    return record.access_token;
  }
  if (record.data && typeof record.data === 'object') {
    if (typeof record.data.accessToken === 'string' && record.data.accessToken.length > 0) {
      return record.data.accessToken;
    }
    if (typeof record.data.access_token === 'string' && record.data.access_token.length > 0) {
      return record.data.access_token;
    }
  }
  return null;
}

async function parseResponseBody(response: Response): Promise<unknown> {
  if (response.status === 204) {
    return undefined;
  }
  const contentType = response.headers.get('content-type') ?? '';
  if (contentType.includes('application/json')) {
    try {
      return await response.json();
    } catch {
      return undefined;
    }
  }
  try {
    const text = await response.text();
    if (!text) {
      return undefined;
    }
    try {
      return JSON.parse(text) as unknown;
    } catch {
      return text;
    }
  } catch {
    return undefined;
  }
}

export class AuthSessionClient {
  private readonly baseUrl: string;
  private readonly refreshPath: string;
  private readonly fetchImpl: FetchLike;
  private readonly onSessionInvalidated?: (code: AuthInvalidationCode) => void;
  private readonly onLogout?: () => void;
  private readonly onTokenChanged?: (token: string | null) => void;

  private accessToken: string | null = null;
  private authReady = false;
  private bootstrapPromise: Promise<boolean> | null = null;
  private inflightRefresh: Promise<boolean> | null = null;

  constructor(options: AuthSessionClientOptions = {}) {
    this.baseUrl = (options.baseUrl ?? '').replace(/\/+$/, '');
    this.refreshPath = options.refreshPath ?? DEFAULT_REFRESH_PATH;
    this.fetchImpl = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
    this.onSessionInvalidated = options.onSessionInvalidated;
    this.onLogout = options.onLogout;
    this.onTokenChanged = options.onTokenChanged;
  }

  public getAccessToken(): string | null {
    return this.accessToken;
  }

  public setAccessToken(token: string | null): void {
    this.accessToken = token;
    this.onTokenChanged?.(token);
  }

  public isAuthReady(): boolean {
    return this.authReady;
  }

  /**
   * Runs once per cold start to silently restore session via HttpOnly refresh cookie.
   */
  public bootstrapSession(): Promise<boolean> {
    if (this.bootstrapPromise) {
      return this.bootstrapPromise;
    }
    this.bootstrapPromise = this.refreshAccessToken()
      .catch(() => false)
      .finally(() => {
        this.authReady = true;
      });
    return this.bootstrapPromise;
  }

  public async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    return this.executeRequest<T>(path, init, false);
  }

  public logout(): void {
    this.setAccessToken(null);
    this.authReady = true;
    this.onLogout?.();
  }

  private resolveUrl(path: string): string {
    if (/^https?:\/\//i.test(path)) {
      return path;
    }
    const normalizedPath = path.startsWith('/') ? path : `/${path}`;
    return `${this.baseUrl}${normalizedPath}`;
  }

  private buildHeaders(initHeaders?: HeadersInit): Headers {
    const headers = new Headers(initHeaders);
    if (this.accessToken && !headers.has('Authorization')) {
      headers.set('Authorization', `Bearer ${this.accessToken}`);
    }
    return headers;
  }

  private invalidateSession(code: AuthInvalidationCode): void {
    this.setAccessToken(null);
    this.onSessionInvalidated?.(code);
  }

  private async executeRequest<T>(
    path: string,
    init: RequestInit,
    hasRetried: boolean
  ): Promise<T> {
    const headers = this.buildHeaders(init.headers);
    let response: Response;
    try {
      response = await this.fetchImpl(this.resolveUrl(path), {
        ...init,
        credentials: init.credentials ?? 'same-origin',
        headers,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Network request failed';
      throw new AuthSessionError(message, {
        status: 0,
        code: 'NETWORK_ERROR',
        retryable: true,
      });
    }

    const payload = await parseResponseBody(response);

    if (response.ok) {
      return payload as T;
    }

    const code = extractErrorCode(payload, response.status);
    const message = extractErrorMessage(
      payload,
      response.statusText || `Request failed with status ${response.status}`
    );

    if (response.status >= 500) {
      throw new AuthSessionError(message, {
        status: response.status,
        code,
        retryable: true,
        data: payload,
      });
    }

    if (response.status === 401 && code === 'TOKEN_EXPIRED') {
      if (hasRetried) {
        throw new AuthSessionError(message, {
          status: response.status,
          code,
          retryable: false,
          data: payload,
        });
      }

      const refreshed = await this.refreshAccessToken();
      if (refreshed) {
        const retryHeaders = new Headers(init.headers);
        retryHeaders.delete('Authorization');
        return this.executeRequest<T>(path, { ...init, headers: retryHeaders }, true);
      }

      throw new AuthSessionError(message, {
        status: response.status,
        code,
        retryable: false,
        data: payload,
      });
    }

    if (isInvalidatingCode(response.status, code)) {
      this.invalidateSession(code);
    }

    throw new AuthSessionError(message, {
      status: response.status,
      code,
      retryable: false,
      data: payload,
    });
  }

  /**
   * Single-Flight refresh so concurrent 401 TOKEN_EXPIRED responses share one network request.
   */
  public refreshAccessToken(): Promise<boolean> {
    if (this.inflightRefresh) {
      return this.inflightRefresh;
    }

    const refreshTask = (async (): Promise<boolean> => {
      const headers = new Headers();
      headers.set(CSRF_HEADER_NAME, CSRF_HEADER_VALUE);

      let response: Response;
      try {
        response = await this.fetchImpl(this.resolveUrl(this.refreshPath), {
          method: 'POST',
          credentials: 'same-origin',
          headers,
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Network refresh failed';
        throw new AuthSessionError(message, {
          status: 0,
          code: 'NETWORK_ERROR',
          retryable: true,
        });
      }

      const payload = await parseResponseBody(response);

      if (response.status >= 500) {
        throw new AuthSessionError(
          extractErrorMessage(payload, 'Refresh service unavailable'),
          {
            status: response.status,
            code: extractErrorCode(payload, response.status),
            retryable: true,
            data: payload,
          }
        );
      }

      if (!response.ok) {
        const code = extractErrorCode(payload, response.status);
        if (isInvalidatingCode(response.status, code)) {
          this.invalidateSession(code);
        }
        return false;
      }

      const nextToken = extractAccessToken(payload);
      if (!nextToken) {
        return false;
      }

      this.setAccessToken(nextToken);
      return true;
    })();

    this.inflightRefresh = refreshTask.finally(() => {
      this.inflightRefresh = null;
    });

    return this.inflightRefresh;
  }
}
