/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { BACKEND_URL, INTERNAL_API_SECRET, WORKER_URL } from './env';
import { getLatestVerificationCode } from './db';

export interface ApiResponse<T> {
  status: number;
  body: T;
}

export interface RequestJsonOptions {
  token?: string | null;
  body?: unknown;
  headers?: Record<string, string>;
}

export interface WorkerRequestOptions {
  token?: string | null;
  body?: unknown;
  headers?: Record<string, string>;
}

export interface ApiCaller {
  request<T = unknown>(
    method: string,
    path: string,
    options?: Omit<RequestJsonOptions, 'token'>,
  ): Promise<ApiResponse<T>>;
  get<T = unknown>(
    path: string,
    options?: Omit<RequestJsonOptions, 'token' | 'body'>,
  ): Promise<ApiResponse<T>>;
  post<T = unknown>(
    path: string,
    body?: unknown,
    options?: Omit<RequestJsonOptions, 'token' | 'body'>,
  ): Promise<ApiResponse<T>>;
  patch<T = unknown>(
    path: string,
    body?: unknown,
    options?: Omit<RequestJsonOptions, 'token' | 'body'>,
  ): Promise<ApiResponse<T>>;
  put<T = unknown>(
    path: string,
    body?: unknown,
    options?: Omit<RequestJsonOptions, 'token' | 'body'>,
  ): Promise<ApiResponse<T>>;
  delete<T = unknown>(
    path: string,
    options?: Omit<RequestJsonOptions, 'token' | 'body'>,
  ): Promise<ApiResponse<T>>;
}

function hasHeader(headers: Record<string, string>, name: string): boolean {
  const target = name.toLowerCase();
  return Object.keys(headers).some((key) => key.toLowerCase() === target);
}

type FetchBody = string | URLSearchParams | FormData | Blob | ArrayBuffer;

function isBodyInit(value: unknown): value is FetchBody {
  if (typeof value === 'string') {
    return true;
  }
  if (typeof URLSearchParams !== 'undefined' && value instanceof URLSearchParams) {
    return true;
  }
  if (typeof FormData !== 'undefined' && value instanceof FormData) {
    return true;
  }
  if (typeof Blob !== 'undefined' && value instanceof Blob) {
    return true;
  }
  if (value instanceof ArrayBuffer) {
    return true;
  }
  return false;
}

function resolveUrl(baseUrl: string, path: string): string {
  if (/^https?:\/\//i.test(path)) {
    return path;
  }
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return `${baseUrl}${normalized}`;
}

/**
 * Low-level JSON request helper. Never throws on 4xx/5xx; always returns
 * `{ status, body }` so security specs can assert on error envelopes.
 */
export async function requestJson<T = unknown>(
  method: string,
  url: string,
  options: RequestJsonOptions = {},
): Promise<ApiResponse<T>> {
  const headers: Record<string, string> = { ...(options.headers ?? {}) };

  if (
    options.token !== undefined &&
    options.token !== null &&
    options.token.length > 0 &&
    !hasHeader(headers, 'authorization')
  ) {
    headers.Authorization = `Bearer ${options.token}`;
  }

  let body: FetchBody | undefined;
  if (options.body !== undefined) {
    if (isBodyInit(options.body)) {
      body = options.body;
    } else {
      body = JSON.stringify(options.body);
      if (!hasHeader(headers, 'content-type')) {
        headers['Content-Type'] = 'application/json';
      }
    }
  }

  const response = await fetch(url, { method, headers, body });
  const text = await response.text();

  let parsed: unknown;
  if (text.length === 0) {
    parsed = undefined;
  } else {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text;
    }
  }

  return { status: response.status, body: parsed as T };
}

export async function backendApi<T = unknown>(
  method: string,
  path: string,
  options: RequestJsonOptions = {},
): Promise<ApiResponse<T>> {
  return requestJson<T>(method, resolveUrl(BACKEND_URL, path), options);
}

export async function workerApi<T = unknown>(
  method: string,
  path: string,
  options: WorkerRequestOptions = {},
): Promise<ApiResponse<T>> {
  const headers: Record<string, string> = { ...(options.headers ?? {}) };
  if (
    options.token !== null &&
    !hasHeader(headers, 'x-task-relay-token') &&
    !hasHeader(headers, 'authorization')
  ) {
    headers['x-task-relay-token'] = options.token ?? INTERNAL_API_SECRET;
  }
  return requestJson<T>(method, resolveUrl(WORKER_URL, path), {
    body: options.body,
    headers,
  });
}

/**
 * Create a backend API caller bound to a fixed bearer token (or unauthenticated
 * when `token` is null). Task 2/3 specs pass this to dataFactory helpers.
 */
export function createBackendApiCaller(token: string | null): ApiCaller {
  const withToken = (
    options?: Omit<RequestJsonOptions, 'token'>,
  ): RequestJsonOptions => ({ ...(options ?? {}), token });

  return {
    request: <T = unknown>(
      method: string,
      path: string,
      options?: Omit<RequestJsonOptions, 'token'>,
    ): Promise<ApiResponse<T>> => backendApi<T>(method, path, withToken(options)),
    get: <T = unknown>(
      path: string,
      options?: Omit<RequestJsonOptions, 'token' | 'body'>,
    ): Promise<ApiResponse<T>> => backendApi<T>('GET', path, withToken(options)),
    post: <T = unknown>(
      path: string,
      body?: unknown,
      options?: Omit<RequestJsonOptions, 'token' | 'body'>,
    ): Promise<ApiResponse<T>> =>
      backendApi<T>('POST', path, { ...withToken(options), body }),
    patch: <T = unknown>(
      path: string,
      body?: unknown,
      options?: Omit<RequestJsonOptions, 'token' | 'body'>,
    ): Promise<ApiResponse<T>> =>
      backendApi<T>('PATCH', path, { ...withToken(options), body }),
    put: <T = unknown>(
      path: string,
      body?: unknown,
      options?: Omit<RequestJsonOptions, 'token' | 'body'>,
    ): Promise<ApiResponse<T>> =>
      backendApi<T>('PUT', path, { ...withToken(options), body }),
    delete: <T = unknown>(
      path: string,
      options?: Omit<RequestJsonOptions, 'token' | 'body'>,
    ): Promise<ApiResponse<T>> => backendApi<T>('DELETE', path, withToken(options)),
  };
}

export interface AuthErrorEnvelope {
  error?: {
    code?: string;
    message?: string;
    details?: unknown;
  };
}

export interface SendCodeResponseBody extends AuthErrorEnvelope {
  success?: boolean;
  message?: string;
}

export interface SignupResponseBody extends AuthErrorEnvelope {
  message?: string;
  user?: {
    userId: string;
    email?: string | null;
    phone?: string | null;
  };
}

export interface LoginResponseBody extends AuthErrorEnvelope {
  access_token?: string;
  refresh_token?: string;
  user?: {
    id?: string;
    email?: string | null;
    is_admin?: boolean;
    mustChangePassword?: boolean;
  };
}

export interface RefreshResponseBody extends AuthErrorEnvelope {
  access_token?: string;
  refresh_token?: string;
}

export interface RegisteredAccount {
  userId: string;
  phone: string;
  password: string;
  accessToken: string;
  refreshToken: string;
}

export async function sendSignupCode(
  phone: string,
): Promise<ApiResponse<SendCodeResponseBody>> {
  return backendApi<SendCodeResponseBody>('POST', '/api/auth/v1/send-code', {
    body: { receiver: phone, scenario: 'signup', channel: 'sms' },
  });
}

export async function signupWithCode(
  phone: string,
  password: string,
  code: string,
): Promise<ApiResponse<SignupResponseBody>> {
  return backendApi<SignupResponseBody>('POST', '/api/auth/v1/signup', {
    body: { phone, password, verificationCode: code },
  });
}

export async function loginWithPassword(
  phone: string,
  password: string,
): Promise<ApiResponse<LoginResponseBody>> {
  return backendApi<LoginResponseBody>('POST', '/api/auth/v1/token?grant_type=password', {
    body: { phone, password },
  });
}

export async function refreshWithToken(
  refreshToken: string,
): Promise<ApiResponse<RefreshResponseBody>> {
  return backendApi<RefreshResponseBody>(
    'POST',
    '/api/auth/v1/token?grant_type=refresh_token',
    { body: { refresh_token: refreshToken } },
  );
}

export async function registerAccount(
  phone: string,
  password: string,
): Promise<RegisteredAccount> {
  const sendRes = await sendSignupCode(phone);
  if (sendRes.status !== 200) {
    throw new Error(
      `registerAccount: send-code failed for ${phone} (status ${sendRes.status}): ${JSON.stringify(sendRes.body)}`,
    );
  }

  const code = await getLatestVerificationCode(phone, 'signup');
  const signupRes = await signupWithCode(phone, password, code);
  if (signupRes.status !== 201 || !signupRes.body.user?.userId) {
    throw new Error(
      `registerAccount: signup failed for ${phone} (status ${signupRes.status}): ${JSON.stringify(signupRes.body)}`,
    );
  }

  const loginRes = await loginWithPassword(phone, password);
  const accessToken = loginRes.body.access_token;
  const refreshToken = loginRes.body.refresh_token;
  if (loginRes.status !== 200 || !accessToken || !refreshToken) {
    throw new Error(
      `registerAccount: login failed for ${phone} (status ${loginRes.status}): ${JSON.stringify(loginRes.body)}`,
    );
  }

  return {
    userId: signupRes.body.user.userId,
    phone,
    password,
    accessToken,
    refreshToken,
  };
}
