/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { ApiCaller } from '../helpers/api';
import { presignUpload } from './dataFactory';

export const DEFAULT_RECITE_AUDIO_DURATION_SEC = 3;
export const DEFAULT_WAV_SAMPLE_RATE = 8000;

const WAV_HEADER_BYTES = 44;
const WAV_CHANNELS = 1;
const WAV_BITS_PER_SAMPLE = 16;
const WAV_PCM_FORMAT = 1;

/**
 * Build a valid PCM 16-bit mono WAV buffer (44-byte RIFF/WAVE header + silent
 * PCM payload). `durationSec` may be fractional; frames are rounded to the
 * nearest sample at `sampleRate`.
 */
export function buildWavBuffer(
  durationSec: number = DEFAULT_RECITE_AUDIO_DURATION_SEC,
  sampleRate: number = DEFAULT_WAV_SAMPLE_RATE,
): Buffer {
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    throw new Error(`buildWavBuffer: durationSec must be a positive finite number, got ${durationSec}`);
  }
  if (!Number.isInteger(sampleRate) || sampleRate <= 0) {
    throw new Error(`buildWavBuffer: sampleRate must be a positive integer, got ${sampleRate}`);
  }

  const bytesPerSample = WAV_BITS_PER_SAMPLE / 8;
  const blockAlign = WAV_CHANNELS * bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const frameCount = Math.round(durationSec * sampleRate);
  const dataSize = frameCount * blockAlign;
  if (frameCount <= 0 || dataSize <= 0) {
    throw new Error(`buildWavBuffer: durationSec ${durationSec} yields no audio frames`);
  }

  const buffer = Buffer.alloc(WAV_HEADER_BYTES + dataSize);
  buffer.write('RIFF', 0, 'ascii');
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8, 'ascii');
  buffer.write('fmt ', 12, 'ascii');
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(WAV_PCM_FORMAT, 20);
  buffer.writeUInt16LE(WAV_CHANNELS, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(byteRate, 28);
  buffer.writeUInt16LE(blockAlign, 32);
  buffer.writeUInt16LE(WAV_BITS_PER_SAMPLE, 34);
  buffer.write('data', 36, 'ascii');
  buffer.writeUInt32LE(dataSize, 40);
  return buffer;
}

export interface UploadReciteAudioOptions {
  durationSec?: number;
  /** Content type declared to presign-upload (default `audio/wav`). */
  contentType?: string;
  /** Content-Type header sent on the PUT request (defaults to `contentType`). */
  mimeDeclared?: string;
}

export interface UploadReciteAudioResult {
  mediaKey: string;
  durationSec: number;
  bytes: number;
}

/**
 * Presign a RECITE_AUDIO upload with the real WAV buffer size, then PUT the
 * valid WAV bytes to the stub S3 upload URL. This satisfies the server-side
 * container-duration authority (magic bytes + parsed duration) for recite
 * grading flows.
 */
export async function uploadReciteAudio(
  api: ApiCaller,
  options: UploadReciteAudioOptions = {},
): Promise<UploadReciteAudioResult> {
  const durationSec = options.durationSec ?? DEFAULT_RECITE_AUDIO_DURATION_SEC;
  const contentType = options.contentType ?? 'audio/wav';
  const putContentType = options.mimeDeclared ?? contentType;
  const buffer = buildWavBuffer(durationSec);

  const presign = await presignUpload(api, {
    purpose: 'RECITE_AUDIO',
    content_type: contentType,
    size_bytes: buffer.length,
  });

  const response = await fetch(presign.upload_url, {
    method: 'PUT',
    headers: { 'Content-Type': putContentType },
    body: new Uint8Array(buffer),
  });
  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(
      `uploadReciteAudio: PUT failed with status ${response.status}: ${text}`,
    );
  }

  return {
    mediaKey: presign.media_key,
    durationSec,
    bytes: buffer.length,
  };
}
