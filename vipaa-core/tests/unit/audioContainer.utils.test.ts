/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError } from '@topeetop/shared-core';
import {
  detectAudioContainerFormat,
  inspectAudioContainer,
  parseAudioContainerDurationSec,
  type AudioContainerFormat,
} from '../../src/modules/grading/audioContainer.utils.js';

function asciiBytes(text: string): Uint8Array {
  return Uint8Array.from(Array.from(text, (char) => char.charCodeAt(0)));
}

function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const result = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}

function writeUint32LE(target: Uint8Array, offset: number, value: number): void {
  target[offset] = value & 0xff;
  target[offset + 1] = (value >>> 8) & 0xff;
  target[offset + 2] = (value >>> 16) & 0xff;
  target[offset + 3] = (value >>> 24) & 0xff;
}

function writeUint32BE(target: Uint8Array, offset: number, value: number): void {
  target[offset] = (value >>> 24) & 0xff;
  target[offset + 1] = (value >>> 16) & 0xff;
  target[offset + 2] = (value >>> 8) & 0xff;
  target[offset + 3] = value & 0xff;
}

function writeUint64LE(target: Uint8Array, offset: number, value: bigint): void {
  let remaining = value;
  for (let index = 0; index < 8; index += 1) {
    target[offset + index] = Number(remaining & 0xffn);
    remaining >>= 8n;
  }
}

function writeUint64BE(target: Uint8Array, offset: number, value: bigint): void {
  let remaining = value;
  for (let index = 7; index >= 0; index -= 1) {
    target[offset + index] = Number(remaining & 0xffn);
    remaining >>= 8n;
  }
}

function buildOggPage(options: {
  granule: bigint;
  payload: Uint8Array;
  headerType?: number;
  sequence?: number;
  serial?: number;
}): Uint8Array {
  const segments: number[] = [];
  let remaining = options.payload.length;
  while (remaining >= 255) {
    segments.push(255);
    remaining -= 255;
  }
  if (options.payload.length > 0 || segments.length > 0) {
    segments.push(remaining);
  }
  const page = new Uint8Array(27 + segments.length + options.payload.length);
  page.set(asciiBytes('OggS'), 0);
  page[4] = 0;
  page[5] = options.headerType ?? 0;
  writeUint64LE(page, 6, options.granule);
  writeUint32LE(page, 14, options.serial ?? 1);
  writeUint32LE(page, 18, options.sequence ?? 0);
  writeUint32LE(page, 22, 0);
  page[26] = segments.length;
  for (let index = 0; index < segments.length; index += 1) {
    page[27 + index] = segments[index]!;
  }
  page.set(options.payload, 27 + segments.length);
  return page;
}

function buildOggOpus(durationSec: number): Uint8Array {
  const opusHeadPayload = asciiBytes('OpusHead\u0001\u0002\u0000\u0000\u0080\u00bb\u0000\u0000\u0000\u0000\u0000');
  const firstPage = buildOggPage({
    granule: 0n,
    payload: opusHeadPayload,
    headerType: 2,
    sequence: 0,
  });
  const audioPage = buildOggPage({
    granule: BigInt(Math.round(durationSec * 48000)),
    payload: new Uint8Array([1, 2, 3, 4, 5, 6]),
    headerType: 0,
    sequence: 1,
  });
  const finalUnknownGranulePage = buildOggPage({
    granule: 0xffffffffffffffffn,
    payload: new Uint8Array([9, 9]),
    headerType: 4,
    sequence: 2,
  });
  return concatBytes(firstPage, audioPage, finalUnknownGranulePage);
}

function buildOggVorbis(sampleRate: number, durationSec: number): Uint8Array {
  const payload = new Uint8Array(30);
  payload[0] = 0x01;
  payload.set(asciiBytes('vorbis'), 1);
  payload[11] = 2;
  writeUint32LE(payload, 12, sampleRate);
  const page = buildOggPage({
    granule: BigInt(Math.round(durationSec * sampleRate)),
    payload,
    headerType: 2,
    sequence: 0,
  });
  return page;
}

function buildRiffChunk(id: string, payload: Uint8Array): Uint8Array {
  const paddedLength = payload.length + (payload.length % 2);
  const chunk = new Uint8Array(8 + paddedLength);
  chunk.set(asciiBytes(id), 0);
  writeUint32LE(chunk, 4, payload.length);
  chunk.set(payload, 8);
  return chunk;
}

function buildWav(options: {
  byteRate: number;
  dataSize: number;
  sampleRate?: number;
  extraOddChunk?: boolean;
}): Uint8Array {
  const fmtPayload = new Uint8Array(16);
  fmtPayload[0] = 1;
  fmtPayload[1] = 0;
  fmtPayload[2] = 1;
  fmtPayload[3] = 0;
  writeUint32LE(fmtPayload, 4, options.sampleRate ?? 16000);
  writeUint32LE(fmtPayload, 8, options.byteRate);
  fmtPayload[12] = 2;
  fmtPayload[13] = 0;
  fmtPayload[14] = 16;
  fmtPayload[15] = 0;

  const dataPayload = new Uint8Array(options.dataSize);
  const chunks = [buildRiffChunk('fmt ', fmtPayload)];
  if (options.extraOddChunk) {
    chunks.push(buildRiffChunk('JUNK', new Uint8Array([1, 2, 3])));
  }
  chunks.push(buildRiffChunk('data', dataPayload));
  const body = concatBytes(...chunks);
  const header = new Uint8Array(12);
  header.set(asciiBytes('RIFF'), 0);
  writeUint32LE(header, 4, 4 + body.length);
  header.set(asciiBytes('WAVE'), 8);
  return concatBytes(header, body);
}

function buildMp4Box(type: string, payload: Uint8Array): Uint8Array {
  const box = new Uint8Array(8 + payload.length);
  writeUint32BE(box, 0, box.length);
  box.set(asciiBytes(type), 4);
  box.set(payload, 8);
  return box;
}

function buildMvhdV0(timescale: number, duration: number): Uint8Array {
  const payload = new Uint8Array(20);
  writeUint32BE(payload, 12, timescale);
  writeUint32BE(payload, 16, duration);
  return buildMp4Box('mvhd', payload);
}

function buildMvhdV1(timescale: number, duration: bigint): Uint8Array {
  const payload = new Uint8Array(32);
  payload[0] = 1;
  writeUint32BE(payload, 20, timescale);
  writeUint64BE(payload, 24, duration);
  return buildMp4Box('mvhd', payload);
}

function buildMehdV0(duration: number): Uint8Array {
  const payload = new Uint8Array(8);
  writeUint32BE(payload, 4, duration);
  return buildMp4Box('mehd', payload);
}

function buildMehdV1(duration: bigint): Uint8Array {
  const payload = new Uint8Array(12);
  payload[0] = 1;
  writeUint64BE(payload, 4, duration);
  return buildMp4Box('mehd', payload);
}

function buildFtyp(): Uint8Array {
  return buildMp4Box('ftyp', asciiBytes('M4A \u0000\u0000\u0000\u0000M4A mp42isom'));
}

function buildTkhdV0(trackId: number): Uint8Array {
  const payload = new Uint8Array(16);
  writeUint32BE(payload, 12, trackId);
  return buildMp4Box('tkhd', payload);
}

function buildMdhdV0(timescale: number): Uint8Array {
  const payload = new Uint8Array(16);
  writeUint32BE(payload, 12, timescale);
  return buildMp4Box('mdhd', payload);
}

function writeFullBoxFlags(target: Uint8Array, offset: number, flags: number): void {
  target[offset] = 0;
  target[offset + 1] = (flags >>> 16) & 0xff;
  target[offset + 2] = (flags >>> 8) & 0xff;
  target[offset + 3] = flags & 0xff;
}

function buildTfhd(trackId: number, defaultSampleDuration?: number): Uint8Array {
  const hasDefault = defaultSampleDuration !== undefined;
  const payload = new Uint8Array(hasDefault ? 12 : 8);
  writeFullBoxFlags(payload, 0, hasDefault ? 0x000008 : 0);
  writeUint32BE(payload, 4, trackId);
  if (hasDefault) {
    writeUint32BE(payload, 8, defaultSampleDuration);
  }
  return buildMp4Box('tfhd', payload);
}

function buildTrun(options: {
  sampleCount: number;
  sampleDurations?: number[];
  dataOffset?: number;
}): Uint8Array {
  const hasDurations = options.sampleDurations !== undefined;
  const hasDataOffset = options.dataOffset !== undefined;
  let flags = 0;
  if (hasDataOffset) {
    flags |= 0x000001;
  }
  if (hasDurations) {
    flags |= 0x000100;
  }
  const durations = options.sampleDurations ?? [];
  const payload = new Uint8Array(
    8 + (hasDataOffset ? 4 : 0) + (hasDurations ? durations.length * 4 : 0),
  );
  writeFullBoxFlags(payload, 0, flags);
  writeUint32BE(payload, 4, options.sampleCount);
  let cursor = 8;
  if (hasDataOffset) {
    writeUint32BE(payload, cursor, options.dataOffset ?? 0);
    cursor += 4;
  }
  if (hasDurations) {
    for (const duration of durations) {
      writeUint32BE(payload, cursor, duration);
      cursor += 4;
    }
  }
  return buildMp4Box('trun', payload);
}

function buildMoof(trafBoxes: Uint8Array): Uint8Array {
  return buildMp4Box('moof', buildMp4Box('traf', trafBoxes));
}

function buildFragmentedMp4(options: {
  movieTimescale: number;
  trackId: number;
  trackTimescale: number;
  moofs: Uint8Array[];
}): Uint8Array {
  const trak = buildMp4Box(
    'trak',
    concatBytes(
      buildTkhdV0(options.trackId),
      buildMp4Box('mdia', buildMdhdV0(options.trackTimescale)),
    ),
  );
  const moov = buildMp4Box(
    'moov',
    concatBytes(buildMvhdV0(options.movieTimescale, 0), trak),
  );
  return concatBytes(buildFtyp(), moov, ...options.moofs);
}

function buildMp3Frame(
  header: readonly [number, number, number, number],
  frameLength: number,
): Uint8Array {
  const frame = new Uint8Array(frameLength);
  frame.set(header, 0);
  return frame;
}

function buildMp3(options: {
  frames: number;
  header?: readonly [number, number, number, number];
  frameLength?: number;
  id3v2?: boolean;
  id3v1?: boolean;
}): Uint8Array {
  const header = options.header ?? ([0xff, 0xfb, 0x94, 0x00] as const);
  const frameLength = options.frameLength ?? 384;
  const frame = buildMp3Frame(header, frameLength);
  const frames: Uint8Array[] = [];
  for (let index = 0; index < options.frames; index += 1) {
    frames.push(frame);
  }
  const parts: Uint8Array[] = [];
  if (options.id3v2) {
    const id3 = new Uint8Array(10 + 16);
    id3.set(asciiBytes('ID3'), 0);
    id3[3] = 3;
    id3[4] = 0;
    id3[5] = 0;
    id3[6] = 0;
    id3[7] = 0;
    id3[8] = 0;
    id3[9] = 16;
    parts.push(id3);
  }
  parts.push(...frames);
  if (options.id3v1) {
    const tag = new Uint8Array(128);
    tag.set(asciiBytes('TAG'), 0);
    parts.push(tag);
  }
  return concatBytes(...parts);
}

describe('audioContainer.utils', () => {
  describe('detectAudioContainerFormat', () => {
    it('detects formats by magic bytes only', () => {
      expect(detectAudioContainerFormat(buildOggOpus(1))).toBe('ogg');
      expect(detectAudioContainerFormat(concatBytes(buildFtyp(), new Uint8Array(8)))).toBe('mp4');
      expect(detectAudioContainerFormat(buildWav({ byteRate: 16000, dataSize: 16000 }))).toBe(
        'wav',
      );
      expect(detectAudioContainerFormat(asciiBytes('ID3\u0004\u0000\u0000\u0000\u0000\u0000\u0000'))).toBe(
        'mp3',
      );
      expect(detectAudioContainerFormat(new Uint8Array([0xff, 0xfb, 0x90, 0x00]))).toBe('mp3');
    });

    it('returns null for empty, short, or unknown buffers', () => {
      expect(detectAudioContainerFormat(new Uint8Array())).toBeNull();
      expect(detectAudioContainerFormat(new Uint8Array([0xff]))).toBeNull();
      expect(detectAudioContainerFormat(asciiBytes('RIFF\u0000\u0000\u0000\u0000AVI '))).toBeNull();
      expect(detectAudioContainerFormat(asciiBytes('not-an-audio-file'))).toBeNull();
    });
  });

  describe('ogg', () => {
    it('parses Opus pages using 48k granule rate and ignores unknown -1 granule pages', () => {
      const info = inspectAudioContainer(buildOggOpus(3));
      expect(info.format).toBe('ogg');
      expect(info.durationSec).toBeCloseTo(3, 5);
    });

    it('uses Vorbis identification sample rate when present', () => {
      const info = inspectAudioContainer(buildOggVorbis(44100, 2));
      expect(info.format).toBe('ogg');
      expect(info.durationSec).toBeCloseTo(2, 5);
    });

    it('falls back to 48k granule rate for unknown Ogg codecs', () => {
      const page = buildOggPage({
        granule: 96000n,
        payload: new Uint8Array([1, 2, 3]),
        headerType: 2,
      });
      expect(parseAudioContainerDurationSec(page, 'ogg')).toBeCloseTo(2, 5);
    });

    it('returns null for a truncated Ogg page', () => {
      const truncated = buildOggOpus(3).slice(0, 30);
      expect(parseAudioContainerDurationSec(truncated, 'ogg')).toBeNull();
      expect(() => inspectAudioContainer(truncated)).toThrow(ApiError);
    });
  });

  describe('wav', () => {
    it('computes duration from fmt byteRate and data chunk size, skipping odd chunks', () => {
      const bytes = buildWav({
        byteRate: 16000,
        dataSize: 48000,
        extraOddChunk: true,
      });
      const info = inspectAudioContainer(bytes);
      expect(info.format).toBe('wav');
      expect(info.durationSec).toBeCloseTo(3, 5);
    });

    it('handles 48k stereo byteRate', () => {
      const bytes = buildWav({ byteRate: 96000, dataSize: 144000, sampleRate: 48000 });
      expect(parseAudioContainerDurationSec(bytes, 'wav')).toBeCloseTo(1.5, 5);
    });

    it('returns null when data chunk is truncated', () => {
      const bytes = buildWav({ byteRate: 16000, dataSize: 48000 });
      const truncated = bytes.slice(0, bytes.length - 100);
      expect(parseAudioContainerDurationSec(truncated, 'wav')).toBeNull();
    });

    it('returns null when fmt chunk is missing', () => {
      const dataChunk = buildRiffChunk('data', new Uint8Array(100));
      const header = new Uint8Array(12);
      header.set(asciiBytes('RIFF'), 0);
      writeUint32LE(header, 4, 4 + dataChunk.length);
      header.set(asciiBytes('WAVE'), 8);
      const bytes = concatBytes(header, dataChunk);
      expect(parseAudioContainerDurationSec(bytes, 'wav')).toBeNull();
    });
  });

  describe('mp4', () => {
    it('parses mvhd version 0 duration', () => {
      const file = concatBytes(buildFtyp(), buildMp4Box('moov', buildMvhdV0(1000, 3500)));
      const info = inspectAudioContainer(file);
      expect(info.format).toBe('mp4');
      expect(info.durationSec).toBeCloseTo(3.5, 5);
    });

    it('parses mvhd version 1 duration with 64-bit values', () => {
      const file = concatBytes(
        buildFtyp(),
        buildMp4Box('moov', buildMvhdV1(48000, 96000n)),
      );
      expect(parseAudioContainerDurationSec(file, 'mp4')).toBeCloseTo(2, 5);
    });

    it('falls back to mvex/mehd fragment duration when mvhd duration is zero', () => {
      const moov = buildMp4Box(
        'moov',
        concatBytes(buildMvhdV0(1000, 0), buildMp4Box('mvex', buildMehdV0(2500))),
      );
      const file = concatBytes(buildFtyp(), moov);
      expect(parseAudioContainerDurationSec(file, 'mp4')).toBeCloseTo(2.5, 5);
    });

    it('parses mehd version 1 fragment duration', () => {
      const moov = buildMp4Box(
        'moov',
        concatBytes(buildMvhdV0(1000, 0), buildMp4Box('mvex', buildMehdV1(4000n))),
      );
      const file = concatBytes(buildFtyp(), moov);
      expect(parseAudioContainerDurationSec(file, 'mp4')).toBeCloseTo(4, 5);
    });

    it('accumulates fragmented moof/trun sample durations via tfhd default_sample_duration', () => {
      const moofOne = buildMoof(
        concatBytes(buildTfhd(1, 1000), buildTrun({ sampleCount: 2 })),
      );
      const moofTwo = buildMoof(
        concatBytes(buildTfhd(1, 1000), buildTrun({ sampleCount: 1 })),
      );
      const file = buildFragmentedMp4({
        movieTimescale: 1000,
        trackId: 1,
        trackTimescale: 1000,
        moofs: [moofOne, moofTwo],
      });
      expect(parseAudioContainerDurationSec(file, 'mp4')).toBeCloseTo(3, 5);
    });

    it('uses trun sample-duration entries and supports data_offset flag', () => {
      const moof = buildMoof(
        concatBytes(
          buildTfhd(1, 999),
          buildTrun({ sampleCount: 2, sampleDurations: [1500, 500], dataOffset: 128 }),
        ),
      );
      const file = buildFragmentedMp4({
        movieTimescale: 1000,
        trackId: 1,
        trackTimescale: 1000,
        moofs: [moof],
      });
      expect(parseAudioContainerDurationSec(file, 'mp4')).toBeCloseTo(2, 5);
    });

    it('uses mvhd timescale as fallback when tfhd track_ID has no mdhd match', () => {
      const moof = buildMoof(
        concatBytes(
          buildTfhd(7),
          buildTrun({ sampleCount: 2, sampleDurations: [1200, 300] }),
        ),
      );
      const file = buildFragmentedMp4({
        movieTimescale: 500,
        trackId: 1,
        trackTimescale: 1000,
        moofs: [moof],
      });
      expect(parseAudioContainerDurationSec(file, 'mp4')).toBeCloseTo(3, 5);
    });

    it('ignores truncated trun entries instead of throwing', () => {
      const malformedTrun = buildMp4Box(
        'trun',
        concatBytes(
          Uint8Array.from([0, 0, 1, 0, 0, 0, 0, 5]),
          new Uint8Array(4),
        ),
      );
      const moof = buildMoof(concatBytes(buildTfhd(1, 1000), malformedTrun));
      const file = buildFragmentedMp4({
        movieTimescale: 1000,
        trackId: 1,
        trackTimescale: 1000,
        moofs: [moof],
      });
      expect(parseAudioContainerDurationSec(file, 'mp4')).toBeNull();
    });

    it('never throws RangeError for malformed or truncated boxes', () => {
      const malformed = concatBytes(
        buildFtyp(),
        asciiBytes('\u0000\u0000\u0001\u0000moov\u0000\u0000\u0000\u0000\u0000\u0000\u0000\b'),
      );
      expect(parseAudioContainerDurationSec(malformed, 'mp4')).toBeNull();
      expect(() => inspectAudioContainer(malformed)).toThrow(ApiError);

      const truncatedLargeBox = concatBytes(
        buildFtyp(),
        new Uint8Array([0x00, 0x00, 0x00, 0x01, 0x6d, 0x6f, 0x6f, 0x76, 0xff]),
      );
      expect(parseAudioContainerDurationSec(truncatedLargeBox, 'mp4')).toBeNull();
    });
  });

  describe('mp3', () => {
    it('scans MPEG1 Layer III frames and sums samples/sampleRate', () => {
      const bytes = buildMp3({ frames: 125 });
      const info = inspectAudioContainer(bytes);
      expect(info.format).toBe('mp3');
      expect(info.durationSec).toBeCloseTo(3, 5);
    });

    it('skips leading ID3v2 and ignores trailing ID3v1 tags safely', () => {
      const bytes = buildMp3({ frames: 125, id3v2: true, id3v1: true });
      expect(parseAudioContainerDurationSec(bytes, 'mp3')).toBeCloseTo(3, 5);
    });

    it('supports MPEG2 Layer III 576-sample frames', () => {
      const bytes = buildMp3({
        frames: 100,
        header: [0xff, 0xf3, 0x84, 0x00],
        frameLength: 192,
      });
      expect(parseAudioContainerDurationSec(bytes, 'mp3')).toBeCloseTo(2.4, 5);
    });

    it('returns null for truncated frames or truncated ID3 headers', () => {
      const bytes = buildMp3({ frames: 2 });
      expect(parseAudioContainerDurationSec(bytes.slice(0, 100), 'mp3')).toBeNull();
      expect(parseAudioContainerDurationSec(asciiBytes('ID3'), 'mp3')).toBeNull();
      expect(parseAudioContainerDurationSec(asciiBytes('not mp3 data'), 'mp3')).toBeNull();
    });
  });

  describe('inspectAudioContainer', () => {
    it('throws ASR_UNSUPPORTED_AUDIO_FORMAT for unknown magic bytes', () => {
      let caught: unknown;
      try {
        inspectAudioContainer(asciiBytes('garbage-bytes'));
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(ApiError);
      expect(caught).toMatchObject({
        statusCode: 400,
        errorCode: 'ASR_UNSUPPORTED_AUDIO_FORMAT',
      });
    });

    it('throws ASR_DURATION_UNAVAILABLE when duration cannot be parsed', () => {
      const brokenWav = concatBytes(
        asciiBytes('RIFF'),
        new Uint8Array(4),
        asciiBytes('WAVE'),
      );
      let caught: unknown;
      try {
        inspectAudioContainer(brokenWav);
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(ApiError);
      expect(caught).toMatchObject({
        statusCode: 502,
        errorCode: 'ASR_DURATION_UNAVAILABLE',
      });
    });

    it('never leaks RangeError for arbitrary short buffers', () => {
      const formats: AudioContainerFormat[] = ['ogg', 'mp4', 'wav', 'mp3'];
      for (const format of formats) {
        for (const length of [0, 1, 2, 4, 8, 12, 16, 27]) {
          expect(() =>
            parseAudioContainerDurationSec(new Uint8Array(length), format),
          ).not.toThrow();
        }
      }
    });
  });
});
