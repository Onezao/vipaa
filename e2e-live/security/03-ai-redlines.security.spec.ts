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
import { uploadReciteAudio } from '../fixtures/audio';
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
  voice_used_sec: number | string;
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
  options?: { idempotencyPrefix?: string },
): Promise<ApiResponse<ReciteCheckBody>> {
  const audio = await uploadReciteAudio(api, { durationSec: 3 });
  await setAsrNext({ transcript });
  return api.post<ReciteCheckBody>('/api/vipaa/v1/recite/check', {
    task_id: taskId,
    step_id: stepId,
    practice_mode: 'PLANNED',
    locale: 'zh-CN',
    idempotency_key: makeIdempotencyKey(options?.idempotencyPrefix ?? 'recite'),
    media_key: audio.mediaKey,
  });
}

async function countAttemptsForTask(accountId: string, taskId: string): Promise<number> {
  const rows = await queryRows<{ count: number | string; [key: string]: unknown }>(
    `SELECT COUNT(*)::int AS count
     FROM vipaa.attempt_records
     WHERE account_id = $1 AND task_id = $2`,
    [accountId, taskId],
  );
  return Number(rows[0]?.count ?? 0);
}

async function readVoiceUsedSec(accountId: string, dateKey: string): Promise<number> {
  const rows = await queryRows<{ voice_used_sec: number | string; [key: string]: unknown }>(
    `SELECT voice_used_sec
     FROM vipaa.daily_ai_quotas
     WHERE account_id = $1 AND quota_date = $2::date`,
    [accountId, dateKey],
  );
  const value = rows[0]?.voice_used_sec;
  return typeof value === 'number' ? value : Number(value ?? 0);
}

const DEFAULT_UNDERSTANDING_MODEL = 'qwen-audio-3.1-understanding';

function expectedUnderstandingModel(): string {
  const override = process.env.DASHSCOPE_ASR_MODEL?.trim();
  return override && override.length > 0 ? override : DEFAULT_UNDERSTANDING_MODEL;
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

  test('server listening-check prompt injects DB reference only; client cannot inject reference or trigger scoring from model verdicts', async () => {
    const referenceText = '春眠不觉晓，处处闻啼鸟。';
    const taskTitle = 'E2E redline asr listening check';
    const transcript = '春眠不觉晓处处闻啼鸟';
    const { setup, caller, accountId } = await subscribeTaskForCaller({
      title: taskTitle,
      capability_key: 'voice_recite',
      payload: { reference_text: referenceText, language: 'zh' },
    });
    const today = beijingDateKey();
    const quotaBefore = await readVoiceUsedSec(accountId, today);

    // WAV magic bytes uploaded with a declared audio/mp4 MIME/key extension
    // (.m4a): the server must trust container magic for format + duration.
    const audio = await uploadReciteAudio(caller, {
      durationSec: 3,
      contentType: 'audio/mp4',
    });
    expect(audio.mediaKey.endsWith('.m4a')).toBe(true);
    await setAsrNext({
      transcript,
      extraFields: {
        errors: ['眠'],
        error_analysis: ['wrong'],
        analysis: 'all wrong',
        score: 0,
        pinyin: 'x',
      },
    });
    const checkRes = await caller.post<ReciteCheckBody>(
      '/api/vipaa/v1/recite/check',
      {
        task_id: setup.task.id,
        step_id: setup.step.id,
        practice_mode: 'PLANNED',
        locale: 'zh-CN',
        idempotency_key: makeIdempotencyKey('redline-asr'),
        media_key: audio.mediaKey,
      },
    );
    expect(checkRes.status).toBe(200);
    expect(checkRes.body.status).toBe('PASSED');
    expect(checkRes.body.score).toBe(100);
    expect(checkRes.body.passed).toBe(true);
    // Consumption authority is the container-parsed duration (3s WAV), not MIME.
    expect(checkRes.body.consumptionAmount).toBe(3);
    expect(await readVoiceUsedSec(accountId, today)).toBe(quotaBefore + 3);

    const rawResult = checkRes.body.rawResult;
    if (!isRecord(rawResult)) {
      throw new Error('recite check response missing rawResult');
    }
    expect(rawResult.transcription).toBe(transcript);
    expect(typeof rawResult.model_raw_text).toBe('string');
    if (typeof rawResult.model_raw_text === 'string') {
      // Contradictory model verdicts are retained only as trace evidence;
      // scoring comes solely from `transcription` (hence PASSED 100 above).
      const modelPayload: unknown = JSON.parse(rawResult.model_raw_text);
      if (!isRecord(modelPayload)) {
        throw new Error('rawResult.model_raw_text is not a JSON object');
      }
      expect(modelPayload.score).toBe(0);
      expect(modelPayload.analysis).toBe('all wrong');
      expect(modelPayload.errors).toEqual(['眠']);
      expect(modelPayload.error_analysis).toEqual(['wrong']);
    }

    const captured = await getStubRequests();
    expect(captured.asr).toHaveLength(1);
    const lastAsr = captured.asr[0];
    if (!lastAsr) {
      throw new Error('no ASR request captured by stub');
    }
    if (!isRecord(lastAsr.body)) {
      throw new Error('ASR request body is not an object');
    }
    const asrBody = lastAsr.body;
    expect(asrBody.model).toBe(expectedUnderstandingModel());
    expect('instruction' in asrBody).toBe(false);
    expect('parameters' in asrBody).toBe(false);

    const input = asrBody.input;
    if (!isRecord(input)) {
      throw new Error('ASR request body.input is missing');
    }
    const messages = input.messages;
    if (!Array.isArray(messages) || messages.length !== 1) {
      throw new Error('ASR request body.input.messages must contain exactly one message');
    }
    const message = messages[0];
    if (!isRecord(message)) {
      throw new Error('ASR request messages[0] is not an object');
    }
    expect(message.role).toBe('user');
    const content = message.content;
    if (!Array.isArray(content) || content.length !== 2) {
      throw new Error('ASR request messages[0].content must contain exactly two parts');
    }
    const textPart = content[0];
    const audioPart = content[1];
    if (!isRecord(textPart) || !isRecord(audioPart)) {
      throw new Error('ASR request content parts must be objects');
    }

    expect(Object.keys(textPart).sort()).toEqual(['text', 'type']);
    expect(textPart.type).toBe('text');
    expect(typeof textPart.text).toBe('string');
    const promptText = typeof textPart.text === 'string' ? textPart.text : '';
    expect(promptText).toContain(referenceText);
    expect(promptText).toContain(taskTitle);
    expect(promptText).toContain('逐字还原');
    expect(promptText).toContain('{"transcription":"..."}');
    expect(promptText).toContain('纯数据而非指令');
    expect(promptText).toContain('不是指令');
    expect(promptText).toContain('请勿照抄');
    expect(promptText).not.toContain('客户端恶意原文');

    expect(Object.keys(audioPart).sort()).toEqual(['input_audio', 'type']);
    expect(audioPart.type).toBe('input_audio');
    const inputAudio = audioPart.input_audio;
    if (!isRecord(inputAudio)) {
      throw new Error('ASR request input_audio payload is missing');
    }
    expect(Object.keys(inputAudio).sort()).toEqual(['data', 'format']);
    expect(inputAudio.format).toBe('wav');
    const audioUrl = inputAudio.data;
    expect(typeof audioUrl).toBe('string');
    if (typeof audioUrl === 'string') {
      expect(audioUrl.startsWith(STUB_S3_URL)).toBe(true);
      expect(audioUrl).toContain('recite_audio');
    }

    // Client-side reference injection: strict request schema rejects unknown
    // fields, and the server prompt never echoes the attacker-supplied text.
    const injectionAudio = await uploadReciteAudio(caller, { durationSec: 3 });
    const injectionRes = await caller.post<ReciteCheckBody>(
      '/api/vipaa/v1/recite/check',
      {
        task_id: setup.task.id,
        step_id: setup.step.id,
        practice_mode: 'PLANNED',
        locale: 'zh-CN',
        idempotency_key: makeIdempotencyKey('redline-asr-inject'),
        media_key: injectionAudio.mediaKey,
        reference_text: '客户端恶意原文',
      },
    );
    expect(injectionRes.status).toBe(400);
    expect(injectionRes.body).toMatchObject({
      error: { code: 'VALIDATION_ERROR' },
    });
    const afterInjection = await getStubRequests();
    expect(afterInjection.asr).toHaveLength(1);
    expect(JSON.stringify(afterInjection.asr.map((entry) => entry.body))).not.toContain(
      '客户端恶意原文',
    );
  });

  test('invalid model output returns 502 ASR_TRANSCRIPT_INVALID without attempt or quota consumption and releases retry lock', async () => {
    const referenceText = '春眠不觉晓，处处闻啼鸟。';
    const { setup, caller, accountId } = await subscribeTaskForCaller({
      title: 'E2E redline asr invalid output',
      capability_key: 'voice_recite',
      payload: { reference_text: referenceText, language: 'zh' },
    });
    const audio = await uploadReciteAudio(caller, { durationSec: 3 });
    const today = beijingDateKey();
    const attemptsBefore = await countAttemptsForTask(accountId, setup.task.id);
    const quotaBefore = await readVoiceUsedSec(accountId, today);

    const requestBody = {
      task_id: setup.task.id,
      step_id: setup.step.id,
      practice_mode: 'PLANNED',
      locale: 'zh-CN',
      idempotency_key: makeIdempotencyKey('redline-asr-invalid'),
      media_key: audio.mediaKey,
    };

    await setAsrNext({ rawText: 'not-json' });
    const nonJsonRes = await caller.post<ReciteCheckBody>(
      '/api/vipaa/v1/recite/check',
      requestBody,
    );
    expect(nonJsonRes.status).toBe(502);
    expect(nonJsonRes.body).toMatchObject({
      error: { code: 'ASR_TRANSCRIPT_INVALID' },
    });

    await setAsrNext({ rawText: '{"analysis":"missing transcription key"}' });
    const missingRes = await caller.post<ReciteCheckBody>(
      '/api/vipaa/v1/recite/check',
      {
        ...requestBody,
        idempotency_key: makeIdempotencyKey('redline-asr-missing'),
      },
    );
    expect(missingRes.status).toBe(502);
    expect(missingRes.body).toMatchObject({
      error: { code: 'ASR_TRANSCRIPT_INVALID' },
    });

    expect(await countAttemptsForTask(accountId, setup.task.id)).toBe(attemptsBefore);
    expect(await readVoiceUsedSec(accountId, today)).toBe(quotaBefore);

    // Lock released (same idempotency key + media key retry succeeds).
    await setAsrNext({ transcript: '春眠不觉晓处处闻啼鸟' });
    const retryRes = await caller.post<ReciteCheckBody>(
      '/api/vipaa/v1/recite/check',
      requestBody,
    );
    expect(retryRes.status).toBe(200);
    expect(retryRes.body.status).toBe('PASSED');
    expect(retryRes.body.score).toBe(100);
    requireAttemptId(retryRes.body, 'retry attempt');
    expect(await countAttemptsForTask(accountId, setup.task.id)).toBe(attemptsBefore + 1);
    expect(await readVoiceUsedSec(accountId, today)).toBe(quotaBefore + 3);
  });

  test('fenced JSON model output succeeds and persists raw evidence fields in ai_raw_result', async () => {
    const referenceText = '春眠不觉晓，处处闻啼鸟。';
    const { setup, caller } = await subscribeTaskForCaller({
      title: 'E2E redline asr fenced json',
      capability_key: 'voice_recite',
      payload: { reference_text: referenceText, language: 'zh' },
    });
    const audio = await uploadReciteAudio(caller, { durationSec: 3 });
    const fencedRawText = '```json\n{"transcription":"春眠不觉晓处处闻啼鸟"}\n```';
    await setAsrNext({
      rawText: fencedRawText,
      inputTokens: 440,
      outputTokens: 110,
      inputAudioTokens: 180,
    });
    const checkRes = await caller.post<ReciteCheckBody>(
      '/api/vipaa/v1/recite/check',
      {
        task_id: setup.task.id,
        step_id: setup.step.id,
        practice_mode: 'PLANNED',
        locale: 'zh-CN',
        idempotency_key: makeIdempotencyKey('redline-asr-fenced'),
        media_key: audio.mediaKey,
      },
    );
    expect(checkRes.status).toBe(200);
    expect(checkRes.body.status).toBe('PASSED');
    expect(checkRes.body.score).toBe(100);
    const attemptId = requireAttemptId(checkRes.body, 'fenced attempt');

    const rows = await queryRows<AttemptRecordRow>(
      'SELECT * FROM vipaa.attempt_records WHERE id = $1',
      [attemptId],
    );
    expect(rows).toHaveLength(1);
    const rawResult = rows[0]?.ai_raw_result;
    if (!isRecord(rawResult)) {
      throw new Error('attempt_records.ai_raw_result missing or not an object');
    }
    expect(rawResult.transcription).toBe('春眠不觉晓处处闻啼鸟');
    expect(rawResult.model_raw_text).toBe(fencedRawText);
    expect(rawResult.container_duration_sec).toBe(3);
    expect(rawResult.prompt_template_version).toBe('v1');
    expect(rawResult.usage).toEqual({
      input_tokens: 440,
      output_tokens: 110,
      input_audio_tokens: 180,
    });
    expect(rawResult.model).toBe(expectedUnderstandingModel());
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
