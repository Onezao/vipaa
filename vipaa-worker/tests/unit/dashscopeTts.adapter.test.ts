/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { EventEmitter } from 'node:events';
import type { RawData } from 'ws';
import {
  DashScopeTtsSynthesizer,
  DEFAULT_DASHSCOPE_TTS_MODEL,
  DEFAULT_DASHSCOPE_TTS_VOICE,
  DEFAULT_DASHSCOPE_TTS_WS_URL,
  splitTextIntoTtsChunks,
  type WebSocketLike,
} from '../../src/adapters/dashscopeTts.adapter.js';

interface ParsedFrame {
  header: {
    task_id: string;
    streaming: string;
    action: string;
  };
  payload: Record<string, unknown>;
}

class MockWebSocket extends EventEmitter implements WebSocketLike {
  public readonly sentFrames: ParsedFrame[] = [];
  public closed = false;
  public terminated = false;

  send(data: string): void {
    this.sentFrames.push(JSON.parse(data) as ParsedFrame);
  }

  close(): void {
    this.closed = true;
    this.emit('close', 1000, Buffer.alloc(0));
  }

  terminate(): void {
    this.terminated = true;
    this.emit('close', 1006, Buffer.alloc(0));
  }

  emitJson(payload: unknown): void {
    this.emit('message', Buffer.from(JSON.stringify(payload), 'utf8'), false);
  }

  emitBinary(data: Buffer): void {
    this.emit('message', data as RawData, true);
  }
}

describe('dashscopeTts.adapter (WebSocket client-events)', () => {
  describe('splitTextIntoTtsChunks', () => {
    it('returns empty array for blank input', () => {
      expect(splitTextIntoTtsChunks('   \n\t  ')).toEqual([]);
    });

    it('splits long text on sentence boundaries and preserves punctuation', () => {
      const text =
        '第一句话。第二句话！第三句话？第四句话；\nFifth sentence. Sixth sentence!';
      const chunks = splitTextIntoTtsChunks(text, 16);

      expect(chunks.length).toBeGreaterThan(1);
      for (const chunk of chunks) {
        expect(chunk.length).toBeLessThanOrEqual(16);
      }
      expect(chunks[0]).toBe('第一句话。第二句话！第三句话？');
    });

    it('hard-splits an oversized single segment with no punctuation', () => {
      const oversized = 'a'.repeat(120);
      const chunks = splitTextIntoTtsChunks(oversized, 50);

      expect(chunks).toEqual(['a'.repeat(50), 'a'.repeat(50), 'a'.repeat(20)]);
    });
  });

  describe('DashScopeTtsSynthesizer', () => {
    it('executes full duplex client-events flow with multi-chunk continue-task and token cost calculation', async () => {
      const sockets: Array<{
        url: string;
        headers: Record<string, string>;
        socket: MockWebSocket;
      }> = [];

      const synthesizer = new DashScopeTtsSynthesizer({
        apiKey: 'secret-dashscope-key',
        maxChunkChars: 10,
        wsFactory: (url, options) => {
          const socket = new MockWebSocket();
          sockets.push({ url, headers: options.headers, socket });
          return socket;
        },
      });

      const promise = synthesizer.synthesize({
        text: '第一句很长啊。第二句也很长。',
        locale: 'zh-CN',
      });

      expect(sockets).toHaveLength(1);
      const { url, headers, socket } = sockets[0];
      expect(url).toBe(DEFAULT_DASHSCOPE_TTS_WS_URL);
      expect(headers).toEqual({
        Authorization: 'Bearer secret-dashscope-key',
      });

      socket.emit('open');
      expect(socket.sentFrames).toHaveLength(1);
      const runTaskFrame = socket.sentFrames[0];
      expect(runTaskFrame.header.action).toBe('run-task');
      expect(runTaskFrame.header.streaming).toBe('duplex');
      expect(runTaskFrame.payload).toEqual({
        task_group: 'audio',
        task: 'tts',
        function: 'SpeechSynthesizer',
        model: DEFAULT_DASHSCOPE_TTS_MODEL,
        parameters: {
          voice: DEFAULT_DASHSCOPE_TTS_VOICE,
          format: 'mp3',
          sample_rate: 24000,
        },
        input: {},
      });

      const taskId = runTaskFrame.header.task_id;
      socket.emitJson({ header: { task_id: taskId, event: 'task-started' } });

      expect(socket.sentFrames).toHaveLength(4);
      expect(socket.sentFrames[1]).toEqual({
        header: { task_id: taskId, streaming: 'duplex', action: 'continue-task' },
        payload: { input: { text: '第一句很长啊。' } },
      });
      expect(socket.sentFrames[2]).toEqual({
        header: { task_id: taskId, streaming: 'duplex', action: 'continue-task' },
        payload: { input: { text: '第二句也很长。' } },
      });
      expect(socket.sentFrames[3]).toEqual({
        header: { task_id: taskId, streaming: 'duplex', action: 'finish-task' },
        payload: { input: {} },
      });

      socket.emitBinary(Buffer.from('AUDIO_1_'));
      socket.emitJson({
        header: { task_id: taskId, event: 'result-generated' },
        payload: { usage: { input_tokens: 1000, output_tokens: 500 } },
      });
      socket.emitBinary(Buffer.from('AUDIO_2'));
      socket.emitJson({
        header: { task_id: taskId, event: 'task-finished' },
        payload: { usage: { input_tokens: 1000, output_tokens: 2000 } },
      });

      const result = await promise;
      expect(result.audioBuffer.toString('utf8')).toBe('AUDIO_1_AUDIO_2');
      expect(result.charCount).toBe(14);
      // (1000*150 + 2000*1200) / 1_000_000 = 2.55 -> rounded to 3 fen
      expect(result.estimatedCostFen).toBe(3);
      expect(socket.closed).toBe(true);
    });

    it('sends X-DashScope-WorkSpace header when workspaceId is provided', async () => {
      let capturedHeaders: Record<string, string> = {};
      const socket = new MockWebSocket();

      const synthesizer = new DashScopeTtsSynthesizer({
        apiKey: 'ws-key',
        workspaceId: 'ws-12345',
        wsFactory: (_url, options) => {
          capturedHeaders = options.headers;
          return socket;
        },
      });

      const promise = synthesizer.synthesize({
        text: 'Hello.',
        locale: 'en-US',
      });

      expect(capturedHeaders).toEqual({
        Authorization: 'Bearer ws-key',
        'X-DashScope-WorkSpace': 'ws-12345',
      });

      socket.emit('open');
      socket.emitJson({ header: { event: 'task-started' } });
      socket.emitBinary(Buffer.from('mp3'));
      socket.emitJson({ header: { event: 'task-finished' }, payload: {} });

      await promise;
    });

    it('falls back to char-based cost when usage omits tokens', async () => {
      const socket = new MockWebSocket();
      const synthesizer = new DashScopeTtsSynthesizer({
        apiKey: 'ws-key',
        wsFactory: () => socket,
      });

      const promise = synthesizer.synthesize({
        text: '你好，世界。',
        locale: 'zh-CN',
      });

      socket.emit('open');
      socket.emitJson({ header: { event: 'task-started' } });
      socket.emitBinary(Buffer.from('mp3-bytes'));
      socket.emitJson({
        header: { event: 'task-finished' },
        payload: { usage: { characters: 1000 } },
      });

      const result = await promise;
      expect(result.charCount).toBe(1000);
      // 1000 * 140 / 10_000 = 14 fen
      expect(result.estimatedCostFen).toBe(14);
    });

    it('throws TTS_INVALID_RESPONSE when task-finished arrives with empty audio', async () => {
      const socket = new MockWebSocket();
      const synthesizer = new DashScopeTtsSynthesizer({
        apiKey: 'ws-key',
        wsFactory: () => socket,
      });

      const promise = synthesizer.synthesize({
        text: 'Hello.',
        locale: 'en-US',
      });

      socket.emit('open');
      socket.emitJson({ header: { event: 'task-started' } });
      socket.emitJson({ header: { event: 'task-finished' }, payload: {} });

      await expect(promise).rejects.toMatchObject({
        errorCode: 'TTS_INVALID_RESPONSE',
      });
    });

    it('throws TTS_PROVIDER_ERROR without leaking apiKey on task-failed', async () => {
      const secretKey = 'sk-super-secret-value-12345';
      const socket = new MockWebSocket();
      const synthesizer = new DashScopeTtsSynthesizer({
        apiKey: secretKey,
        wsFactory: () => socket,
      });

      const promise = synthesizer.synthesize({
        text: 'Hello.',
        locale: 'en-US',
      });

      socket.emit('open');
      socket.emitJson({
        header: {
          event: 'task-failed',
          error_code: 'InvalidApiKey',
          error_message: `Bad key: ${secretKey}`,
        },
      });

      try {
        await promise;
        fail('Expected synthesize to throw');
      } catch (error) {
        const err = error as Error & { errorCode?: string };
        expect(err.errorCode).toBe('TTS_PROVIDER_ERROR');
        expect(err.message).not.toContain(secretKey);
        expect(socket.closed).toBe(true);
      }
    });

    it('terminates socket and throws TTS_TIMEOUT on timeout', async () => {
      const socket = new MockWebSocket();
      const synthesizer = new DashScopeTtsSynthesizer({
        apiKey: 'ws-key',
        timeoutMs: 20,
        wsFactory: () => socket,
      });

      const promise = synthesizer.synthesize({
        text: 'Hello.',
        locale: 'en-US',
      });

      await expect(promise).rejects.toMatchObject({
        errorCode: 'TTS_TIMEOUT',
      });
      expect(socket.terminated).toBe(true);
    });

    it('catches synchronous socket.send failure and throws TTS_PROVIDER_ERROR', async () => {
      const socket = new MockWebSocket();
      socket.send = () => {
        throw new Error('Socket is not open');
      };

      const synthesizer = new DashScopeTtsSynthesizer({
        apiKey: 'ws-key',
        wsFactory: () => socket,
      });

      const promise = synthesizer.synthesize({
        text: 'Hello.',
        locale: 'en-US',
      });

      socket.emit('open');

      await expect(promise).rejects.toMatchObject({
        errorCode: 'TTS_PROVIDER_ERROR',
      });
      expect(socket.closed).toBe(true);
    });

    it('throws TTS_CONFIG_ERROR when apiKey is blank', () => {
      expect(() => new DashScopeTtsSynthesizer({ apiKey: '   ' })).toThrow(
        /API key is required/,
      );
    });

    it('overrides model and voice per synthesis request when provided', async () => {
      const socket = new MockWebSocket();
      const synthesizer = new DashScopeTtsSynthesizer({
        apiKey: 'ws-key',
        model: 'default-model',
        voice: 'default-voice',
        wsFactory: () => socket,
      });

      const promise = synthesizer.synthesize({
        text: 'Hello.',
        locale: 'en-US',
        model: 'qwen-audio-3.1-tts-custom',
        voice: 'bella_v3.1',
      });

      socket.emit('open');
      expect(socket.sentFrames[0].payload).toMatchObject({
        model: 'qwen-audio-3.1-tts-custom',
        parameters: {
          voice: 'bella_v3.1',
          format: 'mp3',
          sample_rate: 24000,
        },
      });

      socket.emitJson({ header: { event: 'task-started' } });
      socket.emitBinary(Buffer.from('ok'));
      socket.emitJson({
        header: { event: 'task-finished' },
        payload: { usage: { characters: 6 } },
      });

      await expect(promise).resolves.toMatchObject({ charCount: 6 });
    });
  });
});
