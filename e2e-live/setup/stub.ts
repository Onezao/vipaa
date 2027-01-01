/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import crypto from 'node:crypto';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import { WebSocketServer, type RawData, type WebSocket } from 'ws';
import type {
  CapturedHttpRequest,
  CapturedS3Request,
  CapturedTtsSession,
  StubRequests,
} from '../helpers/stub';

export const STUB_AI_PORT = 8090;
export const STUB_S3_PORT = 8091;
export const STUB_TTS_PORT = 8092;

const ASR_PATH = '/api/v1/services/aigc/multimodal-generation/generation';
const VISION_PATH = '/compatible-mode/v1/chat/completions';

// Browser media uploads PUT directly from the frontend origin to this stub S3.
// A non-safelisted Content-Type triggers a CORS preflight, so every S3 response
// carries `Access-Control-Allow-Origin` and OPTIONS is answered with 204.
const S3_CORS_ORIGIN: Readonly<Record<string, string>> = {
  'Access-Control-Allow-Origin': '*',
};

const S3_PREFLIGHT_HEADERS: Readonly<Record<string, string>> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'PUT, GET, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Max-Age': '600',
};

export interface StubAsrState {
  transcript: string;
  /** Legacy plain-ASR usage; only present when explicitly configured. */
  usageSeconds?: number;
  inputTokens: number;
  outputTokens: number;
  inputAudioTokens: number;
  extraFields?: Record<string, unknown>;
  rawText?: string;
  upstreamStatus?: number;
}

export type StubVisionState = Record<string, unknown>;

export interface StubTtsState {
  mode: 'ok' | 'fail';
  audioBytes: number;
  errorCode: string;
}

interface StubState {
  asr: StubAsrState;
  vision: StubVisionState;
  tts: StubTtsState;
}

interface StubCaptured {
  asr: CapturedHttpRequest[];
  vision: CapturedHttpRequest[];
  s3: CapturedS3Request[];
  tts: CapturedTtsSession[];
}

export interface StubHandle {
  close: () => Promise<void>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const DEFAULT_ASR_INPUT_TOKENS = 440;
const DEFAULT_ASR_OUTPUT_TOKENS = 110;
const DEFAULT_ASR_INPUT_AUDIO_TOKENS = 180;

function defaultAsrState(): StubAsrState {
  return {
    transcript: '',
    inputTokens: DEFAULT_ASR_INPUT_TOKENS,
    outputTokens: DEFAULT_ASR_OUTPUT_TOKENS,
    inputAudioTokens: DEFAULT_ASR_INPUT_AUDIO_TOKENS,
  };
}

/**
 * Validate a `/__e2e/control/asr` payload and build the next ASR state.
 * Each POST replaces the full ASR state (defaults applied for omitted fields),
 * so stale `rawText`/`extraFields`/`upstreamStatus` never leak between cases.
 */
function parseAsrControlPayload(body: unknown): StubAsrState | string {
  if (!isRecord(body)) {
    return 'asr payload must be a JSON object';
  }
  const next = defaultAsrState();

  if (body.transcript !== undefined) {
    if (typeof body.transcript !== 'string') {
      return 'transcript must be a string';
    }
    next.transcript = body.transcript;
  }
  if (body.usageSeconds !== undefined) {
    if (
      typeof body.usageSeconds !== 'number' ||
      !Number.isFinite(body.usageSeconds) ||
      body.usageSeconds < 0
    ) {
      return 'usageSeconds must be a non-negative finite number';
    }
    next.usageSeconds = body.usageSeconds;
  }

  const tokenFields: ReadonlyArray<{
    key: 'inputTokens' | 'outputTokens' | 'inputAudioTokens';
    fallback: number;
  }> = [
    { key: 'inputTokens', fallback: DEFAULT_ASR_INPUT_TOKENS },
    { key: 'outputTokens', fallback: DEFAULT_ASR_OUTPUT_TOKENS },
    { key: 'inputAudioTokens', fallback: DEFAULT_ASR_INPUT_AUDIO_TOKENS },
  ];
  for (const field of tokenFields) {
    const value = body[field.key];
    if (value === undefined) {
      next[field.key] = field.fallback;
      continue;
    }
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
      return `${field.key} must be a non-negative finite number`;
    }
    next[field.key] = value;
  }

  if (body.extraFields !== undefined) {
    if (!isRecord(body.extraFields)) {
      return 'extraFields must be a JSON object';
    }
    next.extraFields = body.extraFields;
  }
  if (body.rawText !== undefined) {
    if (typeof body.rawText !== 'string') {
      return 'rawText must be a string';
    }
    next.rawText = body.rawText;
  }
  if (body.upstreamStatus !== undefined) {
    if (
      typeof body.upstreamStatus !== 'number' ||
      !Number.isInteger(body.upstreamStatus) ||
      body.upstreamStatus < 400 ||
      body.upstreamStatus > 599
    ) {
      return 'upstreamStatus must be an integer HTTP error status (400-599)';
    }
    next.upstreamStatus = body.upstreamStatus;
  }

  return next;
}

function defaultVisionState(): StubVisionState {
  return { readable: true, items: [] };
}

function defaultTtsState(): StubTtsState {
  return { mode: 'ok', audioBytes: 2048, errorCode: 'InternalError' };
}

function createInitialState(): StubState {
  return {
    asr: defaultAsrState(),
    vision: defaultVisionState(),
    tts: defaultTtsState(),
  };
}

function createInitialCaptured(): StubCaptured {
  return { asr: [], vision: [], s3: [], tts: [] };
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function sendEmpty(res: ServerResponse, status: number, headers: Record<string, string> = {}): void {
  res.writeHead(status, headers);
  res.end();
}

async function readRawBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  const stream = req as AsyncIterable<Buffer | string>;
  for await (const chunk of stream) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk);
  }
  return Buffer.concat(chunks);
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const raw = await readRawBody(req);
  if (raw.length === 0) {
    return undefined;
  }
  const text = raw.toString('utf8');
  if (text.trim().length === 0) {
    return undefined;
  }
  return JSON.parse(text) as unknown;
}

function contentTypeForKey(key: string): string {
  const lower = key.toLowerCase();
  if (lower.endsWith('.mp3')) return 'audio/mpeg';
  if (lower.endsWith('.m4a') || lower.endsWith('.mp4')) return 'audio/mp4';
  if (lower.endsWith('.wav')) return 'audio/wav';
  if (lower.endsWith('.ogg')) return 'audio/ogg';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  return 'application/octet-stream';
}

function rawDataToString(data: RawData): string {
  if (typeof data === 'string') {
    return data;
  }
  if (Buffer.isBuffer(data)) {
    return data.toString('utf8');
  }
  if (Array.isArray(data)) {
    return Buffer.concat(data).toString('utf8');
  }
  return Buffer.from(data).toString('utf8');
}

function listen(server: http.Server, port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const onError = (error: Error): void => {
      server.off('listening', onListening);
      reject(error);
    };
    const onListening = (): void => {
      server.off('error', onError);
      resolve();
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, '127.0.0.1');
  });
}

function waitWsListening(wss: WebSocketServer): Promise<void> {
  return new Promise((resolve, reject) => {
    if (wss.address() !== null) {
      resolve();
      return;
    }
    const onError = (error: Error): void => {
      wss.off('listening', onListening);
      reject(error);
    };
    const onListening = (): void => {
      wss.off('error', onError);
      resolve();
    };
    wss.once('error', onError);
    wss.once('listening', onListening);
  });
}

export async function startStub(): Promise<StubHandle> {
  const state: StubState = createInitialState();
  const captured: StubCaptured = createInitialCaptured();
  const s3Objects = new Map<string, Buffer>();

  const resetAll = (): void => {
    captured.asr.length = 0;
    captured.vision.length = 0;
    captured.s3.length = 0;
    captured.tts.length = 0;
    state.asr = defaultAsrState();
    state.vision = defaultVisionState();
    state.tts = defaultTtsState();
  };

  // ---------------------------------------------------------------------------
  // Stub AI + control plane (8090)
  // ---------------------------------------------------------------------------
  const handleAiControl = async (
    req: IncomingMessage,
    res: ServerResponse,
    pathname: string,
  ): Promise<boolean> => {
    if (req.method === 'GET' && pathname === '/__e2e/requests') {
      const payload: StubRequests = {
        asr: captured.asr,
        vision: captured.vision,
        s3: captured.s3,
        tts: captured.tts,
      };
      sendJson(res, 200, payload);
      return true;
    }

    if (req.method === 'POST' && pathname === '/__e2e/control/reset') {
      await readRawBody(req);
      resetAll();
      sendJson(res, 200, { ok: true });
      return true;
    }

    if (req.method === 'POST' && pathname === '/__e2e/control/asr') {
      const body = await readJsonBody(req);
      const parsed = parseAsrControlPayload(body);
      if (typeof parsed === 'string') {
        sendJson(res, 400, { ok: false, error: parsed });
        return true;
      }
      state.asr = parsed;
      sendJson(res, 200, { ok: true });
      return true;
    }

    if (req.method === 'POST' && pathname === '/__e2e/control/vision') {
      const body = await readJsonBody(req);
      if (!isRecord(body)) {
        sendJson(res, 400, { ok: false, error: 'vision payload must be a JSON object' });
        return true;
      }
      state.vision = body;
      sendJson(res, 200, { ok: true });
      return true;
    }

    if (req.method === 'POST' && pathname === '/__e2e/control/tts') {
      const body = await readJsonBody(req);
      if (isRecord(body)) {
        if (body.mode === 'ok' || body.mode === 'fail') {
          state.tts.mode = body.mode;
        }
        if (typeof body.audioBytes === 'number' && Number.isFinite(body.audioBytes) && body.audioBytes >= 0) {
          state.tts.audioBytes = Math.floor(body.audioBytes);
        }
        if (typeof body.errorCode === 'string') {
          state.tts.errorCode = body.errorCode;
        }
      }
      sendJson(res, 200, { ok: true });
      return true;
    }

    return false;
  };

  const handleAiRequest = async (
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> => {
    const method = req.method ?? 'GET';
    const url = new URL(req.url ?? '/', `http://127.0.0.1:${STUB_AI_PORT}`);
    const pathname = url.pathname;

    if (method === 'GET' && pathname === '/health') {
      sendJson(res, 200, { status: 'ok' });
      return;
    }

    if (await handleAiControl(req, res, pathname)) {
      return;
    }

    if (method === 'POST' && pathname === ASR_PATH) {
      const body = await readJsonBody(req);
      captured.asr.push({ method, path: pathname, body });
      const asr = state.asr;
      if (asr.upstreamStatus !== undefined) {
        sendJson(res, asr.upstreamStatus, {
          code: 'StubError',
          message: 'stub upstream error',
        });
        return;
      }
      const contentText =
        asr.rawText !== undefined
          ? asr.rawText
          : JSON.stringify({
              ...(asr.extraFields ?? {}),
              transcription: asr.transcript,
            });
      const usage: Record<string, unknown> = {
        input_tokens: asr.inputTokens,
        output_tokens: asr.outputTokens,
        input_tokens_details: { audio_tokens: asr.inputAudioTokens },
      };
      if (asr.usageSeconds !== undefined) {
        usage.seconds = asr.usageSeconds;
      }
      sendJson(res, 200, {
        output: {
          choices: [
            {
              message: {
                content: [{ text: contentText }],
              },
            },
          ],
        },
        usage,
      });
      return;
    }

    if (method === 'POST' && pathname === VISION_PATH) {
      const body = await readJsonBody(req);
      captured.vision.push({ method, path: pathname, body });
      sendJson(res, 200, {
        choices: [
          {
            message: {
              content: JSON.stringify(state.vision),
            },
          },
        ],
        usage: { prompt_tokens: 10, completion_tokens: 10 },
      });
      return;
    }

    sendJson(res, 404, { error: { code: 'NOT_FOUND', message: `Unhandled stub AI path ${method} ${pathname}` } });
  };

  const aiServer = http.createServer((req, res) => {
    void handleAiRequest(req, res).catch((error: unknown) => {
      if (!res.headersSent) {
        sendJson(res, 500, {
          error: {
            code: 'STUB_ERROR',
            message: error instanceof Error ? error.message : String(error),
          },
        });
      } else {
        res.end();
      }
    });
  });

  // ---------------------------------------------------------------------------
  // Stub S3 (8091), path-style only
  // ---------------------------------------------------------------------------
  const handleS3Request = async (
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> => {
    const method = req.method ?? 'GET';

    if (method === 'OPTIONS') {
      sendEmpty(res, 204, { ...S3_PREFLIGHT_HEADERS });
      return;
    }

    const url = new URL(req.url ?? '/', `http://127.0.0.1:${STUB_S3_PORT}`);
    const pathname = url.pathname;
    const rawParts = pathname.split('/').filter((part) => part.length > 0);

    if (rawParts.length < 2) {
      sendEmpty(res, 404, { ...S3_CORS_ORIGIN });
      return;
    }

    const bucket = decodeURIComponent(rawParts[0]);
    const key = rawParts.slice(1).map((part) => decodeURIComponent(part)).join('/');
    const storageKey = `${bucket}/${key}`;

    if (method === 'PUT') {
      const body = await readRawBody(req);
      s3Objects.set(storageKey, body);
      const etag = crypto.createHash('md5').update(body).digest('hex');
      captured.s3.push({
        method: 'PUT',
        path: pathname,
        bucket,
        key,
        bytes: body.length,
      });
      sendEmpty(res, 200, { ...S3_CORS_ORIGIN, ETag: `"${etag}"`, 'Content-Length': '0' });
      return;
    }

    if (method === 'DELETE') {
      s3Objects.delete(storageKey);
      captured.s3.push({
        method: 'DELETE',
        path: pathname,
        bucket,
        key,
      });
      sendEmpty(res, 204, { ...S3_CORS_ORIGIN });
      return;
    }

    if (method === 'GET') {
      const object = s3Objects.get(storageKey);
      if (!object) {
        sendEmpty(res, 404, { ...S3_CORS_ORIGIN });
        return;
      }
      res.writeHead(200, {
        ...S3_CORS_ORIGIN,
        'Content-Type': contentTypeForKey(key),
        'Content-Length': String(object.length),
      });
      res.end(object);
      return;
    }

    sendEmpty(res, 404, { ...S3_CORS_ORIGIN });
  };

  const s3Server = http.createServer((req, res) => {
    void handleS3Request(req, res).catch(() => {
      if (!res.headersSent) {
        sendEmpty(res, 500, { ...S3_CORS_ORIGIN });
      } else {
        res.end();
      }
    });
  });

  // ---------------------------------------------------------------------------
  // Stub TTS WebSocket (8092)
  // ---------------------------------------------------------------------------
  const ttsWss = new WebSocketServer({ host: '127.0.0.1', port: STUB_TTS_PORT });

  ttsWss.on('connection', (socket: WebSocket) => {
    const session: CapturedTtsSession = {
      taskId: '',
      actions: [],
      texts: [],
      mode: state.tts.mode,
    };
    captured.tts.push(session);

    socket.on('message', (data: RawData, isBinary: boolean) => {
      if (isBinary) {
        return;
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(rawDataToString(data)) as unknown;
      } catch {
        return;
      }
      if (!isRecord(parsed) || !isRecord(parsed.header)) {
        return;
      }
      const header = parsed.header;
      const action = typeof header.action === 'string' ? header.action : '';
      if (typeof header.task_id === 'string' && header.task_id.length > 0) {
        session.taskId = header.task_id;
      }
      if (action.length > 0) {
        session.actions.push(action);
      }

      if (action === 'run-task') {
        socket.send(
          JSON.stringify({
            header: { task_id: session.taskId, event: 'task-started' },
          }),
        );
        return;
      }

      if (action === 'continue-task') {
        const payload = parsed.payload;
        if (isRecord(payload) && isRecord(payload.input) && typeof payload.input.text === 'string') {
          session.texts.push(payload.input.text);
        }
        return;
      }

      if (action === 'finish-task') {
        session.mode = state.tts.mode;
        if (state.tts.mode === 'fail') {
          socket.send(
            JSON.stringify({
              header: {
                task_id: session.taskId,
                event: 'task-failed',
                error_code: state.tts.errorCode,
              },
            }),
          );
          return;
        }

        const totalChars = session.texts.reduce((sum, text) => sum + text.length, 0);
        const usage = { input_tokens: 5, output_tokens: 5, characters: totalChars };
        socket.send(Buffer.alloc(state.tts.audioBytes, 0x1a));
        socket.send(
          JSON.stringify({
            header: { task_id: session.taskId, event: 'result-generated' },
            payload: { usage },
          }),
        );
        socket.send(
          JSON.stringify({
            header: { task_id: session.taskId, event: 'task-finished' },
            payload: { usage },
          }),
        );
      }
    });
  });

  await Promise.all([
    listen(aiServer, STUB_AI_PORT),
    listen(s3Server, STUB_S3_PORT),
    waitWsListening(ttsWss),
  ]);

  const closeServer = (server: http.Server): Promise<void> =>
    new Promise((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });

  return {
    close: async (): Promise<void> => {
      for (const client of ttsWss.clients) {
        client.terminate();
      }
      await Promise.all([
        closeServer(aiServer),
        closeServer(s3Server),
        new Promise<void>((resolve) => {
          ttsWss.close(() => resolve());
        }),
      ]);
    },
  };
}
