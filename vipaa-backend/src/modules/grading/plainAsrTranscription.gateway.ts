/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type {
  AsrGateway,
  VoiceTranscriptionGateway,
  VoiceTranscriptionRequest,
  VoiceTranscriptionResponse,
} from '@topeetop/vipaa-core';

/**
 * Rollback adapter (VOICE_RECITE_TRANSCRIBE_MODE=PLAIN_ASR): wraps the legacy
 * plain-ASR gateway into the unified VoiceTranscriptionGateway contract.
 * Prompt and container format are ignored by the legacy upstream; billing
 * uses legacy usageSeconds mode.
 */
export class PlainAsrTranscriptionGateway implements VoiceTranscriptionGateway {
  constructor(private readonly asrGateway: AsrGateway) {}

  async transcribe(
    request: VoiceTranscriptionRequest,
  ): Promise<VoiceTranscriptionResponse> {
    const result = await this.asrGateway.transcribe({
      audioUrl: request.audioUrl,
      language: request.language,
    });

    return {
      transcript: result.transcript,
      rawModelText: result.transcript,
      inputTokens: 0,
      outputTokens: 0,
      usageSeconds: result.usageSeconds,
      rawModelResponse: result.rawModelResponse,
    };
  }
}
