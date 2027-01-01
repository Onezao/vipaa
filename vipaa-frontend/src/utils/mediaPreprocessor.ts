/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

export const ACCEPTED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const ACCEPTED_IMAGE_ACCEPT = ACCEPTED_IMAGE_TYPES.join(',');
export type AcceptedImageMimeType = (typeof ACCEPTED_IMAGE_TYPES)[number];

export const DEFAULT_MIN_AUDIO_DURATION_SEC = 2;
export const DEFAULT_MIN_RMS_THRESHOLD = 0.008;
export const DEFAULT_MAX_IMAGE_LONG_EDGE = 1600;
export const DEFAULT_MAX_IMAGE_BYTES = 4 * 1024 * 1024;
export const DEFAULT_IMAGE_QUALITY = 0.85;

const PREFERRED_AUDIO_MIME_TYPES: readonly string[] = [
  'audio/mp4',
  'audio/mp4;codecs=mp4a.40.2',
  'audio/mpeg',
  'audio/wav',
];

const QUALITY_RETRY_STEPS: readonly number[] = [0.72, 0.58, 0.45];

const AUDIO_SNIFF_HEAD_BYTES = 16;

export type SniffedAudioMimeType = 'audio/ogg' | 'audio/mp4' | 'audio/wav' | 'audio/mpeg';

export function normalizeUploadContentType(mime: string): string {
  const [base] = mime.split(';');
  return (base ?? '').trim().toLowerCase();
}

function matchesAscii(bytes: Uint8Array, offset: number, expected: string): boolean {
  if (bytes.length < offset + expected.length) {
    return false;
  }
  for (let index = 0; index < expected.length; index += 1) {
    if (bytes[offset + index] !== expected.charCodeAt(index)) {
      return false;
    }
  }
  return true;
}

export function sniffAudioMimeType(bytes: Uint8Array): SniffedAudioMimeType | null {
  if (!bytes || bytes.length === 0) {
    return null;
  }
  if (matchesAscii(bytes, 0, 'OggS')) {
    return 'audio/ogg';
  }
  if (matchesAscii(bytes, 0, 'RIFF') && matchesAscii(bytes, 8, 'WAVE')) {
    return 'audio/wav';
  }
  if (matchesAscii(bytes, 4, 'ftyp')) {
    return 'audio/mp4';
  }
  if (matchesAscii(bytes, 0, 'ID3')) {
    return 'audio/mpeg';
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0) {
    return 'audio/mpeg';
  }
  return null;
}

function readBlobHeadViaFileReader(head: Blob, maxBytes: number): Promise<Uint8Array> {
  return new Promise((resolve) => {
    if (typeof FileReader === 'undefined') {
      resolve(new Uint8Array(0));
      return;
    }
    try {
      const reader = new FileReader();
      reader.onload = () => {
        const result = reader.result;
        if (result instanceof ArrayBuffer) {
          resolve(new Uint8Array(result, 0, Math.min(result.byteLength, maxBytes)));
          return;
        }
        resolve(new Uint8Array(0));
      };
      reader.onerror = () => resolve(new Uint8Array(0));
      reader.onabort = () => resolve(new Uint8Array(0));
      reader.readAsArrayBuffer(head);
    } catch {
      resolve(new Uint8Array(0));
    }
  });
}

async function readBlobHeadBytes(blob: Blob, maxBytes: number): Promise<Uint8Array> {
  let head: Blob = blob;
  if (typeof blob.slice === 'function') {
    try {
      head = blob.slice(0, maxBytes);
    } catch {
      head = blob;
    }
  }
  if (typeof head.size === 'number' && head.size === 0) {
    return new Uint8Array(0);
  }
  if (typeof head.arrayBuffer === 'function') {
    try {
      const buffer = await head.arrayBuffer();
      return new Uint8Array(buffer, 0, Math.min(buffer.byteLength, maxBytes));
    } catch {
      // Fall through to the FileReader fallback below.
    }
  }
  return readBlobHeadViaFileReader(head, maxBytes);
}

export async function resolveAudioUploadMimeType(blob: Blob): Promise<string> {
  const bytes = await readBlobHeadBytes(blob, AUDIO_SNIFF_HEAD_BYTES);
  const sniffed = sniffAudioMimeType(bytes);
  if (sniffed) {
    return sniffed;
  }
  return normalizeUploadContentType(typeof blob.type === 'string' ? blob.type : '');
}

export interface AudioSilencePrecheckParams {
  durationSec: number;
  rmsEnergy: number;
  minDurationSec?: number;
  minRmsThreshold?: number;
}

export interface AudioSilencePrecheckResult {
  ok: boolean;
  reason?: 'TOO_SHORT' | 'SILENT';
}

export interface CompressImageOptions {
  maxLongEdge?: number;
  maxBytes?: number;
  quality?: number;
}

export function computeRmsEnergy(samples: Float32Array): number {
  if (samples.length === 0) {
    return 0;
  }
  let sumSquares = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const sample = samples[i];
    sumSquares += sample * sample;
  }
  return Math.sqrt(sumSquares / samples.length);
}

export function checkAudioSilencePrecheck(params: AudioSilencePrecheckParams): AudioSilencePrecheckResult {
  const minDurationSec = params.minDurationSec ?? DEFAULT_MIN_AUDIO_DURATION_SEC;
  const minRmsThreshold = params.minRmsThreshold ?? DEFAULT_MIN_RMS_THRESHOLD;

  if (!Number.isFinite(params.durationSec) || params.durationSec < minDurationSec) {
    return { ok: false, reason: 'TOO_SHORT' };
  }
  if (!Number.isFinite(params.rmsEnergy) || params.rmsEnergy < minRmsThreshold) {
    return { ok: false, reason: 'SILENT' };
  }
  return { ok: true };
}

export function selectPreferredAudioMimeType(isTypeSupported?: (mime: string) => boolean): string {
  const checker =
    isTypeSupported ??
    (typeof globalThis.MediaRecorder !== 'undefined' &&
    typeof globalThis.MediaRecorder.isTypeSupported === 'function'
      ? (mime: string) => globalThis.MediaRecorder.isTypeSupported(mime)
      : undefined);

  if (!checker) {
    return PREFERRED_AUDIO_MIME_TYPES[0];
  }

  for (const candidate of PREFERRED_AUDIO_MIME_TYPES) {
    if (checker(candidate)) {
      return candidate;
    }
  }
  return '';
}

function canvasToBlob(canvas: HTMLCanvasElement, mimeType: string, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('IMAGE_DECODE_FAILED'));
          return;
        }
        resolve(blob);
      },
      mimeType,
      quality
    );
  });
}

export async function compressImageToBlob(
  file: Blob,
  options: CompressImageOptions = {}
): Promise<Blob> {
  const maxLongEdge = options.maxLongEdge ?? DEFAULT_MAX_IMAGE_LONG_EDGE;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_IMAGE_BYTES;
  const initialQuality = options.quality ?? DEFAULT_IMAGE_QUALITY;

  if (
    typeof globalThis.createImageBitmap !== 'function' ||
    typeof globalThis.document === 'undefined'
  ) {
    throw new Error('IMAGE_DECODE_FAILED');
  }

  let bitmap: ImageBitmap;
  try {
    bitmap = await globalThis.createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new Error('IMAGE_DECODE_FAILED');
  }

  try {
    const sourceWidth = bitmap.width;
    const sourceHeight = bitmap.height;
    if (sourceWidth <= 0 || sourceHeight <= 0) {
      throw new Error('IMAGE_DECODE_FAILED');
    }

    const longEdge = Math.max(sourceWidth, sourceHeight);
    const scale = longEdge > maxLongEdge ? maxLongEdge / longEdge : 1;
    const targetWidth = Math.max(1, Math.round(sourceWidth * scale));
    const targetHeight = Math.max(1, Math.round(sourceHeight * scale));

    const canvas = globalThis.document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;

    const context = canvas.getContext('2d');
    if (!context) {
      throw new Error('IMAGE_DECODE_FAILED');
    }

    context.drawImage(bitmap, 0, 0, targetWidth, targetHeight);

    const qualities = [initialQuality, ...QUALITY_RETRY_STEPS.filter((q) => q < initialQuality)];
    let compressed: Blob | null = null;
    for (const quality of qualities) {
      compressed = await canvasToBlob(canvas, 'image/jpeg', quality);
      if (compressed.size <= maxBytes) {
        return compressed;
      }
    }

    if (compressed && compressed.size > maxBytes) {
      throw new Error('IMAGE_TOO_LARGE');
    }
    throw new Error('IMAGE_DECODE_FAILED');
  } finally {
    bitmap.close();
  }
}
