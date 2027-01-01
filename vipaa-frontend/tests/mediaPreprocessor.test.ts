/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import {
  ACCEPTED_IMAGE_ACCEPT,
  ACCEPTED_IMAGE_TYPES,
  checkAudioSilencePrecheck,
  computeRmsEnergy,
  normalizeUploadContentType,
  resolveAudioUploadMimeType,
  selectPreferredAudioMimeType,
  sniffAudioMimeType,
} from '@/utils/mediaPreprocessor';

const OGG_MAGIC = new Uint8Array([0x4f, 0x67, 0x67, 0x53, 0x02, 0x00]);
const WAV_MAGIC = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x41, 0x56, 0x45,
]);
const MP4_MAGIC = new Uint8Array([
  0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x34, 0x61,
]);
const ID3_MAGIC = new Uint8Array([0x49, 0x44, 0x33, 0x04, 0x00]);
const MPEG_SYNC_MAGIC = new Uint8Array([0xff, 0xfb, 0x90, 0x64]);
const UNKNOWN_MAGIC = new Uint8Array([0x01, 0x02, 0x03, 0x04]);

describe('mediaPreprocessor', () => {
  it('exposes accepted image mime types and accept string', () => {
    expect(ACCEPTED_IMAGE_TYPES).toEqual(['image/jpeg', 'image/png', 'image/webp']);
    expect(ACCEPTED_IMAGE_ACCEPT).toBe('image/jpeg,image/png,image/webp');
  });

  it('computes RMS energy and runs audio silence precheck', () => {
    expect(computeRmsEnergy(new Float32Array(0))).toBe(0);
    expect(computeRmsEnergy(new Float32Array([0.5, -0.5, 0.5, -0.5]))).toBeCloseTo(0.5);

    expect(checkAudioSilencePrecheck({ durationSec: 1.5, rmsEnergy: 0.05 })).toEqual({
      ok: false,
      reason: 'TOO_SHORT',
    });
    expect(checkAudioSilencePrecheck({ durationSec: 3, rmsEnergy: 0.001 })).toEqual({
      ok: false,
      reason: 'SILENT',
    });
    expect(checkAudioSilencePrecheck({ durationSec: 3, rmsEnergy: 0.02 })).toEqual({
      ok: true,
    });
  });

  it('selects the first supported preferred audio mime type', () => {
    expect(selectPreferredAudioMimeType((mime) => mime === 'audio/mp4')).toBe('audio/mp4');
    expect(selectPreferredAudioMimeType(() => false)).toBe('');
  });

  it('sniffs audio mime types from magic bytes', () => {
    expect(sniffAudioMimeType(OGG_MAGIC)).toBe('audio/ogg');
    expect(sniffAudioMimeType(WAV_MAGIC)).toBe('audio/wav');
    expect(sniffAudioMimeType(MP4_MAGIC)).toBe('audio/mp4');
    expect(sniffAudioMimeType(ID3_MAGIC)).toBe('audio/mpeg');
    expect(sniffAudioMimeType(MPEG_SYNC_MAGIC)).toBe('audio/mpeg');
    expect(sniffAudioMimeType(UNKNOWN_MAGIC)).toBeNull();
    expect(sniffAudioMimeType(new Uint8Array(0))).toBeNull();
    expect(sniffAudioMimeType(new Uint8Array([0x4f, 0x67]))).toBeNull();
    expect(sniffAudioMimeType(new Uint8Array([0x52, 0x49, 0x46, 0x46]))).toBeNull();
    expect(sniffAudioMimeType(new Uint8Array([0x00, 0x00, 0x00, 0x18, 0x66]))).toBeNull();
  });

  it('resolves audio upload mime type by magic bytes before blob.type fallback', async () => {
    await expect(
      resolveAudioUploadMimeType(new Blob([OGG_MAGIC], { type: 'audio/mp4' }))
    ).resolves.toBe('audio/ogg');
    await expect(
      resolveAudioUploadMimeType(new Blob([OGG_MAGIC], { type: '' }))
    ).resolves.toBe('audio/ogg');
    await expect(
      resolveAudioUploadMimeType(new Blob([WAV_MAGIC], { type: '' }))
    ).resolves.toBe('audio/wav');
    await expect(
      resolveAudioUploadMimeType(new Blob([MP4_MAGIC], { type: 'audio/mp4;codecs=mp4a.40.2' }))
    ).resolves.toBe('audio/mp4');
    await expect(
      resolveAudioUploadMimeType(new Blob([ID3_MAGIC], { type: 'audio/mp4' }))
    ).resolves.toBe('audio/mpeg');
    await expect(
      resolveAudioUploadMimeType(new Blob([UNKNOWN_MAGIC], { type: ' Audio/MP4;codecs=mp4a.40.2 ' }))
    ).resolves.toBe('audio/mp4');
    await expect(
      resolveAudioUploadMimeType(new Blob([UNKNOWN_MAGIC], { type: '' }))
    ).resolves.toBe('');
    await expect(
      resolveAudioUploadMimeType(new Blob([], { type: '' }))
    ).resolves.toBe('');
  });

  it('normalizes upload content types', () => {
    expect(normalizeUploadContentType(' Audio/MP4;codecs=mp4a.40.2 ')).toBe('audio/mp4');
    expect(normalizeUploadContentType('IMAGE/PNG')).toBe('image/png');
    expect(normalizeUploadContentType('   ')).toBe('');
  });
});
