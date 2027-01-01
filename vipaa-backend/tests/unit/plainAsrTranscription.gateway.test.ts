/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { AsrGateway } from '@topeetop/vipaa-core';
import { PlainAsrTranscriptionGateway } from '../../src/modules/grading/plainAsrTranscription.gateway.js';

describe('PlainAsrTranscriptionGateway', () => {
  it('wraps legacy ASR results into the unified transcription response with legacy usage', async () => {
    const transcribe = jest.fn().mockResolvedValue({
      transcript: '床前明月光',
      usageSeconds: 42,
      rawModelResponse: { output: { text: '床前明月光' } },
    });
    const legacyGateway: AsrGateway = { transcribe };
    const gateway = new PlainAsrTranscriptionGateway(legacyGateway);

    const result = await gateway.transcribe({
      audioUrl: 'https://media.example.com/audio.m4a',
      format: 'mp4',
      prompt: 'server prompt should not be sent to legacy ASR',
      language: 'zh',
    });

    expect(transcribe).toHaveBeenCalledTimes(1);
    expect(transcribe).toHaveBeenCalledWith({
      audioUrl: 'https://media.example.com/audio.m4a',
      language: 'zh',
    });
    expect(result).toEqual({
      transcript: '床前明月光',
      rawModelText: '床前明月光',
      inputTokens: 0,
      outputTokens: 0,
      usageSeconds: 42,
      rawModelResponse: { output: { text: '床前明月光' } },
    });
  });

  it('preserves missing rawModelResponse and forwards English language', async () => {
    const transcribe = jest.fn().mockResolvedValue({
      transcript: 'hello world',
      usageSeconds: 7.5,
    });
    const gateway = new PlainAsrTranscriptionGateway({ transcribe });

    const result = await gateway.transcribe({
      audioUrl: 'https://media.example.com/audio.ogg',
      format: 'ogg',
      prompt: 'ignored',
      language: 'en',
    });

    expect(transcribe).toHaveBeenCalledWith({
      audioUrl: 'https://media.example.com/audio.ogg',
      language: 'en',
    });
    expect(result.transcript).toBe('hello world');
    expect(result.rawModelText).toBe('hello world');
    expect(result.usageSeconds).toBe(7.5);
    expect(result.inputTokens).toBe(0);
    expect(result.outputTokens).toBe(0);
  });
});
