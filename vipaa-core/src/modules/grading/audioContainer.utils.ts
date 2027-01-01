/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError } from '@topeetop/shared-core';

export type AudioContainerFormat = 'ogg' | 'mp4' | 'wav' | 'mp3';

export interface AudioContainerInfo {
  format: AudioContainerFormat;
  durationSec: number;
}

const OGG_GRANULE_UNKNOWN = 0xffffffffffffffffn;
const OPUS_SAMPLE_RATE = 48000;
const VORBIS_HEADER_PREFIX = [0x01, 0x76, 0x6f, 0x72, 0x62, 0x69, 0x73] as const;

type Mp3Version = '1' | '2' | '2.5';

const MP3_BITRATE_TABLE: Readonly<Record<string, readonly number[]>> = {
  '1-1': [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448],
  '1-2': [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384],
  '1-3': [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  '2-1': [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256],
  '2-2': [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
  '2-3': [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
};

const MP3_SAMPLE_RATES: Readonly<Record<Mp3Version, readonly number[]>> = {
  '1': [44100, 48000, 32000],
  '2': [22050, 24000, 16000],
  '2.5': [11025, 12000, 8000],
};

const MP4_CONTAINER_BOXES = new Set<string>([
  'moov',
  'trak',
  'mdia',
  'minf',
  'stbl',
  'mvex',
  'moof',
  'traf',
]);

interface ParsedMp3Header {
  version: Mp3Version;
  layer: 1 | 2 | 3;
  bitrateKbps: number;
  sampleRate: number;
  padding: number;
  frameLength: number;
  samplesPerFrame: number;
}

interface Mp4DurationScan {
  timescale: number | null;
  movieDuration: number | null;
  fragmentDuration: number | null;
}

function isAscii(bytes: Uint8Array, offset: number, text: string): boolean {
  if (offset < 0 || offset + text.length > bytes.length) {
    return false;
  }
  for (let index = 0; index < text.length; index += 1) {
    if (bytes[offset + index] !== text.charCodeAt(index)) {
      return false;
    }
  }
  return true;
}

function readAscii(bytes: Uint8Array, offset: number, length: number): string | null {
  if (offset < 0 || offset + length > bytes.length) {
    return null;
  }
  let result = '';
  for (let index = 0; index < length; index += 1) {
    result += String.fromCharCode(bytes[offset + index]!);
  }
  return result;
}

function readUint32LE(bytes: Uint8Array, offset: number): number | null {
  if (offset < 0 || offset + 4 > bytes.length) {
    return null;
  }
  return (
    bytes[offset]! +
    bytes[offset + 1]! * 2 ** 8 +
    bytes[offset + 2]! * 2 ** 16 +
    bytes[offset + 3]! * 2 ** 24
  );
}

function readUint32BE(bytes: Uint8Array, offset: number): number | null {
  if (offset < 0 || offset + 4 > bytes.length) {
    return null;
  }
  return (
    bytes[offset]! * 2 ** 24 +
    bytes[offset + 1]! * 2 ** 16 +
    bytes[offset + 2]! * 2 ** 8 +
    bytes[offset + 3]!
  );
}

function readUint64LEBigInt(bytes: Uint8Array, offset: number): bigint | null {
  if (offset < 0 || offset + 8 > bytes.length) {
    return null;
  }
  let value = 0n;
  for (let index = 7; index >= 0; index -= 1) {
    value = (value << 8n) | BigInt(bytes[offset + index]!);
  }
  return value;
}

function readUint64BEBigInt(bytes: Uint8Array, offset: number): bigint | null {
  if (offset < 0 || offset + 8 > bytes.length) {
    return null;
  }
  let value = 0n;
  for (let index = 0; index < 8; index += 1) {
    value = (value << 8n) | BigInt(bytes[offset + index]!);
  }
  return value;
}

function bigIntToSafeNumber(value: bigint): number | null {
  if (value <= 0n || value > BigInt(Number.MAX_SAFE_INTEGER)) {
    return null;
  }
  return Number(value);
}

function findSequence(
  bytes: Uint8Array,
  from: number,
  to: number,
  pattern: string | readonly number[],
): number {
  const needle =
    typeof pattern === 'string'
      ? Array.from(pattern, (char) => char.charCodeAt(0))
      : pattern;
  const limit = Math.min(to, bytes.length);
  if (needle.length === 0 || limit - from < needle.length) {
    return -1;
  }
  for (let offset = from; offset <= limit - needle.length; offset += 1) {
    let matches = true;
    for (let index = 0; index < needle.length; index += 1) {
      if (bytes[offset + index] !== needle[index]) {
        matches = false;
        break;
      }
    }
    if (matches) {
      return offset;
    }
  }
  return -1;
}

export function detectAudioContainerFormat(bytes: Uint8Array): AudioContainerFormat | null {
  if (!(bytes instanceof Uint8Array)) {
    return null;
  }
  if (isAscii(bytes, 0, 'OggS')) {
    return 'ogg';
  }
  if (isAscii(bytes, 4, 'ftyp')) {
    return 'mp4';
  }
  if (isAscii(bytes, 0, 'RIFF') && isAscii(bytes, 8, 'WAVE')) {
    return 'wav';
  }
  if (isAscii(bytes, 0, 'ID3')) {
    return 'mp3';
  }
  if (
    bytes.length >= 2 &&
    bytes[0] === 0xff &&
    (bytes[1]! & 0xe0) === 0xe0
  ) {
    return 'mp3';
  }
  return null;
}

function parseOggDuration(bytes: Uint8Array): number | null {
  let offset = 0;
  let lastGranule: bigint | null = null;
  let pagesSeen = 0;
  let hasOpusHead = false;
  let vorbisSampleRate: number | null = null;

  while (offset + 27 <= bytes.length) {
    const captureOffset = findSequence(bytes, offset, bytes.length, 'OggS');
    if (captureOffset < 0 || captureOffset + 27 > bytes.length) {
      break;
    }
    const pageSegments = bytes[captureOffset + 26]!;
    const segmentTableStart = captureOffset + 27;
    const payloadStart = segmentTableStart + pageSegments;
    if (payloadStart > bytes.length) {
      break;
    }
    let payloadLength = 0;
    for (let index = 0; index < pageSegments; index += 1) {
      payloadLength += bytes[segmentTableStart + index]!;
    }
    const payloadEnd = payloadStart + payloadLength;
    if (payloadEnd > bytes.length) {
      break;
    }

    if (!hasOpusHead && findSequence(bytes, payloadStart, payloadEnd, 'OpusHead') >= 0) {
      hasOpusHead = true;
    }
    if (vorbisSampleRate === null) {
      const vorbisOffset = findSequence(
        bytes,
        payloadStart,
        payloadEnd,
        VORBIS_HEADER_PREFIX,
      );
      if (vorbisOffset >= 0 && vorbisOffset + 16 <= payloadEnd) {
        const sampleRate = readUint32LE(bytes, vorbisOffset + 12);
        if (sampleRate !== null && sampleRate > 0) {
          vorbisSampleRate = sampleRate;
        }
      }
    }

    const granule = readUint64LEBigInt(bytes, captureOffset + 6);
    if (granule !== null && granule > 0n && granule !== OGG_GRANULE_UNKNOWN) {
      lastGranule = granule;
    }

    pagesSeen += 1;
    offset = payloadEnd;
  }

  if (pagesSeen === 0 || lastGranule === null) {
    return null;
  }

  const granuleValue = bigIntToSafeNumber(lastGranule);
  if (granuleValue === null) {
    return null;
  }

  const sampleRate = hasOpusHead ? OPUS_SAMPLE_RATE : (vorbisSampleRate ?? OPUS_SAMPLE_RATE);
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) {
    return null;
  }
  const duration = granuleValue / sampleRate;
  return Number.isFinite(duration) && duration > 0 ? duration : null;
}

function parseWavDuration(bytes: Uint8Array): number | null {
  if (!isAscii(bytes, 0, 'RIFF') || !isAscii(bytes, 8, 'WAVE')) {
    return null;
  }

  let offset = 12;
  let byteRate: number | null = null;
  let dataSize: number | null = null;

  while (offset + 8 <= bytes.length) {
    const chunkId = readAscii(bytes, offset, 4);
    const chunkSize = readUint32LE(bytes, offset + 4);
    if (chunkId === null || chunkSize === null) {
      break;
    }
    const payloadStart = offset + 8;

    if (chunkId === 'fmt ') {
      if (chunkSize < 16 || payloadStart + 16 > bytes.length) {
        return null;
      }
      const parsedByteRate = readUint32LE(bytes, payloadStart + 8);
      if (parsedByteRate === null || parsedByteRate <= 0) {
        return null;
      }
      byteRate = parsedByteRate;
    } else if (chunkId === 'data') {
      if (chunkSize === 0xffffffff) {
        dataSize = bytes.length - payloadStart;
        break;
      }
      if (payloadStart + chunkSize > bytes.length) {
        return null;
      }
      dataSize = chunkSize;
    }

    if (chunkSize === 0xffffffff) {
      break;
    }
    const paddedSize = chunkSize + (chunkSize % 2);
    const nextOffset = payloadStart + paddedSize;
    if (nextOffset <= offset || nextOffset > bytes.length) {
      break;
    }
    offset = nextOffset;
  }

  if (byteRate === null || dataSize === null || byteRate <= 0 || dataSize <= 0) {
    return null;
  }
  const duration = dataSize / byteRate;
  return Number.isFinite(duration) && duration > 0 ? duration : null;
}

function readMvhd(
  bytes: Uint8Array,
  payloadStart: number,
  payloadEnd: number,
  scan: Mp4DurationScan,
): void {
  if (payloadStart + 4 > payloadEnd) {
    return;
  }
  const version = bytes[payloadStart]!;
  if (version === 1) {
    if (payloadStart + 32 > payloadEnd) {
      return;
    }
    const timescale = readUint32BE(bytes, payloadStart + 20);
    const duration = readUint64BEBigInt(bytes, payloadStart + 24);
    if (timescale === null || timescale <= 0 || duration === null) {
      return;
    }
    scan.timescale = timescale;
    scan.movieDuration = bigIntToSafeNumber(duration);
    return;
  }
  if (payloadStart + 20 > payloadEnd) {
    return;
  }
  const timescale = readUint32BE(bytes, payloadStart + 12);
  const duration = readUint32BE(bytes, payloadStart + 16);
  if (timescale === null || timescale <= 0 || duration === null) {
    return;
  }
  scan.timescale = timescale;
  scan.movieDuration = duration > 0 ? duration : null;
}

function readMehd(
  bytes: Uint8Array,
  payloadStart: number,
  payloadEnd: number,
  scan: Mp4DurationScan,
): void {
  if (payloadStart + 4 > payloadEnd) {
    return;
  }
  const version = bytes[payloadStart]!;
  if (version === 1) {
    if (payloadStart + 12 > payloadEnd) {
      return;
    }
    const duration = readUint64BEBigInt(bytes, payloadStart + 4);
    if (duration === null) {
      return;
    }
    scan.fragmentDuration = bigIntToSafeNumber(duration);
    return;
  }
  if (payloadStart + 8 > payloadEnd) {
    return;
  }
  const duration = readUint32BE(bytes, payloadStart + 4);
  if (duration === null) {
    return;
  }
  scan.fragmentDuration = duration > 0 ? duration : null;
}

function scanMp4Boxes(
  bytes: Uint8Array,
  start: number,
  end: number,
  scan: Mp4DurationScan,
  depth: number,
): void {
  if (depth > 8) {
    return;
  }
  let offset = start;
  while (offset + 8 <= end) {
    const rawSize = readUint32BE(bytes, offset);
    const boxType = readAscii(bytes, offset + 4, 4);
    if (rawSize === null || boxType === null) {
      return;
    }
    let size = rawSize;
    let headerSize = 8;
    if (rawSize === 1) {
      const largeSize = readUint64BEBigInt(bytes, offset + 8);
      if (largeSize === null) {
        return;
      }
      const largeSizeNumber = bigIntToSafeNumber(largeSize);
      if (largeSizeNumber === null) {
        return;
      }
      size = largeSizeNumber;
      headerSize = 16;
    } else if (rawSize === 0) {
      size = end - offset;
    }
    if (size < headerSize) {
      return;
    }
    const boxEnd = offset + size;
    if (boxEnd > end || boxEnd <= offset) {
      return;
    }
    const payloadStart = offset + headerSize;
    if (boxType === 'mvhd') {
      readMvhd(bytes, payloadStart, boxEnd, scan);
    } else if (boxType === 'mehd') {
      readMehd(bytes, payloadStart, boxEnd, scan);
    } else if (MP4_CONTAINER_BOXES.has(boxType)) {
      scanMp4Boxes(bytes, payloadStart, boxEnd, scan, depth + 1);
    }
    offset = boxEnd;
  }
}

interface Mp4BoxView {
  type: string;
  payloadStart: number;
  payloadEnd: number;
}

function forEachMp4Box(
  bytes: Uint8Array,
  start: number,
  end: number,
  visitor: (box: Mp4BoxView) => void,
): void {
  let offset = start;
  let guard = 0;
  while (offset + 8 <= end && guard < 100_000) {
    guard += 1;
    const rawSize = readUint32BE(bytes, offset);
    const boxType = readAscii(bytes, offset + 4, 4);
    if (rawSize === null || boxType === null) {
      return;
    }
    let size = rawSize;
    let headerSize = 8;
    if (rawSize === 1) {
      const largeSize = readUint64BEBigInt(bytes, offset + 8);
      const largeSizeNumber = largeSize !== null ? bigIntToSafeNumber(largeSize) : null;
      if (largeSizeNumber === null) {
        return;
      }
      size = largeSizeNumber;
      headerSize = 16;
    } else if (rawSize === 0) {
      size = end - offset;
    }
    if (size < headerSize) {
      return;
    }
    const boxEnd = offset + size;
    if (boxEnd > end || boxEnd <= offset) {
      return;
    }
    visitor({ type: boxType, payloadStart: offset + headerSize, payloadEnd: boxEnd });
    offset = boxEnd;
  }
}

function readMp4FullBoxFlags(
  bytes: Uint8Array,
  payloadStart: number,
  payloadEnd: number,
): number | null {
  if (payloadStart + 4 > payloadEnd) {
    return null;
  }
  return (
    (bytes[payloadStart + 1]! << 16) |
    (bytes[payloadStart + 2]! << 8) |
    bytes[payloadStart + 3]!
  );
}

function readTkhdTrackId(
  bytes: Uint8Array,
  payloadStart: number,
  payloadEnd: number,
): number | null {
  if (payloadStart + 4 > payloadEnd) {
    return null;
  }
  const version = bytes[payloadStart]!;
  if (version === 1) {
    if (payloadStart + 24 > payloadEnd) {
      return null;
    }
    return readUint32BE(bytes, payloadStart + 20);
  }
  if (payloadStart + 16 > payloadEnd) {
    return null;
  }
  return readUint32BE(bytes, payloadStart + 12);
}

function readMdhdTimescale(
  bytes: Uint8Array,
  payloadStart: number,
  payloadEnd: number,
): number | null {
  if (payloadStart + 4 > payloadEnd) {
    return null;
  }
  const version = bytes[payloadStart]!;
  if (version === 1) {
    if (payloadStart + 24 > payloadEnd) {
      return null;
    }
    const timescale = readUint32BE(bytes, payloadStart + 20);
    return timescale !== null && timescale > 0 ? timescale : null;
  }
  if (payloadStart + 16 > payloadEnd) {
    return null;
  }
  const timescale = readUint32BE(bytes, payloadStart + 12);
  return timescale !== null && timescale > 0 ? timescale : null;
}

function parseMp4TrackTimescales(bytes: Uint8Array): Map<number, number> {
  const timescales = new Map<number, number>();
  forEachMp4Box(bytes, 0, bytes.length, (topBox) => {
    if (topBox.type !== 'moov') {
      return;
    }
    forEachMp4Box(bytes, topBox.payloadStart, topBox.payloadEnd, (moovChild) => {
      if (moovChild.type !== 'trak') {
        return;
      }
      let trackId: number | null = null;
      let timescale: number | null = null;
      forEachMp4Box(
        bytes,
        moovChild.payloadStart,
        moovChild.payloadEnd,
        (trakChild) => {
          if (trakChild.type === 'tkhd') {
            const parsedTrackId = readTkhdTrackId(
              bytes,
              trakChild.payloadStart,
              trakChild.payloadEnd,
            );
            if (parsedTrackId !== null) {
              trackId = parsedTrackId;
            }
          } else if (trakChild.type === 'mdia') {
            forEachMp4Box(
              bytes,
              trakChild.payloadStart,
              trakChild.payloadEnd,
              (mdiaChild) => {
                if (mdiaChild.type === 'mdhd') {
                  const parsedTimescale = readMdhdTimescale(
                    bytes,
                    mdiaChild.payloadStart,
                    mdiaChild.payloadEnd,
                  );
                  if (parsedTimescale !== null) {
                    timescale = parsedTimescale;
                  }
                }
              },
            );
          }
        },
      );
      if (trackId !== null && timescale !== null && timescale > 0) {
        timescales.set(trackId, timescale);
      }
    });
  });
  return timescales;
}

interface Mp4TfhdInfo {
  trackId: number | null;
  defaultSampleDuration: number;
}

function readMp4Tfhd(
  bytes: Uint8Array,
  payloadStart: number,
  payloadEnd: number,
): Mp4TfhdInfo {
  const flags = readMp4FullBoxFlags(bytes, payloadStart, payloadEnd);
  if (flags === null || payloadStart + 8 > payloadEnd) {
    return { trackId: null, defaultSampleDuration: 0 };
  }
  const trackId = readUint32BE(bytes, payloadStart + 4);
  let cursor = payloadStart + 8;
  if ((flags & 0x000001) !== 0) {
    cursor += 8;
  }
  if ((flags & 0x000002) !== 0) {
    cursor += 4;
  }
  let defaultSampleDuration = 0;
  if ((flags & 0x000008) !== 0) {
    if (cursor + 4 <= payloadEnd) {
      const parsedDuration = readUint32BE(bytes, cursor);
      if (parsedDuration !== null) {
        defaultSampleDuration = parsedDuration;
      }
    }
    cursor += 4;
  }
  if ((flags & 0x000010) !== 0) {
    cursor += 4;
  }
  if ((flags & 0x000020) !== 0) {
    cursor += 4;
  }
  return { trackId, defaultSampleDuration };
}

function parseMp4TrunDurationUnits(
  bytes: Uint8Array,
  payloadStart: number,
  payloadEnd: number,
  defaultSampleDuration: number,
): number | null {
  const flags = readMp4FullBoxFlags(bytes, payloadStart, payloadEnd);
  if (flags === null || payloadStart + 8 > payloadEnd) {
    return null;
  }
  const sampleCount = readUint32BE(bytes, payloadStart + 4);
  if (sampleCount === null) {
    return null;
  }
  let cursor = payloadStart + 8;
  if ((flags & 0x000001) !== 0) {
    cursor += 4;
  }
  if ((flags & 0x000004) !== 0) {
    cursor += 4;
  }
  if (cursor > payloadEnd) {
    return null;
  }

  const durationPresent = (flags & 0x000100) !== 0;
  if (!durationPresent) {
    return defaultSampleDuration > 0 ? sampleCount * defaultSampleDuration : 0;
  }

  const sizePresent = (flags & 0x000200) !== 0;
  const sampleFlagsPresent = (flags & 0x000400) !== 0;
  const compositionOffsetPresent = (flags & 0x000800) !== 0;
  const entrySize =
    4 + (sizePresent ? 4 : 0) + (sampleFlagsPresent ? 4 : 0) + (compositionOffsetPresent ? 4 : 0);
  if (sampleCount > 0) {
    const totalEntryBytes = sampleCount * entrySize;
    if (!Number.isSafeInteger(totalEntryBytes) || cursor + totalEntryBytes > payloadEnd) {
      return null;
    }
  }

  let durationUnits = 0;
  for (let index = 0; index < sampleCount; index += 1) {
    const duration = readUint32BE(bytes, cursor);
    if (duration === null) {
      return null;
    }
    durationUnits += duration;
    cursor += entrySize;
  }
  return durationUnits;
}

function parseMp4FragmentDurationSec(
  bytes: Uint8Array,
  trackTimescales: Map<number, number>,
  fallbackTimescale: number | null,
): number | null {
  let totalSeconds = 0;
  forEachMp4Box(bytes, 0, bytes.length, (topBox) => {
    if (topBox.type !== 'moof') {
      return;
    }
    forEachMp4Box(bytes, topBox.payloadStart, topBox.payloadEnd, (moofChild) => {
      if (moofChild.type !== 'traf') {
        return;
      }
      let tfhd: Mp4TfhdInfo = { trackId: null, defaultSampleDuration: 0 };
      forEachMp4Box(
        bytes,
        moofChild.payloadStart,
        moofChild.payloadEnd,
        (trafChild) => {
          if (trafChild.type === 'tfhd') {
            tfhd = readMp4Tfhd(bytes, trafChild.payloadStart, trafChild.payloadEnd);
          }
        },
      );

      let durationUnits = 0;
      let hasTrun = false;
      forEachMp4Box(
        bytes,
        moofChild.payloadStart,
        moofChild.payloadEnd,
        (trafChild) => {
          if (trafChild.type !== 'trun') {
            return;
          }
          const parsedUnits = parseMp4TrunDurationUnits(
            bytes,
            trafChild.payloadStart,
            trafChild.payloadEnd,
            tfhd.defaultSampleDuration,
          );
          if (parsedUnits !== null) {
            durationUnits += parsedUnits;
            hasTrun = true;
          }
        },
      );

      if (!hasTrun || durationUnits <= 0) {
        return;
      }
      const trackTimescale =
        tfhd.trackId !== null ? trackTimescales.get(tfhd.trackId) : undefined;
      const timescale = trackTimescale ?? fallbackTimescale ?? null;
      if (timescale === null || timescale <= 0) {
        return;
      }
      const seconds = durationUnits / timescale;
      if (Number.isFinite(seconds) && seconds > 0) {
        totalSeconds += seconds;
      }
    });
  });
  return Number.isFinite(totalSeconds) && totalSeconds > 0 ? totalSeconds : null;
}

function parseMp4Duration(bytes: Uint8Array): number | null {
  const scan: Mp4DurationScan = {
    timescale: null,
    movieDuration: null,
    fragmentDuration: null,
  };
  scanMp4Boxes(bytes, 0, bytes.length, scan, 0);

  let durationSec: number | null = null;
  if (
    scan.movieDuration !== null &&
    scan.movieDuration > 0 &&
    scan.timescale !== null &&
    scan.timescale > 0
  ) {
    const movieSeconds = scan.movieDuration / scan.timescale;
    if (Number.isFinite(movieSeconds) && movieSeconds > 0) {
      durationSec = movieSeconds;
    }
  }

  if (durationSec === null) {
    const trackTimescales = parseMp4TrackTimescales(bytes);
    const fragmentSeconds = parseMp4FragmentDurationSec(
      bytes,
      trackTimescales,
      scan.timescale,
    );
    if (fragmentSeconds !== null && fragmentSeconds > 0) {
      durationSec = fragmentSeconds;
    }
  }

  if (
    durationSec === null &&
    scan.fragmentDuration !== null &&
    scan.fragmentDuration > 0 &&
    scan.timescale !== null &&
    scan.timescale > 0
  ) {
    const mehdSeconds = scan.fragmentDuration / scan.timescale;
    if (Number.isFinite(mehdSeconds) && mehdSeconds > 0) {
      durationSec = mehdSeconds;
    }
  }

  if (durationSec === null || !Number.isFinite(durationSec) || durationSec <= 0) {
    return null;
  }
  return durationSec;
}

function parseMp3Header(bytes: Uint8Array, offset: number): ParsedMp3Header | null {
  if (offset < 0 || offset + 4 > bytes.length) {
    return null;
  }
  const b0 = bytes[offset]!;
  const b1 = bytes[offset + 1]!;
  const b2 = bytes[offset + 2]!;
  if (b0 !== 0xff || (b1 & 0xe0) !== 0xe0) {
    return null;
  }

  const versionBits = (b1 >> 3) & 0x03;
  if (versionBits === 1) {
    return null;
  }
  const version: Mp3Version = versionBits === 3 ? '1' : versionBits === 2 ? '2' : '2.5';

  const layerBits = (b1 >> 1) & 0x03;
  if (layerBits === 0) {
    return null;
  }
  const layer = (4 - layerBits) as 1 | 2 | 3;

  const bitrateIndex = (b2 >> 4) & 0x0f;
  if (bitrateIndex === 0 || bitrateIndex === 15) {
    return null;
  }
  const sampleRateIndex = (b2 >> 2) & 0x03;
  if (sampleRateIndex === 3) {
    return null;
  }
  const padding = (b2 >> 1) & 0x01;

  const bitrateTableKey = version === '1' ? `1-${layer}` : `2-${layer}`;
  const bitrateTable = MP3_BITRATE_TABLE[bitrateTableKey];
  if (!bitrateTable) {
    return null;
  }
  const sampleRateTable = MP3_SAMPLE_RATES[version];
  const bitrateKbps = bitrateTable[bitrateIndex];
  const sampleRate = sampleRateTable[sampleRateIndex];
  if (
    bitrateKbps === undefined ||
    bitrateKbps <= 0 ||
    sampleRate === undefined ||
    sampleRate <= 0
  ) {
    return null;
  }

  let frameLength: number;
  if (layer === 1) {
    frameLength = Math.floor((12 * bitrateKbps * 1000) / sampleRate + padding) * 4;
  } else if (layer === 2) {
    frameLength = Math.floor((144 * bitrateKbps * 1000) / sampleRate) + padding;
  } else {
    const coefficient = version === '1' ? 144 : 72;
    frameLength = Math.floor((coefficient * bitrateKbps * 1000) / sampleRate) + padding;
  }
  if (!Number.isFinite(frameLength) || frameLength < 4) {
    return null;
  }

  const samplesPerFrame =
    layer === 1 ? 384 : layer === 2 ? 1152 : version === '1' ? 1152 : 576;

  return {
    version,
    layer,
    bitrateKbps,
    sampleRate,
    padding,
    frameLength,
    samplesPerFrame,
  };
}

function isPlausibleMp3Boundary(bytes: Uint8Array, offset: number): boolean {
  if (offset === bytes.length) {
    return true;
  }
  if (bytes.length - offset >= 128 && isAscii(bytes, offset, 'TAG')) {
    return true;
  }
  return parseMp3Header(bytes, offset) !== null;
}

function parseMp3Duration(bytes: Uint8Array): number | null {
  let offset = 0;
  if (isAscii(bytes, 0, 'ID3')) {
    if (bytes.length < 10) {
      return null;
    }
    const flags = bytes[5]!;
    const syncsafeSize =
      ((bytes[6]! & 0x7f) << 21) |
      ((bytes[7]! & 0x7f) << 14) |
      ((bytes[8]! & 0x7f) << 7) |
      (bytes[9]! & 0x7f);
    offset = 10 + syncsafeSize + ((flags & 0x10) !== 0 ? 10 : 0);
    if (offset >= bytes.length) {
      return null;
    }
  }

  let firstFrameOffset = -1;
  let firstHeader: ParsedMp3Header | null = null;
  for (let position = offset; position + 4 <= bytes.length; position += 1) {
    const candidate = parseMp3Header(bytes, position);
    if (!candidate) {
      continue;
    }
    const next = position + candidate.frameLength;
    if (next > bytes.length) {
      continue;
    }
    if (isPlausibleMp3Boundary(bytes, next)) {
      firstFrameOffset = position;
      firstHeader = candidate;
      break;
    }
  }
  if (firstFrameOffset < 0 || !firstHeader) {
    return null;
  }

  let cursor = firstFrameOffset;
  let totalSamples = 0;
  let frameCount = 0;
  const sampleRate = firstHeader.sampleRate;

  while (cursor + 4 <= bytes.length) {
    const frameHeader = parseMp3Header(bytes, cursor);
    if (!frameHeader || frameHeader.sampleRate !== sampleRate) {
      break;
    }
    if (cursor + frameHeader.frameLength > bytes.length) {
      break;
    }
    totalSamples += frameHeader.samplesPerFrame;
    frameCount += 1;
    cursor += frameHeader.frameLength;
  }

  if (frameCount === 0 || totalSamples <= 0 || sampleRate <= 0) {
    return null;
  }
  const duration = totalSamples / sampleRate;
  return Number.isFinite(duration) && duration > 0 ? duration : null;
}

export function parseAudioContainerDurationSec(
  bytes: Uint8Array,
  format: AudioContainerFormat,
): number | null {
  if (!(bytes instanceof Uint8Array)) {
    return null;
  }
  try {
    let duration: number | null;
    switch (format) {
      case 'ogg':
        duration = parseOggDuration(bytes);
        break;
      case 'wav':
        duration = parseWavDuration(bytes);
        break;
      case 'mp4':
        duration = parseMp4Duration(bytes);
        break;
      case 'mp3':
        duration = parseMp3Duration(bytes);
        break;
      default:
        return null;
    }
    if (duration === null || !Number.isFinite(duration) || duration <= 0) {
      return null;
    }
    return duration;
  } catch {
    return null;
  }
}

export function inspectAudioContainer(bytes: Uint8Array): AudioContainerInfo {
  const format = detectAudioContainerFormat(bytes);
  if (!format) {
    throw new ApiError('Unsupported audio format', 400, 'ASR_UNSUPPORTED_AUDIO_FORMAT');
  }
  const durationSec = parseAudioContainerDurationSec(bytes, format);
  if (durationSec === null) {
    throw new ApiError(
      'Audio container duration unavailable',
      502,
      'ASR_DURATION_UNAVAILABLE',
    );
  }
  return { format, durationSec };
}
