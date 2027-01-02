/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError } from '@topeetop/shared-core';

export interface Mp3AnalysisResult {
  frameCount: number;
  durationSec: number;
  sampleRate: number;
  totalBytes: number;
  pureAudioBytes: number;
}

interface ParsedMpegFrame {
  offset: number;
  frameLength: number;
  versionId: number;
  layerBits: number;
  bitrateKbps: number;
  sampleRate: number;
  samplesPerFrame: number;
  channelMode: number;
  isInfoFrame: boolean;
}

const MIN_MP3_BYTES = 24;

// Bitrate tables in kbps indexed by bitrateIndex (0..15)
const MPEG1_LAYER1_BITRATES = [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448, 0];
const MPEG1_LAYER2_BITRATES = [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384, 0];
const MPEG1_LAYER3_BITRATES = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0];
const MPEG2_LAYER1_BITRATES = [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256, 0];
const MPEG2_LAYER23_BITRATES = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0];

const SAMPLE_RATES: Record<number, readonly [number, number, number]> = {
  3: [44100, 48000, 32000], // MPEG Version 1
  2: [22050, 24000, 16000], // MPEG Version 2 (includes 24kHz TTS)
  0: [11025, 12000, 8000],  // MPEG Version 2.5
};

function getBitrateKbps(versionId: number, layerBits: number, bitrateIndex: number): number {
  if (bitrateIndex <= 0 || bitrateIndex >= 15) {
    return 0;
  }
  if (versionId === 3) {
    if (layerBits === 3) return MPEG1_LAYER1_BITRATES[bitrateIndex] ?? 0;
    if (layerBits === 2) return MPEG1_LAYER2_BITRATES[bitrateIndex] ?? 0;
    if (layerBits === 1) return MPEG1_LAYER3_BITRATES[bitrateIndex] ?? 0;
    return 0;
  }
  if (layerBits === 3) return MPEG2_LAYER1_BITRATES[bitrateIndex] ?? 0;
  if (layerBits === 2 || layerBits === 1) return MPEG2_LAYER23_BITRATES[bitrateIndex] ?? 0;
  return 0;
}

function getSamplesPerFrame(versionId: number, layerBits: number): number {
  if (layerBits === 3) return 384;
  if (layerBits === 2) return 1152;
  return versionId === 3 ? 1152 : 576;
}

function skipId3v2Headers(buffer: Buffer): number {
  let offset = 0;

  while (
    offset + 10 <= buffer.length &&
    buffer[offset] === 0x49 &&
    buffer[offset + 1] === 0x44 &&
    buffer[offset + 2] === 0x33
  ) {
    const versionMajor = buffer[offset + 3] ?? 0xff;
    const versionMinor = buffer[offset + 4] ?? 0xff;
    const flags = buffer[offset + 5] ?? 0;
    const s0 = buffer[offset + 6] ?? 0x80;
    const s1 = buffer[offset + 7] ?? 0x80;
    const s2 = buffer[offset + 8] ?? 0x80;
    const s3 = buffer[offset + 9] ?? 0x80;

    if (
      versionMajor === 0xff ||
      versionMinor === 0xff ||
      (s0 & 0x80) !== 0 ||
      (s1 & 0x80) !== 0 ||
      (s2 & 0x80) !== 0 ||
      (s3 & 0x80) !== 0
    ) {
      throw new ApiError('Malformed ID3v2 header in MP3 buffer', 422, 'INVALID_MP3_AUDIO');
    }

    const bodySize = (s0 << 21) | (s1 << 14) | (s2 << 7) | s3;
    const footerSize = (flags & 0x10) !== 0 ? 10 : 0;
    const nextOffset = offset + 10 + bodySize + footerSize;

    if (nextOffset > buffer.length) {
      throw new ApiError('Truncated ID3v2 header in MP3 buffer', 422, 'INVALID_MP3_AUDIO');
    }

    offset = nextOffset;
  }

  return offset;
}

function trimId3v1Footer(buffer: Buffer, startOffset: number): number {
  let endOffset = buffer.length;

  if (
    endOffset - startOffset >= 128 &&
    buffer[endOffset - 128] === 0x54 &&
    buffer[endOffset - 127] === 0x41 &&
    buffer[endOffset - 126] === 0x47
  ) {
    endOffset -= 128;

    if (
      endOffset - startOffset >= 227 &&
      buffer[endOffset - 227] === 0x54 &&
      buffer[endOffset - 226] === 0x41 &&
      buffer[endOffset - 225] === 0x47 &&
      buffer[endOffset - 224] === 0x2b
    ) {
      endOffset -= 227;
    }
  }

  return endOffset;
}

function isXingOrInfoFrame(
  buffer: Buffer,
  offset: number,
  frameLength: number,
  versionId: number,
  layerBits: number,
  channelMode: number,
): boolean {
  if (layerBits !== 1) {
    return false;
  }

  const sideInfoLen =
    versionId === 3 ? (channelMode === 3 ? 17 : 32) : channelMode === 3 ? 9 : 17;

  const xingOffset = offset + 4 + sideInfoLen;
  if (xingOffset + 4 <= offset + frameLength) {
    const tag = buffer.toString('ascii', xingOffset, xingOffset + 4);
    if (tag === 'Xing' || tag === 'Info') {
      return true;
    }
  }

  const vbriOffset = offset + 4 + 32;
  if (vbriOffset + 4 <= offset + frameLength) {
    const tag = buffer.toString('ascii', vbriOffset, vbriOffset + 4);
    if (tag === 'VBRI') {
      return true;
    }
  }

  return false;
}

function parseMpegFrameHeader(
  buffer: Buffer,
  offset: number,
  endOffset: number,
): ParsedMpegFrame | null {
  if (offset + 4 > endOffset) {
    return null;
  }

  const b0 = buffer[offset] ?? 0;
  const b1 = buffer[offset + 1] ?? 0;
  const b2 = buffer[offset + 2] ?? 0;
  const b3 = buffer[offset + 3] ?? 0;

  if (b0 !== 0xff || (b1 & 0xe0) !== 0xe0) {
    return null;
  }

  const versionId = (b1 >> 3) & 0x03;
  const layerBits = (b1 >> 1) & 0x03;
  const bitrateIndex = (b2 >> 4) & 0x0f;
  const sampleRateIndex = (b2 >> 2) & 0x03;
  const padding = (b2 >> 1) & 0x01;
  const channelMode = (b3 >> 6) & 0x03;

  if (versionId === 1 || layerBits === 0 || sampleRateIndex === 3) {
    return null;
  }

  const sampleRateTable = SAMPLE_RATES[versionId];
  const sampleRate = sampleRateTable?.[sampleRateIndex] ?? 0;
  const bitrateKbps = getBitrateKbps(versionId, layerBits, bitrateIndex);

  if (sampleRate === 0 || bitrateKbps === 0) {
    return null;
  }

  const samplesPerFrame = getSamplesPerFrame(versionId, layerBits);
  const frameLength =
    layerBits === 3
      ? (Math.floor((12 * bitrateKbps * 1000) / sampleRate) + padding) * 4
      : Math.floor(((samplesPerFrame / 8) * bitrateKbps * 1000) / sampleRate) + padding;

  if (frameLength < MIN_MP3_BYTES || offset + frameLength > endOffset) {
    return null;
  }

  const isInfoFrame = isXingOrInfoFrame(
    buffer,
    offset,
    frameLength,
    versionId,
    layerBits,
    channelMode,
  );

  return {
    offset,
    frameLength,
    versionId,
    layerBits,
    bitrateKbps,
    sampleRate,
    samplesPerFrame,
    channelMode,
    isInfoFrame,
  };
}

function parseAllAudioFrames(buffer: Buffer): ParsedMpegFrame[] {
  if (!Buffer.isBuffer(buffer) || buffer.length < MIN_MP3_BYTES) {
    throw new ApiError('MP3 audio buffer is empty or too short', 422, 'INVALID_MP3_AUDIO');
  }

  const startOffset = skipId3v2Headers(buffer);
  const endOffset = trimId3v1Footer(buffer, startOffset);

  if (endOffset - startOffset < MIN_MP3_BYTES) {
    throw new ApiError('MP3 buffer contains no audio payload after metadata stripping', 422, 'INVALID_MP3_AUDIO');
  }

  let offset = startOffset;
  while (offset < endOffset && buffer[offset] === 0x00) {
    offset += 1;
  }

  const audioFrames: ParsedMpegFrame[] = [];
  let parsedAnyFrame = false;

  while (offset < endOffset) {
    const frame = parseMpegFrameHeader(buffer, offset, endOffset);
    if (!frame) {
      // Allow trailing zero padding bytes after at least one valid MPEG frame
      let onlyZeroPaddingLeft = parsedAnyFrame;
      for (let idx = offset; idx < endOffset; idx += 1) {
        if (buffer[idx] !== 0x00) {
          onlyZeroPaddingLeft = false;
          break;
        }
      }
      if (onlyZeroPaddingLeft) {
        break;
      }

      throw new ApiError(
        `Invalid MPEG frame encountered at byte offset ${offset}`,
        422,
        'INVALID_MP3_AUDIO',
      );
    }

    parsedAnyFrame = true;
    if (!frame.isInfoFrame) {
      audioFrames.push(frame);
    }
    offset += frame.frameLength;
  }

  if (audioFrames.length === 0) {
    throw new ApiError('No valid MPEG audio frames found in MP3 buffer', 422, 'INVALID_MP3_AUDIO');
  }

  return audioFrames;
}

/**
 * Strips ID3v2 headers, ID3v1 footers, and Xing/Info/VBRI metadata frames from an MP3 buffer,
 * returning only pure contiguous MPEG audio frames.
 */
export function stripMp3Metadata(buffer: Buffer): Buffer {
  const frames = parseAllAudioFrames(buffer);
  const chunks = frames.map((frame) =>
    buffer.subarray(frame.offset, frame.offset + frame.frameLength),
  );
  return Buffer.concat(chunks);
}

/**
 * Strips non-audio headers/trailers/VBR info frames from each segment and concatenates
 * pure MPEG audio frames so playback duration and seeking stay accurate across iOS/Safari.
 */
export function concatPureMp3Buffers(buffers: Buffer[]): Buffer {
  if (!Array.isArray(buffers) || buffers.length === 0) {
    throw new ApiError('At least one MP3 buffer is required for concatenation', 422, 'INVALID_MP3_AUDIO');
  }

  const pureSegments = buffers.map((segment) => stripMp3Metadata(segment));
  return Buffer.concat(pureSegments);
}

/**
 * Validates an MP3 stream by traversing every MPEG audio frame and summing exact frame durations
 * (samplesPerFrame / sampleRate), rounded to 2 decimal places.
 */
export function validateAndAnalyzeMp3(buffer: Buffer): Mp3AnalysisResult {
  const audioFrames = parseAllAudioFrames(buffer);

  let rawDurationSec = 0;
  let pureAudioBytes = 0;

  for (const frame of audioFrames) {
    rawDurationSec += frame.samplesPerFrame / frame.sampleRate;
    pureAudioBytes += frame.frameLength;
  }

  const firstFrame = audioFrames[0];
  if (!firstFrame || pureAudioBytes < MIN_MP3_BYTES) {
    throw new ApiError('Validated MP3 audio payload is below minimum threshold', 422, 'INVALID_MP3_AUDIO');
  }

  return {
    frameCount: audioFrames.length,
    durationSec: Math.round(rawDurationSec * 100) / 100,
    sampleRate: firstFrame.sampleRate,
    totalBytes: buffer.length,
    pureAudioBytes,
  };
}
