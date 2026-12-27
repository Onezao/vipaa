/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { StepRunnerRegistry } from '@/core/StepRunnerRegistry';
import {
  STUDY_HEARTBEAT_MAX_DELTA_SEC,
  StudyTimerEngine,
  type HeartbeatPayload,
  type StorageLike,
} from '@/core/StudyTimerEngine';

function createMemoryStorage(): StorageLike {
  const store = new Map<string, string>();
  return {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => {
      store.set(key, value);
    },
    removeItem: (key) => {
      store.delete(key);
    },
  };
}

describe('StudyTimerEngine', () => {
  it('pauses on idle timeout, resumes on interaction, and respects visibility/media state', () => {
    let backgroundPauses = 0;
    const engine = new StudyTimerEngine({
      accountId: 'acc001',
      storage: createMemoryStorage(),
      idlePauseMs: 60_000,
      heartbeatIntervalMs: 30_000,
      sendHeartbeat: async () => ({ status: 200 }),
      onBackgroundPause: () => {
        backgroundPauses += 1;
      },
    });

    const t0 = Date.UTC(2026, 11, 27, 16, 0, 0);
    engine.start(t0);
    expect(engine.isRunning()).toBe(true);

    engine.tick(t0 + 20_000);
    expect(engine.getAccumulatedMs()).toBe(20_000);
    expect(engine.isPaused()).toBe(false);

    // Idle threshold reached at +60s
    engine.tick(t0 + 60_000);
    expect(engine.isPaused()).toBe(true);
    expect(engine.getAccumulatedMs()).toBe(20_000);

    // Interaction resumes timer
    engine.recordInteraction(t0 + 70_000);
    expect(engine.isRunning()).toBe(true);

    // Media active prevents idle pause
    engine.setMediaActive(true, t0 + 70_000);
    engine.tick(t0 + 140_000);
    expect(engine.isPaused()).toBe(false);
    expect(engine.getAccumulatedMs()).toBe(90_000);

    // Visibility hidden pauses immediately and notifies callback
    engine.setVisibilityHidden(true, t0 + 145_000);
    expect(engine.isRunning()).toBe(false);
    expect(engine.isPaused()).toBe(true);
    expect(backgroundPauses).toBe(1);

    engine.stop(t0 + 160_000);
    expect(engine.getAccumulatedMs()).toBe(95_000);
  });

  it('flushes clamped heartbeat deltas with Beijing studyDate and retries failed payloads', async () => {
    const sent: HeartbeatPayload[] = [];
    let nextStatus = 500;
    const storage = createMemoryStorage();

    const engine = new StudyTimerEngine({
      accountId: 'acc002',
      storage,
      idlePauseMs: 200_000,
      heartbeatIntervalMs: 30_000,
      sendHeartbeat: async (payload) => {
        sent.push(payload);
        return { status: nextStatus };
      },
    });

    // 2026-12-27T16:30:00Z is 2026-12-28 in Asia/Shanghai
    const t0 = Date.UTC(2026, 11, 27, 16, 30, 0);
    engine.start(t0);
    engine.tick(t0 + 120_000);
    await engine.flushHeartbeat({ now: t0 + 120_000 });

    expect(sent).toHaveLength(1);
    expect(sent[0]?.studyDate).toBe('2026-12-28');
    expect(sent[0]?.deltaSec).toBe(STUDY_HEARTBEAT_MAX_DELTA_SEC);
    // 500 status retains pending payload for retry
    expect(engine.readPendingQueue()).toHaveLength(1);

    nextStatus = 200;
    await engine.flushPendingQueue();
    expect(sent).toHaveLength(2);
    expect(engine.readPendingQueue()).toHaveLength(0);
  });
});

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
