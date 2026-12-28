/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { StepRunnerRegistry } from '@/composables/stepRunnerRegistry';

describe('StepRunnerRegistry', () => {
  it('registers, retrieves, lists, and handles missing or duplicate capability keys', () => {
    const registry = new StepRunnerRegistry();
    expect(registry.has('voice_recite')).toBe(false);
    expect(registry.get('voice_recite')).toBeUndefined();

    const firstLoader = async () => ({ default: { name: 'FirstRunner' } });
    const secondLoader = async () => ({ default: { name: 'UpdatedRunner' } });

    registry.register({
      capabilityKey: 'voice_recite',
      displayNameKey: 'step.voiceRecite',
      loadComponent: firstLoader,
    });
    expect(registry.has('voice_recite')).toBe(true);
    expect(registry.get('voice_recite')?.loadComponent).toBe(firstLoader);

    registry.register({
      capabilityKey: 'voice_recite',
      displayNameKey: 'step.voiceReciteV2',
      loadComponent: secondLoader,
    });
    expect(registry.listKeys()).toEqual(['voice_recite']);
    expect(registry.get('voice_recite')?.displayNameKey).toBe('step.voiceReciteV2');
    expect(registry.get('voice_recite')?.loadComponent).toBe(secondLoader);
  });
});
