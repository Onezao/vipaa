/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import {
  ACCEPTED_IMAGE_ACCEPT,
  ACCEPTED_IMAGE_TYPES,
  checkAudioSilencePrecheck,
  computeRmsEnergy,
  selectPreferredAudioMimeType,
} from '@/utils/mediaPreprocessor';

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
});
