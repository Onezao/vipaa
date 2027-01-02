/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError } from '@topeetop/shared-core';
import {
  concatPureMp3Buffers,
  stripMp3Metadata,
  validateAndAnalyzeMp3,
} from '../../src/utils/mp3Frames.utils.js';

/**
 * Helper: build a real MPEG-1 Layer III (44100 Hz, stereo, no CRC) frame.
 * bitrateIndex: 9 -> 128 kbps (417 bytes), 11 -> 192 kbps (626 bytes)
 * Duration per frame = 1152 / 44100 ≈ 0.026122448979591838s
 */
function createMpeg1Layer3Frame(options?: {
  bitrateIndex?: number;
  mono?: boolean;
  fillByte?: number;
  vbrTag?: 'Xing' | 'Info';
}): Buffer {
  const bitrateIndex = options?.bitrateIndex ?? 9; // 128 kbps
  const bitrates = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0];
  const bitrateKbps = bitrates[bitrateIndex] ?? 128;
  const frameLength = Math.floor((144 * bitrateKbps * 1000) / 44100);
  const frame = Buffer.alloc(frameLength, options?.fillByte ?? 0x55);

  const channelMode = options?.mono ? 3 : 0;
  // Sync (11 bits) + MPEG1 (11) + Layer3 (01) + no CRC (1) => 0xFF 0xFB
  frame[0] = 0xff;
  frame[1] = 0xfb;
  // bitrateIndex (4) + sampleRateIndex 0=44100 (00) + padding 0 + private 0
  frame[2] = (bitrateIndex << 4) & 0xf0;
  // channelMode (2) + rest 0
  frame[3] = (channelMode << 6) & 0xc0;

  if (options?.vbrTag) {
    const sideInfoLen = options.mono ? 17 : 32;
    frame.write(options.vbrTag, 4 + sideInfoLen, 'ascii');
  }

  return frame;
}

/**
 * Helper: build a real MPEG-2 Layer III (24000 Hz, mono, 64 kbps) frame.
 * Matches native DashScope & Google TTS 24kHz mono MP3 output.
 * Frame length = floor((72 * 64000) / 24000) = 192 bytes.
 * Duration per frame = 576 / 24000 = 0.024s (exact).
 */
function createMpeg2Layer3_24kMonoFrame(options?: { vbrTag?: 'Xing' | 'Info' }): Buffer {
  const frameLength = 192;
  const frame = Buffer.alloc(frameLength, 0xaa);
  // Sync (11 bits) + MPEG2 (10) + Layer3 (01) + no CRC (1) => 0xFF 0xF3
  frame[0] = 0xff;
  frame[1] = 0xf3;
  // bitrateIndex 8 (64 kbps for MPEG2 Layer3) + sampleRateIndex 1 (24000Hz) + padding 0
  frame[2] = (8 << 4) | (1 << 2);
  // channelMode 3 (mono)
  frame[3] = 3 << 6;

  if (options?.vbrTag) {
    // MPEG2 mono side info = 9 bytes
    frame.write(options.vbrTag, 4 + 9, 'ascii');
  }

  return frame;
}

function createId3v2Tag(payloadSize: number): Buffer {
  const header = Buffer.alloc(10);
  header.write('ID3', 0, 'ascii');
  header[3] = 3; // ID3v2.3
  header[4] = 0;
  header[5] = 0; // no footer
  header[6] = (payloadSize >> 21) & 0x7f;
  header[7] = (payloadSize >> 14) & 0x7f;
  header[8] = (payloadSize >> 7) & 0x7f;
  header[9] = payloadSize & 0x7f;
  return Buffer.concat([header, Buffer.alloc(payloadSize, 0x20)]);
}

function createId3v1Tag(): Buffer {
  const tag = Buffer.alloc(128, 0x00);
  tag.write('TAG', 0, 'ascii');
  tag.write('Sample Title', 3, 'ascii');
  return tag;
}

describe('mp3Frames.utils', () => {
  it('strips ID3v2, ID3v1, and Xing/Info frames to extract pure MPEG audio frames', () => {
    const id3v2 = createId3v2Tag(32);
    const xingFrame = createMpeg1Layer3Frame({ vbrTag: 'Xing' });
    const audioFrame1 = createMpeg1Layer3Frame({ fillByte: 0x11 });
    const audioFrame2 = createMpeg1Layer3Frame({ fillByte: 0x22 });
    const id3v1 = createId3v1Tag();

    const wrapped = Buffer.concat([id3v2, xingFrame, audioFrame1, audioFrame2, id3v1]);
    const stripped = stripMp3Metadata(wrapped);

    expect(stripped.equals(Buffer.concat([audioFrame1, audioFrame2]))).toBe(true);
  });

  it('concatenates multi-segment MP3 buffers cleanly without ID3/Xing/Info pollution', () => {
    // 50 MPEG-2 24kHz frames = 50 * 0.024s = 1.20s per segment
    const seg1AudioFrames = Array.from({ length: 50 }, () => createMpeg2Layer3_24kMonoFrame());
    const seg2AudioFrames = Array.from({ length: 75 }, () => createMpeg2Layer3_24kMonoFrame());

    const seg1 = Buffer.concat([
      createId3v2Tag(24),
      createMpeg2Layer3_24kMonoFrame({ vbrTag: 'Xing' }),
      ...seg1AudioFrames,
      createId3v1Tag(),
    ]);
    const seg2 = Buffer.concat([
      createId3v2Tag(16),
      createMpeg2Layer3_24kMonoFrame({ vbrTag: 'Info' }),
      ...seg2AudioFrames,
      createId3v1Tag(),
    ]);

    const merged = concatPureMp3Buffers([seg1, seg2]);
    expect(merged.length).toBe((50 + 75) * 192);

    const analysis = validateAndAnalyzeMp3(merged);
    expect(analysis.frameCount).toBe(125);
    expect(analysis.sampleRate).toBe(24000);
    // 125 * (576 / 24000) = 3.00 seconds exact
    expect(analysis.durationSec).toBe(3);
    expect(analysis.pureAudioBytes).toBe(125 * 192);
  });

  it('accurately sums duration across mixed-bitrate VBR MPEG-1 Layer III frames', () => {
    // 20 frames @ 128kbps + 20 frames @ 192kbps = 40 frames
    // 40 * (1152 / 44100) = 1.0448979... -> 1.04s
    const frames = [
      ...Array.from({ length: 20 }, () => createMpeg1Layer3Frame({ bitrateIndex: 9 })),
      ...Array.from({ length: 20 }, () => createMpeg1Layer3Frame({ bitrateIndex: 11 })),
    ];
    const buffer = Buffer.concat([
      createId3v2Tag(40),
      createMpeg1Layer3Frame({ vbrTag: 'Info' }),
      ...frames,
      createId3v1Tag(),
    ]);

    const analysis = validateAndAnalyzeMp3(buffer);
    expect(analysis.frameCount).toBe(40);
    expect(analysis.sampleRate).toBe(44100);
    expect(analysis.durationSec).toBe(1.04);
    expect(analysis.totalBytes).toBe(buffer.length);
  });

  it('rejects empty, mock text, random bytes, metadata-only, and truncated MP3 buffers', () => {
    const invalidCases: Buffer[] = [
      Buffer.alloc(0),
      Buffer.from('short'),
      Buffer.from('MOCK_AUDIO_BYTES_NOT_REAL_MP3_CONTENT_1234567890'),
      Buffer.from(Array.from({ length: 256 }, (_, idx) => (idx * 37) % 250)),
      // ID3v2 only (no audio frames)
      createId3v2Tag(64),
      // Only a Xing info frame (zero real audio frames)
      Buffer.concat([createId3v2Tag(16), createMpeg1Layer3Frame({ vbrTag: 'Xing' })]),
      // Truncated audio frame
      createMpeg1Layer3Frame().subarray(0, 100),
    ];

    for (const badBuffer of invalidCases) {
      expect(() => validateAndAnalyzeMp3(badBuffer)).toThrow(ApiError);
      try {
        validateAndAnalyzeMp3(badBuffer);
      } catch (err) {
        expect(ApiError.isApiError(err)).toBe(true);
        if (ApiError.isApiError(err)) {
          expect(err.errorCode).toBe('INVALID_MP3_AUDIO');
        }
      }
    }

    expect(() => concatPureMp3Buffers([])).toThrow(ApiError);
  });
});
