/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiClientError, createApiClient } from '@/api/client';
import { AuthSessionClient, type FetchLike } from '@/api/authSession';

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json',
    },
  });
}

describe('ApiClient', () => {
  it('supports get, post, delete with query serialization and 204 responses', async () => {
    const calls: Array<{ url: string; method: string; body?: string; contentType: string | null }> = [];

    const fetchImpl: FetchLike = async (url, init) => {
      calls.push({
        url,
        method: init?.method ?? 'GET',
        body: typeof init?.body === 'string' ? init.body : undefined,
        contentType: new Headers(init?.headers).get('Content-Type'),
      });
      if (init?.method === 'DELETE') {
        return new Response(null, { status: 204 });
      }
      return jsonResponse({ success: true }, 200);
    };

    const sessionClient = new AuthSessionClient({ fetchImpl });
    const api = createApiClient({
      baseUrl: 'https://api.example.test',
      sessionClient,
      fetchImpl,
    });

    await api.get('/api/vipaa/v1/items', {
      query: { page: 2, filter: 'due', ignored: null, missing: undefined },
    });
    await api.post('/api/vipaa/v1/items', { title: 'Poem' });
    const deleted = await api.delete('/api/vipaa/v1/items/abc123');

    expect(deleted).toBeUndefined();
    expect(calls[0]).toEqual({
      url: 'https://api.example.test/api/vipaa/v1/items?page=2&filter=due',
      method: 'GET',
      body: undefined,
      contentType: null,
    });
    expect(calls[1]).toEqual({
      url: 'https://api.example.test/api/vipaa/v1/items',
      method: 'POST',
      body: JSON.stringify({ title: 'Poem' }),
      contentType: 'application/json',
    });
    expect(calls[2]?.method).toBe('DELETE');
  });

  it('maps non-2xx responses to ApiClientError with code, status, and message', async () => {
    const fetchImpl: FetchLike = async () =>
      jsonResponse(
        { error: { code: 'TASK_NOT_FOUND', message: 'Task does not exist' } },
        404
      );

    const sessionClient = new AuthSessionClient({ fetchImpl });
    const api = createApiClient({ sessionClient, fetchImpl });

    let caughtError: unknown;
    try {
      await api.get('/api/vipaa/v1/tasks/missing');
    } catch (error) {
      caughtError = error;
    }

    expect(caughtError).toBeInstanceOf(ApiClientError);
    const apiError = caughtError as ApiClientError;
    expect(apiError.status).toBe(404);
    expect(apiError.code).toBe('TASK_NOT_FOUND');
    expect(apiError.message).toBe('Task does not exist');
  });

  it('attaches Bearer token on custom fetchImpl and retries once after 401 refresh', async () => {
    const authHeaders: Array<string | null> = [];
    let refreshCalls = 0;

    const sessionFetch: FetchLike = async () => {
      refreshCalls += 1;
      return jsonResponse({ accessToken: 'tok_new' }, 200);
    };

    const customFetch: FetchLike = async (_url, init) => {
      const header = new Headers(init?.headers).get('Authorization');
      authHeaders.push(header);
      if (header === 'Bearer tok_old') {
        return jsonResponse({ code: 'TOKEN_EXPIRED', message: 'Expired' }, 401);
      }
      return jsonResponse({ data: 'ok' }, 200);
    };

    const sessionClient = new AuthSessionClient({ fetchImpl: sessionFetch });
    sessionClient.setAccessToken('tok_old');

    const api = createApiClient({ sessionClient, fetchImpl: customFetch });
    const result = await api.get<{ data: string }>('/api/vipaa/v1/me');

    expect(result).toEqual({ data: 'ok' });
    expect(refreshCalls).toBe(1);
    expect(authHeaders).toEqual(['Bearer tok_old', 'Bearer tok_new']);
  });
});
