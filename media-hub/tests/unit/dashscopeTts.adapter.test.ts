/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { EventEmitter } from 'node:events';
import { ApiError } from '@topeetop/shared-core';
import {
  DashScopeTtsAdapter,
  splitTextIntoTtsChunks,
  type WebSocketFactory,
  type WebSocketLike,
} from '../../src/adapters/dashscopeTts.adapter.js';
import { validateAndAnalyzeMp3 } from '../../src/utils/mp3Frames.utils.js';

function createMpeg2_24kFrame(options?: { fillByte?: number; vbrTag?: 'Xing' | 'Info' }): Buffer {
  const frame = Buffer.alloc(192, options?.fillByte ?? 0xaa);
  frame[0] = 0xff;
  frame[1] = 0xf3;
  frame[2] = (8 << 4) | (1 << 2);
  frame[3] = 3 << 6;
  if (options?.vbrTag) {
    frame.write(options.vbrTag, 4 + 9, 'ascii');
  }
  return frame;
}

function createId3v2Tag(payloadSize = 16): Buffer {
  const header = Buffer.alloc(10);
  header.write('ID3', 0, 'ascii');
  header[3] = 3;
  header[9] = payloadSize & 0x7f;
  return Buffer.concat([header, Buffer.alloc(payloadSize, 0x20)]);
}

function createId3v1Tag(): Buffer {
  const tag = Buffer.alloc(128, 0x00);
  tag.write('TAG', 0, 'ascii');
  return tag;
}

class FakeWebSocket extends EventEmitter implements WebSocketLike {
  readonly sentMessages: Record<string, unknown>[] = [];
  closed = false;
  terminated = false;

  send(data: string): void {
    this.sentMessages.push(JSON.parse(data) as Record<string, unknown>);
  }

  close(): void {
    this.closed = true;
  }

  terminate(): void {
    this.terminated = true;
  }
}

describe('DashScopeTtsAdapter', () => {
  it('splits long Chinese/English text along sentence-ending punctuation', () => {
    const chunks = splitTextIntoTtsChunks('床前明月光。疑是地上霜。举头望明月。低头思故乡。', 12);
    expect(chunks).toEqual(['床前明月光。疑是地上霜。', '举头望明月。低头思故乡。']);
  });

  it('synthesizes single chunk via duplex WebSocket and reports tokens, chars, and cost', async () => {
    const sockets: FakeWebSocket[] = [];
    const seenHeaders: Record<string, string>[] = [];

    const wsFactory: WebSocketFactory = (_url, options) => {
      seenHeaders.push(options.headers);
      const socket = new FakeWebSocket();
      sockets.push(socket);

      queueMicrotask(() => {
        socket.emit('open');
        const runTask = socket.sentMessages[0] as { header: { task_id: string } };
        socket.emit(
          'message',
          Buffer.from(JSON.stringify({ header: { task_id: runTask.header.task_id, event: 'task-started' } })),
          false,
        );

        const audioFrames = Buffer.concat([
          createMpeg2_24kFrame({ fillByte: 0x11 }),
          createMpeg2_24kFrame({ fillByte: 0x22 }),
        ]);
        socket.emit('message', audioFrames, true);
        socket.emit(
          'message',
          Buffer.from(
            JSON.stringify({
              header: { task_id: runTask.header.task_id, event: 'task-finished' },
              payload: { usage: { input_tokens: 45, output_tokens: 198, characters: 12 } },
            }),
          ),
          false,
        );
      });

      return socket;
    };

    const adapter = new DashScopeTtsAdapter({
      apiKey: 'sk-dashscope-test',
      workspaceId: 'ws-001',
      wsFactory,
    });

    const result = await adapter.synthesize({
      text: '床前明月光，疑是地上霜。',
      locale: 'zh-CN',
      voiceCode: 'ZH_FEMALE_STANDARD',
      providerModel: 'qwen-audio-3.1-tts-flash',
      providerVoice: 'longanhuan_v3.1',
    });

    expect(adapter.provider).toBe('DASHSCOPE');
    expect(seenHeaders[0]).toEqual({
      Authorization: 'Bearer sk-dashscope-test',
      'X-DashScope-WorkSpace': 'ws-001',
    });
    expect(result.inputTokens).toBe(45);
    expect(result.outputTokens).toBe(198);
    expect(result.charCount).toBe(12);
    expect(result.estimatedCostFen).toBeGreaterThanOrEqual(1);

    const analysis = validateAndAnalyzeMp3(result.audioBuffer);
    expect(analysis.frameCount).toBe(2);
    expect(analysis.sampleRate).toBe(24000);
    expect(sockets[0]?.sentMessages.map((m) => (m.header as { action: string }).action)).toEqual([
      'run-task',
      'continue-task',
      'finish-task',
    ]);
  });

  it('auto-chunks long text, strips per-segment ID3/Xing headers via concatPureMp3Buffers, and sums usage', async () => {
    let callIndex = 0;
    const segmentPayloads = [
      {
        buffer: Buffer.concat([
          createId3v2Tag(16),
          createMpeg2_24kFrame({ vbrTag: 'Xing' }),
          createMpeg2_24kFrame({ fillByte: 0x31 }),
          createMpeg2_24kFrame({ fillByte: 0x32 }),
          createId3v1Tag(),
        ]),
        inputTokens: 30,
        outputTokens: 120,
        characters: 12,
      },
      {
        buffer: Buffer.concat([
          createId3v2Tag(12),
          createMpeg2_24kFrame({ vbrTag: 'Info' }),
          createMpeg2_24kFrame({ fillByte: 0x41 }),
          createId3v1Tag(),
        ]),
        inputTokens: 25,
        outputTokens: 90,
        characters: 12,
      },
    ];

    const wsFactory: WebSocketFactory = () => {
      const idx = callIndex;
      callIndex += 1;
      const socket = new FakeWebSocket();
      const seg = segmentPayloads[idx]!;

      queueMicrotask(() => {
        socket.emit('open');
        const runTask = socket.sentMessages[0] as { header: { task_id: string } };
        socket.emit(
          'message',
          Buffer.from(JSON.stringify({ header: { task_id: runTask.header.task_id, event: 'task-started' } })),
          false,
        );
        socket.emit('message', seg.buffer, true);
        socket.emit(
          'message',
          Buffer.from(
            JSON.stringify({
              header: { task_id: runTask.header.task_id, event: 'task-finished' },
              payload: {
                usage: {
                  input_tokens: seg.inputTokens,
                  output_tokens: seg.outputTokens,
                  characters: seg.characters,
                },
              },
            }),
          ),
          false,
        );
      });

      return socket;
    };

    const adapter = new DashScopeTtsAdapter({
      apiKey: 'sk-dashscope-test',
      maxChunkChars: 12,
      wsFactory,
    });

    const result = await adapter.synthesize({
      text: '床前明月光。疑是地上霜。举头望明月。低头思故乡。',
      locale: 'zh-CN',
      voiceCode: 'ZH_FEMALE_STANDARD',
      providerModel: 'qwen-audio-3.1-tts-flash',
      providerVoice: 'longanhuan_v3.1',
    });

    expect(callIndex).toBe(2);
    expect(result.inputTokens).toBe(55);
    expect(result.outputTokens).toBe(210);
    expect(result.charCount).toBe(24);

    // Total pure frames = 2 + 1 = 3 frames (ID3v2, Xing, Info, ID3v1 all stripped)
    const analysis = validateAndAnalyzeMp3(result.audioBuffer);
    expect(analysis.frameCount).toBe(3);
    expect(result.audioBuffer.length).toBe(3 * 192);
  });

  it('throws ApiError on task-failed or empty audio stream', async () => {
    const failFactory: WebSocketFactory = () => {
      const socket = new FakeWebSocket();
      queueMicrotask(() => {
        socket.emit('open');
        socket.emit(
          'message',
          Buffer.from(
            JSON.stringify({
              header: { event: 'task-failed', error_code: 'InvalidParameter' },
            }),
          ),
          false,
        );
      });
      return socket;
    };

    const adapter = new DashScopeTtsAdapter({
      apiKey: 'sk-test',
      wsFactory: failFactory,
    });

    await expect(
      adapter.synthesize({
        text: '测试',
        locale: 'zh-CN',
        voiceCode: 'ZH_FEMALE_STANDARD',
        providerModel: 'qwen-audio-3.1-tts-flash',
        providerVoice: 'longanhuan_v3.1',
      }),
    ).rejects.toMatchObject({
      statusCode: 502,
      errorCode: 'TTS_PROVIDER_ERROR',
    });

    expect(() => new DashScopeTtsAdapter({ apiKey: '  ' })).toThrow(ApiError);
  });
});
