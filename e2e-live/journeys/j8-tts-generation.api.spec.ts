/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { createHash } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { workerApi, createBackendApiCaller, type ApiCaller } from '../helpers/api';
import { queryRows } from '../helpers/db';
import { getStubRequests, resetStub, setTtsNext } from '../helpers/stub';
import {
  beijingDateKey,
  createFreshAccount,
  createTaskGroup,
  fetchGroupTasks,
  publishTaskGroup,
  uniqueSuffix,
} from '../fixtures/dataFactory';

interface StepTtsSqlRow {
  id: string;
  tts_text_hash: string | null;
  tts_status: string;
  tts_audio_key: string | null;
  [key: string]: unknown;
}

interface GlobalCostSqlRow {
  tts_used_chars: number | string;
  estimated_cost_fen: number | string;
  [key: string]: unknown;
}

interface TtsResponseBody {
  ok?: boolean;
  job?: string;
  result?: {
    status?: string;
    audioKey?: string;
    errorCode?: string;
  };
  error?: {
    code?: string;
    message?: string;
  };
  [key: string]: unknown;
}

interface VoiceGroupFixture {
  taskGroupId: string;
  taskId: string;
  stepId: string;
  taskTitle: string;
  ttsTextHash: string;
}

/** Mirror of TaskGroupService.computeTtsTextHash for a payload without polyphone overrides. */
function computeExpectedTtsTextHash(text: string): string {
  const normalized = text.normalize('NFKC').trim().replace(/\s+/g, ' ');
  const canonical = `${normalized}\0${JSON.stringify([])}`;
  return createHash('sha256').update(canonical, 'utf8').digest('hex').slice(0, 16);
}

async function createVoiceGroup(
  creatorApi: ApiCaller,
  referenceText: string,
): Promise<VoiceGroupFixture> {
  const suffix = uniqueSuffix();
  const taskTitle = `TTS 任务 ${suffix}`;
  const created = await createTaskGroup(creatorApi, {
    title: `E2E TTS 组 ${suffix}`,
    tasks: [
      {
        title: taskTitle,
        capability_key: 'voice_recite',
        payload: { reference_text: referenceText, language: 'zh' },
      },
    ],
  });
  const published = await publishTaskGroup(creatorApi, created.taskGroup.id);
  expect(published.status).toBe('PUBLISHED');
  const groupTasks = await fetchGroupTasks(creatorApi, created.taskGroup.id);
  const task = groupTasks.tasks[0];
  const step = task?.steps?.[0];
  if (!task || !step) {
    throw new Error('tts setup: task/step was not created');
  }

  const rows = await queryRows<StepTtsSqlRow>(
    `SELECT id, tts_text_hash, tts_status, tts_audio_key
     FROM vipaa.task_steps
     WHERE id = $1`,
    [step.id],
  );
  expect(rows).toHaveLength(1);
  const row = rows[0];
  if (!row) {
    throw new Error(`tts setup: task_steps row ${step.id} missing`);
  }
  if (typeof row.tts_text_hash !== 'string' || row.tts_text_hash.length === 0) {
    throw new Error(`tts setup: task_steps.tts_text_hash is NULL for step ${step.id}`);
  }
  expect(row.tts_text_hash).toBe(computeExpectedTtsTextHash(referenceText));

  return {
    taskGroupId: created.taskGroup.id,
    taskId: task.id,
    stepId: row.id,
    taskTitle,
    ttsTextHash: row.tts_text_hash,
  };
}

async function queryStepTts(stepId: string): Promise<StepTtsSqlRow> {
  const rows = await queryRows<StepTtsSqlRow>(
    `SELECT id, tts_text_hash, tts_status, tts_audio_key
     FROM vipaa.task_steps
     WHERE id = $1`,
    [stepId],
  );
  expect(rows).toHaveLength(1);
  const row = rows[0];
  if (!row) {
    throw new Error(`task_steps row ${stepId} missing`);
  }
  return row;
}

function buildTtsJobBody(
  group: VoiceGroupFixture,
  ttsTextHash: string,
  text: string,
): Record<string, unknown> {
  return {
    taskGroupId: group.taskGroupId,
    taskId: group.taskId,
    stepId: group.stepId,
    ttsTextHash,
    text,
    voiceLocale: 'zh-CN',
  };
}

test.describe('L4 journeys: j8 TTS generation via worker', () => {
  test.beforeEach(async () => {
    await resetStub();
  });

  test('READY synthesis writes audio, updates step and global TTS cost', async () => {
    const creator = await createFreshAccount();
    const creatorApi = createBackendApiCaller(creator.accessToken);
    const text = '床前明月光，疑是地上霜。';
    const group = await createVoiceGroup(creatorApi, text);
    await setTtsNext({ mode: 'ok' });

    const today = beijingDateKey();
    const costRowsBefore = await queryRows<GlobalCostSqlRow>(
      `SELECT tts_used_chars, estimated_cost_fen
       FROM vipaa.daily_global_ai_costs
       WHERE cost_date = $1::date`,
      [today],
    );
    const charsBefore = Number(costRowsBefore[0]?.tts_used_chars ?? 0);
    const fenBefore = Number(costRowsBefore[0]?.estimated_cost_fen ?? 0);

    const res = await workerApi<TtsResponseBody>('POST', '/api/v1/internal/tasks/tts', {
      body: buildTtsJobBody(group, group.ttsTextHash, text),
    });
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.job).toBe('tts-generation');
    const expectedAudioKey = `tts/${group.taskGroupId}/${group.taskId}/${group.stepId}_${group.ttsTextHash}.mp3`;
    expect(res.body.result?.status).toBe('READY');
    expect(res.body.result?.audioKey).toBe(expectedAudioKey);

    const stepRow = await queryStepTts(group.stepId);
    expect(stepRow.tts_status).toBe('READY');
    expect(stepRow.tts_audio_key).toBe(expectedAudioKey);

    const captured = await getStubRequests();
    const putMatches = captured.s3.filter(
      (req) =>
        req.method === 'PUT' &&
        typeof req.key === 'string' &&
        req.key.endsWith(expectedAudioKey),
    );
    expect(putMatches).toHaveLength(1);
    expect(Number(putMatches[0]?.bytes ?? 0)).toBeGreaterThan(0);

    expect(captured.tts.length).toBeGreaterThanOrEqual(1);
    const ttsSession = captured.tts[captured.tts.length - 1];
    if (!ttsSession) {
      throw new Error('no TTS session captured by stub');
    }
    expect(ttsSession.actions).toEqual(
      expect.arrayContaining(['run-task', 'continue-task', 'finish-task']),
    );
    expect(ttsSession.texts.join('')).toBe(text);

    const costRowsAfter = await queryRows<GlobalCostSqlRow>(
      `SELECT tts_used_chars, estimated_cost_fen
       FROM vipaa.daily_global_ai_costs
       WHERE cost_date = $1::date`,
      [today],
    );
    expect(costRowsAfter).toHaveLength(1);
    const charsAfter = Number(costRowsAfter[0]?.tts_used_chars ?? 0);
    const fenAfter = Number(costRowsAfter[0]?.estimated_cost_fen ?? 0);
    expect(charsAfter - charsBefore).toBe(text.length);
    expect(fenAfter - fenBefore).toBeGreaterThanOrEqual(1);
  });

  test('stale hash after hot update uploads then deletes audio and returns STALE_DISCARDED', async () => {
    const creator = await createFreshAccount();
    const creatorApi = createBackendApiCaller(creator.accessToken);
    const oldText = '旧文本甲';
    const newText = '全新文本乙丙丁';
    const group = await createVoiceGroup(creatorApi, oldText);
    const oldHash = group.ttsTextHash;

    const patchRes = await creatorApi.patch<Record<string, unknown>>(
      `/api/vipaa/v1/creator/task-groups/${group.taskGroupId}/tasks/${group.taskId}`,
      {
        step_id: group.stepId,
        title: group.taskTitle,
        payload: { reference_text: newText, language: 'zh' },
        confirm_large_diff: true,
      },
    );
    expect(patchRes.status).toBe(200);

    const hotUpdatedRow = await queryStepTts(group.stepId);
    expect(hotUpdatedRow.tts_text_hash).not.toBe(oldHash);
    expect(hotUpdatedRow.tts_text_hash).toBe(computeExpectedTtsTextHash(newText));
    expect(hotUpdatedRow.tts_audio_key).toBeNull();
    expect(hotUpdatedRow.tts_status).not.toBe('READY');
    expect(hotUpdatedRow.tts_status).toBe('PENDING');

    const res = await workerApi<TtsResponseBody>('POST', '/api/v1/internal/tasks/tts', {
      body: buildTtsJobBody(group, oldHash, oldText),
    });
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.job).toBe('tts-generation');
    const staleAudioKey = `tts/${group.taskGroupId}/${group.taskId}/${group.stepId}_${oldHash}.mp3`;
    expect(res.body.result?.status).toBe('STALE_DISCARDED');
    expect(res.body.result?.audioKey).toBe(staleAudioKey);

    const rowAfterStale = await queryStepTts(group.stepId);
    expect(rowAfterStale.tts_text_hash).not.toBe(oldHash);
    expect(rowAfterStale.tts_audio_key).toBeNull();
    expect(rowAfterStale.tts_status).not.toBe('READY');

    const captured = await getStubRequests();
    const putIndex = captured.s3.findIndex(
      (req) =>
        req.method === 'PUT' &&
        typeof req.key === 'string' &&
        req.key.endsWith(staleAudioKey),
    );
    expect(putIndex).toBeGreaterThanOrEqual(0);
    const deleteIndex = captured.s3.findIndex(
      (req, index) =>
        index > putIndex &&
        req.method === 'DELETE' &&
        typeof req.key === 'string' &&
        req.key.endsWith(staleAudioKey),
    );
    expect(deleteIndex).toBeGreaterThan(putIndex);
  });

  test('provider failure returns 502 FAILED, marks step FAILED and uploads nothing', async () => {
    const creator = await createFreshAccount();
    const creatorApi = createBackendApiCaller(creator.accessToken);
    const text = '失败文本';
    const group = await createVoiceGroup(creatorApi, text);
    await setTtsNext({ mode: 'fail', errorCode: 'InvalidParameter' });

    const res = await workerApi<TtsResponseBody>('POST', '/api/v1/internal/tasks/tts', {
      body: buildTtsJobBody(group, group.ttsTextHash, text),
    });
    expect(res.status).toBe(502);
    expect(res.body.ok).toBe(false);
    expect(res.body.job).toBe('tts-generation');
    expect(res.body.result?.status).toBe('FAILED');
    expect(res.body.result?.errorCode).toBe('TTS_PROVIDER_ERROR');

    const rowAfter = await queryStepTts(group.stepId);
    expect(rowAfter.tts_status).toBe('FAILED');
    expect(rowAfter.tts_audio_key).toBeNull();

    const audioKey = `tts/${group.taskGroupId}/${group.taskId}/${group.stepId}_${group.ttsTextHash}.mp3`;
    const captured = await getStubRequests();
    expect(
      captured.s3.filter(
        (req) => typeof req.key === 'string' && req.key.endsWith(audioKey),
      ),
    ).toHaveLength(0);
    expect(captured.tts.length).toBeGreaterThanOrEqual(1);
  });
});
