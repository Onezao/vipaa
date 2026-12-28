/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { VipaaRuntime } from '@topeetop/vipaa-core';
import {
  buildBackendDepsFromRuntime,
  createBackendRuntimeFromEnv,
} from '../../src/composition/backend.composition.js';

describe('backend.composition', () => {
  it('returns undefined when DB_URL is unset', () => {
    const runtime = createBackendRuntimeFromEnv({
      PORT: 8080,
      HOST: '0.0.0.0',
    });
    expect(runtime).toBeUndefined();
  });

  it('wires all runtime services and loadGradingStepContext with optional overrides', async () => {
    const mockContext = {
      taskGroupId: 'grp123456789',
      taskId: 'tsk123456789',
      stepId: 'stp123456789',
      stepPayload: { text: 'sample' },
      taskContentSnapshot: { title: 'Sample Task' },
    };

    const fakeRuntime = {
      quotaAndBreakerService: { kind: 'quota' },
      mediaService: { kind: 'media' },
      gradingOrchestratorService: { kind: 'grading' },
      accountLifecycleService: { kind: 'account' },
      taskGroupService: { kind: 'taskGroup' },
      subscriptionCodeService: { kind: 'subCode' },
      subscriptionLibraryService: { kind: 'subLibrary' },
      taskProgressService: { kind: 'taskProgress' },
      studyQueueService: { kind: 'studyQueue' },
      studyHeartbeatService: { kind: 'heartbeat' },
      studyStatsService: { kind: 'stats' },
      studyRecordQueryService: { kind: 'recordQuery' },
      loadGradingStepContext: jest.fn().mockResolvedValue(mockContext),
    } as unknown as VipaaRuntime;

    const verifyAccessToken = jest
      .fn()
      .mockResolvedValue({ accountId: 'acc123456789' });

    const deps = buildBackendDepsFromRuntime(fakeRuntime, { verifyAccessToken });

    expect(deps.quotaAndBreakerService).toBe(fakeRuntime.quotaAndBreakerService);
    expect(deps.mediaService).toBe(fakeRuntime.mediaService);
    expect(deps.gradingOrchestratorService).toBe(
      fakeRuntime.gradingOrchestratorService,
    );
    expect(deps.accountLifecycleService).toBe(fakeRuntime.accountLifecycleService);
    expect(deps.taskGroupService).toBe(fakeRuntime.taskGroupService);
    expect(deps.subscriptionCodeService).toBe(fakeRuntime.subscriptionCodeService);
    expect(deps.subscriptionLibraryService).toBe(
      fakeRuntime.subscriptionLibraryService,
    );
    expect(deps.taskProgressService).toBe(fakeRuntime.taskProgressService);
    expect(deps.studyQueueService).toBe(fakeRuntime.studyQueueService);
    expect(deps.studyHeartbeatService).toBe(fakeRuntime.studyHeartbeatService);
    expect(deps.studyStatsService).toBe(fakeRuntime.studyStatsService);
    expect(deps.studyRecordQueryService).toBe(fakeRuntime.studyRecordQueryService);
    expect(deps.verifyAccessToken).toBe(verifyAccessToken);

    const contextResult = await deps.loadGradingStepContext?.({
      accountId: 'acc123456789',
      taskId: 'tsk123456789',
      stepId: 'stp123456789',
    });
    expect(fakeRuntime.loadGradingStepContext).toHaveBeenCalledWith({
      accountId: 'acc123456789',
      taskId: 'tsk123456789',
      stepId: 'stp123456789',
    });
    expect(contextResult).toEqual(mockContext);
  });
});
