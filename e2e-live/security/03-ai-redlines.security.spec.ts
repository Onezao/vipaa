/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import crypto from 'node:crypto';
import { expect, test } from '@playwright/test';
import {
  createBackendApiCaller,
  registerAccount,
  type ApiCaller,
  type ApiResponse,
} from '../helpers/api';
import { executeSql, queryRows } from '../helpers/db';
import { STUB_S3_URL } from '../helpers/env';
import {
  getStubRequests,
  resetStub,
  setAsrNext,
  setVisionNext,
} from '../helpers/stub';
import { apiFor } from '../fixtures/roles';
import {
  beijingDateKey,
  createPublishedSingleTaskGroup,
  generateSubscriptionCode,
  presignUpload,
  redeemCode,
  type CapabilityKey,
  type PublishedTaskGroupSetup,
} from '../fixtures/dataFactory';

const OVERRIDE_REFERENCE_TEXT = '春夏秋冬梅兰竹菊';
const OVERRIDE_PARTIAL_TRANSCRIPT = '春夏秋冬琴棋书画';
const FRESH_ACCOUNT_PASSWORD = 'E2ePassw0rd!';

let idempotencyCounter = 0;

function makeIdempotencyKey(prefix: string): string {
  idempotencyCounter += 1;
  const suffix = `${Date.now().toString(36)}${idempotencyCounter.toString(36)}${crypto.randomBytes(3).toString('hex')}`;
  return `${prefix}-${suffix}`.slice(0, 64);
}

function randomId12(): string {
  return crypto.randomBytes(6).toString('hex');
}

function sleep(ms: number): Promise<void> {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requireAttemptId(body: { attemptId?: string }, label: string): string {
  const attemptId = body.attemptId;
  if (typeof attemptId !== 'string' || attemptId.length === 0) {
    throw new Error(`${label}: expected attemptId, got ${JSON.stringify(body)}`);
  }
  return attemptId;
}

interface ErrorEnvelope {
  error?: {
    code?: string;
    message?: string;
    details?: unknown;
  };
  [key: string]: unknown;
}

interface ReciteCheckBody extends ErrorEnvelope {
  attemptId?: string;
  status?: string;
  score?: number;
  passed?: boolean;
  hasMistakes?: boolean;
  rawResult?: Record<string, unknown>;
}

interface VisionCheckBody extends ErrorEnvelope {
  attemptId?: string;
  status?: string;
  score?: number;
  passed?: boolean;
  hasMistakes?: boolean;
}

interface ManualOverrideBody extends ErrorEnvelope {
  attemptId?: string;
  status?: string;
  manualOverride?: boolean;
}

interface AttemptRecordRow {
  id: string;
  account_id: string;
  task_id: string;
  status: string;
  ai_score: number | null;
  ai_passed: boolean | null;
  ai_raw_result: unknown;
  task_content_snapshot: unknown;
  has_mistakes: boolean;
  manual_override: boolean;
  manual_override_reason: string | null;
  manual_override_at: Date | string | null;
  created_at: Date | string;
  [key: string]: unknown;
}

interface QuotaRow {
  id: string;
  account_id: string;
  quota_date: string | Date;
  voice_used_sec: number;
  photo_used_count: number;
  blurry_free_retry_count: number;
  tts_generated_count: number;
  updated_at: Date | string;
  [key: string]: unknown;
}

interface GlobalCostRow {
  cost_date: string | Date;
  auto_tripped_at: Date | string | null;
  updated_at: Date | string;
  [key: string]: unknown;
}

function buildUniqueMainlandPhone(): string {
  const secondDigit = crypto.randomInt(3, 10);
  const rest = Array.from({ length: 9 }, () => crypto.randomInt(0, 10)).join('');
  return `1${secondDigit}${rest}`;
}

interface SubscribedTaskContext {
  setup: PublishedTaskGroupSetup;
  caller: ApiCaller;
  accountId: string;
}

async function subscribeTaskForCaller(input: {
  title: string;
  capability_key: CapabilityKey;
  payload: Record<string, unknown>;
  freshAccount?: boolean;
}): Promise<SubscribedTaskContext> {
  const creator = apiFor('creator');
  let caller: ApiCaller;
  let accountId: string;
  if (input.freshAccount) {
    // LibraryController limits redeem attempts to 10/min per account; disposable
    // accounts keep override cases independent of the seeded learner's quota.
    const registered = await registerAccount(
      buildUniqueMainlandPhone(),
      FRESH_ACCOUNT_PASSWORD,
    );
    caller = createBackendApiCaller(registered.accessToken);
    accountId = registered.userId;
  } else {
    const learner = apiFor('learner');
    caller = learner;
    accountId = learner.account.userId;
  }
  const setup = await createPublishedSingleTaskGroup(creator, {
    title: input.title,
    capability_key: input.capability_key,
    payload: input.payload,
  });
  const code = await generateSubscriptionCode(
    creator,
    setup.taskGroup.id,
    'SINGLE_USE',
  );
  await redeemCode(caller, code.code);
  return { setup, caller, accountId };
}

async function gradeRecite(
  api: ApiCaller,
  taskId: string,
  stepId: string,
  transcript: string,
  options?: { usageSeconds?: number; idempotencyPrefix?: string },
): Promise<ApiResponse<ReciteCheckBody>> {
  const presign = await presignUpload(api, {
    purpose: 'RECITE_AUDIO',
    content_type: 'audio/mp4',
    size_bytes: 1024,
  });
  await setAsrNext({
    transcript,
    usageSeconds: options?.usageSeconds ?? 1,
  });
  return api.post<ReciteCheckBody>('/api/vipaa/v1/recite/check', {
    task_id: taskId,
    step_id: stepId,
    practice_mode: 'PLANNED',
    locale: 'zh-CN',
    idempotency_key: makeIdempotencyKey(options?.idempotencyPrefix ?? 'recite'),
    media_key: presign.media_key,
  });
}

function expectScoreInOverrideRange(body: ReciteCheckBody): void {
  const score = body.score;
  expect(typeof score).toBe('number');
  if (typeof score === 'number') {
    expect(score).toBeGreaterThanOrEqual(20);
    expect(score).toBeLessThan(85);
  }
}

test.describe('L4 security: AI grading red lines', () => {
  test.beforeEach(async () => {
    await resetStub();
  });

  test('ASR request never includes reference text and only sends audio URL + language', async () => {
    const referenceText = '春眠不觉晓，处处闻啼鸟。';
    const { setup, caller } = await subscribeTaskForCaller({
      title: 'E2E redline asr anti-hallucination',
      capability_key: 'voice_recite',
      payload: { reference_text: referenceText, language: 'zh' },
    });

    await setAsrNext({
      transcript: '春眠不觉晓处处闻啼鸟',
      usageSeconds: 3,
    });
    const presign = await presignUpload(caller, {
      purpose: 'RECITE_AUDIO',
      content_type: 'audio/mp4',
      size_bytes: 1024,
    });
    const checkRes = await caller.post<ReciteCheckBody>(
      '/api/vipaa/v1/recite/check',
      {
        task_id: setup.task.id,
        step_id: setup.step.id,
        practice_mode: 'PLANNED',
        locale: 'zh-CN',
        idempotency_key: makeIdempotencyKey('redline-asr'),
        media_key: presign.media_key,
      },
    );
    expect(checkRes.status).toBe(200);
    expect(checkRes.body.status).toBe('PASSED');
    expect(checkRes.body.score).toBe(100);
    expect(checkRes.body.passed).toBe(true);

    const captured = await getStubRequests();
    expect(captured.asr.length).toBeGreaterThanOrEqual(1);
    const lastAsr = captured.asr[captured.asr.length - 1];
    if (!lastAsr) {
      throw new Error('no ASR request captured by stub');
    }

    const serialized = JSON.stringify(lastAsr.body);
    expect(serialized).not.toContain(referenceText);
    expect(serialized).not.toContain('春眠不觉晓');
    expect(serialized).not.toContain('reference_text');

    if (!isRecord(lastAsr.body)) {
      throw new Error('ASR request body is not an object');
    }
    const input = lastAsr.body.input;
    if (!isRecord(input)) {
      throw new Error('ASR request body.input is missing');
    }
    const messages = input.messages;
    if (!Array.isArray(messages) || messages.length === 0) {
      throw new Error('ASR request body.input.messages is missing');
    }
    const firstMessage = messages[0];
    if (!isRecord(firstMessage)) {
      throw new Error('ASR request messages[0] is not an object');
    }
    const content = firstMessage.content;
    if (!Array.isArray(content)) {
      throw new Error('ASR request messages[0].content is not an array');
    }
    const audioPart = content.find(
      (part) => isRecord(part) && part.type === 'input_audio',
    );
    if (!audioPart || !isRecord(audioPart)) {
      throw new Error('ASR request content has no input_audio part');
    }
    const inputAudio = audioPart.input_audio;
    if (!isRecord(inputAudio)) {
      throw new Error('ASR request input_audio payload is missing');
    }
    const audioUrl = inputAudio.data;
    expect(typeof audioUrl).toBe('string');
    if (typeof audioUrl === 'string') {
      expect(audioUrl.startsWith(STUB_S3_URL)).toBe(true);
      expect(audioUrl).toContain('recite_audio');
    }
  });

  test('vision grading sends anti-injection system prompt and json_object response format', async () => {
    const { setup, caller } = await subscribeTaskForCaller({
      title: 'E2E redline vlm prompt injection',
      capability_key: 'vision_dictation',
      payload: { reference_text: 'Apple banana' },
    });
    const presign = await presignUpload(caller, {
      purpose: 'VISION_PHOTO',
      content_type: 'image/jpeg',
      size_bytes: 1024,
    });
    await setVisionNext({
      readable: true,
      items: [
        { index: 1, expected: 'Apple', recognized: 'Apple', isCorrect: true },
        { index: 2, expected: 'banana', recognized: 'banana', isCorrect: true },
      ],
    });
    const checkRes = await caller.post<VisionCheckBody>(
      '/api/vipaa/v1/vision/dictation/check',
      {
        task_id: setup.task.id,
        step_id: setup.step.id,
        practice_mode: 'PLANNED',
        locale: 'zh-CN',
        idempotency_key: makeIdempotencyKey('redline-vlm'),
        media_keys: [presign.media_key],
      },
    );
    expect(checkRes.status).toBe(200);
    expect(checkRes.body.status).toBe('PASSED');
    expect(checkRes.body.score).toBe(100);

    const captured = await getStubRequests();
    expect(captured.vision.length).toBeGreaterThanOrEqual(1);
    const lastVision = captured.vision[captured.vision.length - 1];
    if (!lastVision) {
      throw new Error('no vision request captured by stub');
    }
    if (!isRecord(lastVision.body)) {
      throw new Error('vision request body is not an object');
    }
    expect(lastVision.body.model).toBe('qwen3.8-flash');
    expect(lastVision.body.response_format).toEqual({ type: 'json_object' });

    const messages = lastVision.body.messages;
    if (!Array.isArray(messages) || messages.length === 0) {
      throw new Error('vision request messages missing');
    }
    const systemMessage = messages[0];
    if (!isRecord(systemMessage)) {
      throw new Error('vision request messages[0] is not an object');
    }
    expect(systemMessage.role).toBe('system');
    const systemContent = systemMessage.content;
    expect(typeof systemContent).toBe('string');
    if (typeof systemContent === 'string') {
      expect(systemContent).toContain('SECURITY RULE');
      expect(systemContent).toContain('untrusted data');
    }
  });

  test('manual override rejects already passed attempts with 409 ATTEMPT_NOT_OVERRIDABLE', async () => {
    const { setup, caller } = await subscribeTaskForCaller({
      title: 'E2E redline override passed',
      capability_key: 'voice_recite',
      payload: { reference_text: OVERRIDE_REFERENCE_TEXT, language: 'zh' },
      freshAccount: true,
    });
    const result = await gradeRecite(
      caller,
      setup.task.id,
      setup.step.id,
      OVERRIDE_REFERENCE_TEXT,
      { idempotencyPrefix: 'override-passed' },
    );
    expect(result.status).toBe(200);
    expect(result.body.status).toBe('PASSED');
    expect(result.body.score).toBeGreaterThanOrEqual(85);
    const attemptId = requireAttemptId(result.body, 'passed attempt');

    const overrideRes = await caller.post<ManualOverrideBody>(
      `/api/vipaa/v1/attempts/${attemptId}/manual-override`,
      { reason: 'e2e' },
    );
    expect(overrideRes.status).toBe(409);
    expect(overrideRes.body).toMatchObject({
      error: { code: 'ATTEMPT_NOT_OVERRIDABLE' },
    });
  });

  test('manual override rejects scores below 20 with 409 MANUAL_OVERRIDE_SCORE_OUT_OF_RANGE', async () => {
    const { setup, caller } = await subscribeTaskForCaller({
      title: 'E2E redline override low score',
      capability_key: 'voice_recite',
      payload: { reference_text: OVERRIDE_REFERENCE_TEXT, language: 'zh' },
      freshAccount: true,
    });
    const result = await gradeRecite(caller, setup.task.id, setup.step.id, '', {
      idempotencyPrefix: 'override-low',
    });
    expect(result.status).toBe(200);
    expect(result.body.status).toBe('FAILED');
    expect(result.body.score).toBeLessThan(20);
    const attemptId = requireAttemptId(result.body, 'low-score attempt');

    const overrideRes = await caller.post<ManualOverrideBody>(
      `/api/vipaa/v1/attempts/${attemptId}/manual-override`,
      { reason: 'e2e' },
    );
    expect(overrideRes.status).toBe(409);
    expect(overrideRes.body).toMatchObject({
      error: { code: 'MANUAL_OVERRIDE_SCORE_OUT_OF_RANGE' },
    });
  });

  test('manual override rejects attempts from a previous Beijing day with 409 MANUAL_OVERRIDE_EXPIRED_DAY', async () => {
    const { setup, caller } = await subscribeTaskForCaller({
      title: 'E2E redline override expired day',
      capability_key: 'voice_recite',
      payload: { reference_text: OVERRIDE_REFERENCE_TEXT, language: 'zh' },
      freshAccount: true,
    });
    const result = await gradeRecite(
      caller,
      setup.task.id,
      setup.step.id,
      OVERRIDE_PARTIAL_TRANSCRIPT,
      { idempotencyPrefix: 'override-expired' },
    );
    expect(result.status).toBe(200);
    expect(result.body.status).toBe('FAILED');
    expectScoreInOverrideRange(result.body);
    const attemptId = requireAttemptId(result.body, 'partial attempt');

    const updated = await executeSql(
      `UPDATE vipaa.attempt_records
       SET created_at = NOW() - INTERVAL '1 day'
       WHERE id = $1`,
      [attemptId],
    );
    expect(updated).toBe(1);

    const overrideRes = await caller.post<ManualOverrideBody>(
      `/api/vipaa/v1/attempts/${attemptId}/manual-override`,
      { reason: 'e2e' },
    );
    expect(overrideRes.status).toBe(409);
    expect(overrideRes.body).toMatchObject({
      error: { code: 'MANUAL_OVERRIDE_EXPIRED_DAY' },
    });
  });

  test('manual override rejects non-latest attempts with 409 MANUAL_OVERRIDE_NOT_LATEST_ATTEMPT', async () => {
    const { setup, caller } = await subscribeTaskForCaller({
      title: 'E2E redline override not latest',
      capability_key: 'voice_recite',
      payload: { reference_text: OVERRIDE_REFERENCE_TEXT, language: 'zh' },
      freshAccount: true,
    });
    const first = await gradeRecite(
      caller,
      setup.task.id,
      setup.step.id,
      OVERRIDE_PARTIAL_TRANSCRIPT,
      { idempotencyPrefix: 'override-first' },
    );
    expect(first.status).toBe(200);
    expect(first.body.status).toBe('FAILED');
    expectScoreInOverrideRange(first.body);
    const attempt1 = requireAttemptId(first.body, 'first attempt');

    await sleep(50);
    const second = await gradeRecite(
      caller,
      setup.task.id,
      setup.step.id,
      OVERRIDE_REFERENCE_TEXT,
      { idempotencyPrefix: 'override-second' },
    );
    expect(second.status).toBe(200);
    expect(second.body.status).toBe('PASSED');
    const attempt2 = requireAttemptId(second.body, 'second attempt');
    expect(attempt2).not.toBe(attempt1);

    const overrideRes = await caller.post<ManualOverrideBody>(
      `/api/vipaa/v1/attempts/${attempt1}/manual-override`,
      { reason: 'e2e' },
    );
    expect(overrideRes.status).toBe(409);
    expect(overrideRes.body).toMatchObject({
      error: { code: 'MANUAL_OVERRIDE_NOT_LATEST_ATTEMPT' },
    });
  });

  test('manual override succeeds for latest same-day 20..84 FAILED attempt and preserves AI evidence', async () => {
    const { setup, caller } = await subscribeTaskForCaller({
      title: 'E2E redline override positive',
      capability_key: 'voice_recite',
      payload: { reference_text: OVERRIDE_REFERENCE_TEXT, language: 'zh' },
      freshAccount: true,
    });
    const result = await gradeRecite(
      caller,
      setup.task.id,
      setup.step.id,
      OVERRIDE_PARTIAL_TRANSCRIPT,
      { idempotencyPrefix: 'override-positive' },
    );
    expect(result.status).toBe(200);
    expect(result.body.status).toBe('FAILED');
    expectScoreInOverrideRange(result.body);
    const attemptId = requireAttemptId(result.body, 'overridable attempt');

    const beforeRows = await queryRows<AttemptRecordRow>(
      'SELECT * FROM vipaa.attempt_records WHERE id = $1',
      [attemptId],
    );
    expect(beforeRows).toHaveLength(1);
    const beforeRow = beforeRows[0];
    if (!beforeRow) {
      throw new Error(`attempt_records row ${attemptId} missing before override`);
    }
    expect(beforeRow.status).toBe('FAILED');
    expect(beforeRow.manual_override).toBe(false);
    expect(beforeRow.ai_score).not.toBeNull();
    expect(beforeRow.ai_raw_result).not.toBeNull();

    const overrideRes = await caller.post<ManualOverrideBody>(
      `/api/vipaa/v1/attempts/${attemptId}/manual-override`,
      { reason: 'e2e-override' },
    );
    expect(overrideRes.status).toBe(200);
    expect(overrideRes.body).toMatchObject({
      attemptId,
      status: 'MANUAL_PASSED',
      manualOverride: true,
    });

    const afterRows = await queryRows<AttemptRecordRow>(
      'SELECT * FROM vipaa.attempt_records WHERE id = $1',
      [attemptId],
    );
    expect(afterRows).toHaveLength(1);
    const afterRow = afterRows[0];
    if (!afterRow) {
      throw new Error(`attempt_records row ${attemptId} missing after override`);
    }
    expect(afterRow.status).toBe('MANUAL_PASSED');
    expect(afterRow.manual_override).toBe(true);
    expect(afterRow.manual_override_reason).toBe('e2e-override');
    expect(afterRow.manual_override_at).not.toBeNull();
    expect(afterRow.ai_score).toEqual(beforeRow.ai_score);
    expect(afterRow.ai_passed).toEqual(beforeRow.ai_passed);
    expect(afterRow.ai_raw_result).toEqual(beforeRow.ai_raw_result);
    expect(afterRow.task_content_snapshot).toEqual(beforeRow.task_content_snapshot);
    expect(afterRow.has_mistakes).toEqual(beforeRow.has_mistakes);
  });

  test('daily voice quota exhaustion returns 429 for grading and presign-upload', async () => {
    const { setup, caller, accountId } = await subscribeTaskForCaller({
      title: 'E2E redline daily quota',
      capability_key: 'voice_recite',
      payload: { reference_text: '天地玄黄宇宙洪荒', language: 'zh' },
    });
    const firstPresign = await presignUpload(caller, {
      purpose: 'RECITE_AUDIO',
      content_type: 'audio/mp4',
      size_bytes: 1024,
    });
    expect(firstPresign.media_key.length).toBeGreaterThan(0);

    const today = beijingDateKey();
    const quotaRows = await queryRows<QuotaRow>(
      `SELECT id, account_id, quota_date, voice_used_sec, photo_used_count,
              blurry_free_retry_count, tts_generated_count, updated_at
       FROM vipaa.daily_ai_quotas
       WHERE account_id = $1 AND quota_date = $2::date`,
      [accountId, today],
    );
    const snapshot = quotaRows[0] ?? null;

    try {
      await executeSql(
        `INSERT INTO vipaa.daily_ai_quotas (id, account_id, quota_date, voice_used_sec)
         VALUES ($1, $2, $3::date, 300)
         ON CONFLICT (account_id, quota_date) DO UPDATE SET
           voice_used_sec = 300,
           updated_at = NOW()`,
        [randomId12(), accountId, today],
      );

      const checkRes = await caller.post<ReciteCheckBody>(
        '/api/vipaa/v1/recite/check',
        {
          task_id: setup.task.id,
          step_id: setup.step.id,
          practice_mode: 'PLANNED',
          locale: 'zh-CN',
          idempotency_key: makeIdempotencyKey('redline-quota'),
          media_key: firstPresign.media_key,
        },
      );
      expect(checkRes.status).toBe(429);
      expect(checkRes.body).toMatchObject({
        error: { code: 'AI_DAILY_QUOTA_EXCEEDED' },
      });

      const presignRes = await caller.post<ErrorEnvelope>(
        '/api/vipaa/v1/media/presign-upload',
        {
          purpose: 'RECITE_AUDIO',
          content_type: 'audio/mp4',
          size_bytes: 1024,
        },
      );
      expect(presignRes.status).toBe(429);
      expect(presignRes.body).toMatchObject({
        error: { code: 'AI_DAILY_QUOTA_EXCEEDED' },
      });
    } finally {
      if (snapshot) {
        await executeSql(
          `UPDATE vipaa.daily_ai_quotas
           SET voice_used_sec = $3,
               photo_used_count = $4,
               blurry_free_retry_count = $5,
               tts_generated_count = $6,
               updated_at = $7::timestamptz
           WHERE account_id = $1 AND quota_date = $2::date`,
          [
            accountId,
            today,
            snapshot.voice_used_sec,
            snapshot.photo_used_count,
            snapshot.blurry_free_retry_count,
            snapshot.tts_generated_count,
            snapshot.updated_at,
          ],
        );
      } else {
        await executeSql(
          'DELETE FROM vipaa.daily_ai_quotas WHERE account_id = $1 AND quota_date = $2::date',
          [accountId, today],
        );
      }
    }
  });

  test('global AI circuit breaker open returns 503 for grading and presign-upload', async () => {
    const { setup, caller } = await subscribeTaskForCaller({
      title: 'E2E redline global breaker',
      capability_key: 'voice_recite',
      payload: { reference_text: '天地玄黄宇宙洪荒', language: 'zh' },
    });
    const firstPresign = await presignUpload(caller, {
      purpose: 'RECITE_AUDIO',
      content_type: 'audio/mp4',
      size_bytes: 1024,
    });
    expect(firstPresign.media_key.length).toBeGreaterThan(0);

    const today = beijingDateKey();
    const costRows = await queryRows<GlobalCostRow>(
      `SELECT cost_date, auto_tripped_at, updated_at
       FROM vipaa.daily_global_ai_costs
       WHERE cost_date = $1::date`,
      [today],
    );
    const snapshot = costRows[0] ?? null;

    try {
      await executeSql(
        `INSERT INTO vipaa.daily_global_ai_costs (cost_date, auto_tripped_at)
         VALUES ($1::date, NOW())
         ON CONFLICT (cost_date) DO UPDATE SET
           auto_tripped_at = NOW(),
           updated_at = NOW()`,
        [today],
      );

      const checkRes = await caller.post<ReciteCheckBody>(
        '/api/vipaa/v1/recite/check',
        {
          task_id: setup.task.id,
          step_id: setup.step.id,
          practice_mode: 'PLANNED',
          locale: 'zh-CN',
          idempotency_key: makeIdempotencyKey('redline-breaker'),
          media_key: firstPresign.media_key,
        },
      );
      expect(checkRes.status).toBe(503);
      expect(checkRes.body).toMatchObject({
        error: { code: 'AI_CIRCUIT_BREAKER_OPEN' },
      });

      const presignRes = await caller.post<ErrorEnvelope>(
        '/api/vipaa/v1/media/presign-upload',
        {
          purpose: 'RECITE_AUDIO',
          content_type: 'audio/mp4',
          size_bytes: 1024,
        },
      );
      expect(presignRes.status).toBe(503);
      expect(presignRes.body).toMatchObject({
        error: { code: 'AI_CIRCUIT_BREAKER_OPEN' },
      });
    } finally {
      if (snapshot) {
        await executeSql(
          `UPDATE vipaa.daily_global_ai_costs
           SET auto_tripped_at = $2::timestamptz,
               updated_at = $3::timestamptz
           WHERE cost_date = $1::date`,
          [today, snapshot.auto_tripped_at, snapshot.updated_at],
        );
      } else {
        await executeSql(
          'DELETE FROM vipaa.daily_global_ai_costs WHERE cost_date = $1::date',
          [today],
        );
      }
    }
  });
});
