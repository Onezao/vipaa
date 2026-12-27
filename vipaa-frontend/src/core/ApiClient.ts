/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import {
  AuthSessionError,
  type AuthSessionClient,
  type FetchLike,
} from './AuthSessionClient';

export type ApiQueryValue = string | number | boolean | null | undefined;

export interface RequestOptions extends Omit<RequestInit, 'body' | 'method' | 'headers'> {
  headers?: HeadersInit;
  body?: unknown;
  query?: Record<string, ApiQueryValue>;
}

export interface ApiClientOptions {
  baseUrl?: string;
  sessionClient: AuthSessionClient;
  fetchImpl?: FetchLike;
}

export interface ApiClient {
  request<T>(path: string, options?: RequestOptions & { method?: string }): Promise<T>;
  get<T>(path: string, options?: RequestOptions): Promise<T>;
  post<T>(path: string, body?: unknown, options?: RequestOptions): Promise<T>;
  patch<T>(path: string, body?: unknown, options?: RequestOptions): Promise<T>;
  put<T>(path: string, body?: unknown, options?: RequestOptions): Promise<T>;
  delete<T>(path: string, options?: RequestOptions): Promise<T>;
}

interface ServerErrorPayload {
  code?: unknown;
  message?: unknown;
  error?: {
    code?: unknown;
    message?: unknown;
  };
}

export class ApiClientError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(
    message: string,
    options: {
      status: number;
      code: string;
      details?: unknown;
    }
  ) {
    super(message);
    this.name = 'ApiClientError';
    this.status = options.status;
    this.code = options.code;
    this.details = options.details;
  }
}

function appendQuery(path: string, query?: Record<string, ApiQueryValue>): string {
  if (!query) {
    return path;
  }
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null) {
      continue;
    }
    params.append(key, String(value));
  }
  const serialized = params.toString();
  if (!serialized) {
    return path;
  }
  return path.includes('?') ? `${path}&${serialized}` : `${path}?${serialized}`;
}

function resolveFullUrl(baseUrl: string, path: string, query?: Record<string, ApiQueryValue>): string {
  const pathWithQuery = appendQuery(path, query);
  if (/^https?:\/\//i.test(pathWithQuery)) {
    return pathWithQuery;
  }
  const normalizedPath = pathWithQuery.startsWith('/') ? pathWithQuery : `/${pathWithQuery}`;
  return `${baseUrl}${normalizedPath}`;
}

function isBodyInit(value: unknown): value is BodyInit {
  if (typeof value === 'string') {
    return true;
  }
  if (typeof FormData !== 'undefined' && value instanceof FormData) {
    return true;
  }
  if (typeof URLSearchParams !== 'undefined' && value instanceof URLSearchParams) {
    return true;
  }
  if (typeof Blob !== 'undefined' && value instanceof Blob) {
    return true;
  }
  if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) {
    return true;
  }
  return false;
}

function prepareRequestInit(
  method: string,
  options: RequestOptions
): RequestInit {
  const headers = new Headers(options.headers);
  const { body: rawBody, query: _query, headers: _headers, ...rest } = options;

  let body: BodyInit | undefined;
  if (rawBody !== undefined) {
    if (isBodyInit(rawBody)) {
      body = rawBody;
    } else {
      body = JSON.stringify(rawBody);
      if (!headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }
    }
  }

  return {
    ...rest,
    method,
    headers,
    body,
  };
}

function extractErrorCode(payload: unknown, status: number): string {
  if (payload && typeof payload === 'object') {
    const record = payload as ServerErrorPayload;
    if (record.error && typeof record.error.code === 'string' && record.error.code.length > 0) {
      return record.error.code;
    }
    if (typeof record.code === 'string' && record.code.length > 0) {
      return record.code;
    }
  }
  return `HTTP_${status}`;
}

function extractErrorMessage(payload: unknown, status: number): string {
  if (payload && typeof payload === 'object') {
    const record = payload as ServerErrorPayload;
    if (record.error && typeof record.error.message === 'string' && record.error.message.length > 0) {
      return record.error.message;
    }
    if (typeof record.message === 'string' && record.message.length > 0) {
      return record.message;
    }
  }
  return `Request failed with status ${status}`;
}

async function parseJsonSafely(response: Response): Promise<unknown> {
  if (response.status === 204) {
    return undefined;
  }
  const text = await response.text().catch(() => '');
  if (!text) {
    return undefined;
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

export function createApiClient(options: ApiClientOptions): ApiClient {
  const baseUrl = (options.baseUrl ?? '').replace(/\/+$/, '');
  const { sessionClient, fetchImpl } = options;

  async function executeWithCustomFetch<T>(
    url: string,
    init: RequestInit,
    hasRetried: boolean
  ): Promise<T> {
    const headers = new Headers(init.headers);
    const accessToken = sessionClient.getAccessToken();
    if (accessToken && !headers.has('Authorization')) {
      headers.set('Authorization', `Bearer ${accessToken}`);
    }

    let response: Response;
    try {
      response = await (fetchImpl as FetchLike)(url, {
        ...init,
        credentials: init.credentials ?? 'same-origin',
        headers,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Network request failed';
      throw new ApiClientError(message, {
        status: 0,
        code: 'NETWORK_ERROR',
      });
    }

    if (response.status === 401 && !hasRetried) {
      const refreshed = await sessionClient.refreshAccessToken();
      if (refreshed) {
        const retryHeaders = new Headers(init.headers);
        retryHeaders.delete('Authorization');
        return executeWithCustomFetch<T>(url, { ...init, headers: retryHeaders }, true);
      }
    }

    if (response.status === 204) {
      return undefined as T;
    }

    const payload = await parseJsonSafely(response);
    if (!response.ok) {
      throw new ApiClientError(extractErrorMessage(payload, response.status), {
        status: response.status,
        code: extractErrorCode(payload, response.status),
        details: payload,
      });
    }

    return payload as T;
  }

  async function request<T>(
    path: string,
    requestOptions: RequestOptions & { method?: string } = {}
  ): Promise<T> {
    const { method = 'GET', query, ...rest } = requestOptions;
    const url = resolveFullUrl(baseUrl, path, query);
    const init = prepareRequestInit(method.toUpperCase(), rest);

    if (fetchImpl) {
      return executeWithCustomFetch<T>(url, init, false);
    }

    try {
      return await sessionClient.request<T>(url, init);
    } catch (error) {
      if (error instanceof ApiClientError) {
        throw error;
      }
      if (error instanceof AuthSessionError) {
        throw new ApiClientError(error.message, {
          status: error.status,
          code: error.code,
          details: error.data,
        });
      }
      const message = error instanceof Error ? error.message : 'Request failed';
      throw new ApiClientError(message, {
        status: 0,
        code: 'UNKNOWN_ERROR',
      });
    }
  }

  return {
    request,
    get<T>(path: string, requestOptions?: RequestOptions): Promise<T> {
      return request<T>(path, { ...requestOptions, method: 'GET' });
    },
    post<T>(path: string, body?: unknown, requestOptions?: RequestOptions): Promise<T> {
      return request<T>(path, { ...requestOptions, method: 'POST', body });
    },
    patch<T>(path: string, body?: unknown, requestOptions?: RequestOptions): Promise<T> {
      return request<T>(path, { ...requestOptions, method: 'PATCH', body });
    },
    put<T>(path: string, body?: unknown, requestOptions?: RequestOptions): Promise<T> {
      return request<T>(path, { ...requestOptions, method: 'PUT', body });
    },
    delete<T>(path: string, requestOptions?: RequestOptions): Promise<T> {
      return request<T>(path, { ...requestOptions, method: 'DELETE' });
    },
  };
}
