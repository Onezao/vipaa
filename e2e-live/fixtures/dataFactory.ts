/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import crypto from 'node:crypto';
import {
  registerAccount,
  type ApiCaller,
  type ApiResponse,
  type RegisteredAccount,
} from '../helpers/api';
import { executeSql, withDbClient } from '../helpers/db';

export type TaskGroupCategory = 'SPACED_REPETITION' | 'ONE_TIME';
export type TaskGroupVisibility = 'PRIVATE' | 'PUBLIC';
export type CapabilityKey = 'voice_recite' | 'vision_dictation' | 'vision_blanks';
export type SubscriptionCodeType = 'SINGLE_USE' | 'LIMITED_SHARED';

export interface TaskGroupRow {
  id: string;
  title: string;
  category: TaskGroupCategory;
  status: string;
  visibility?: TaskGroupVisibility;
  creator_account_id?: string;
  active_task_count?: number;
  subscriber_count?: number;
  is_official_starter?: boolean;
  [key: string]: unknown;
}

export interface CreatorGroupListResult {
  groups: TaskGroupRow[];
}

export interface TaskStepRow {
  id: string;
  task_id: string;
  step_order: number;
  capability_key?: CapabilityKey;
  payload: Record<string, unknown>;
  tts_status?: string;
  tts_audio_key?: string | null;
  tts_text_hash?: string | null;
  [key: string]: unknown;
}

export interface TaskRow {
  id: string;
  task_group_id?: string;
  title: string;
  sort_order?: number;
  status?: string;
  steps?: TaskStepRow[];
  [key: string]: unknown;
}

export interface CreateTaskGroupResult {
  taskGroup: TaskGroupRow;
  tasks: TaskRow[];
}

export interface GroupTasksResult {
  taskGroup: TaskGroupRow;
  tasks: TaskRow[];
}

export interface DeleteTaskGroupResult {
  deleted: boolean;
  taskGroupId: string;
}

export interface SubscriptionCodeRow {
  id: string;
  code: string;
  task_group_id?: string;
  code_type?: SubscriptionCodeType;
  status?: string;
  max_uses?: number | null;
  used_count?: number;
  [key: string]: unknown;
}

export interface RedeemCodeResult {
  taskGroupId: string;
  title: string;
  isNewSubscription: boolean;
  isRestored: boolean;
}

export interface SelfSubscribeResult {
  taskGroupId: string;
  isNewSubscription: boolean;
}

export interface JoinStarterGroupResult {
  taskGroupId: string;
  firstTaskId: string | null;
  isNewSubscription: boolean;
}

export interface StudyQueueItem {
  taskId: string;
  taskGroupId: string;
  taskGroupTitle?: string;
  category?: TaskGroupCategory;
  title: string;
  sortOrder?: number;
  bucket?: 'REVIEW' | 'NEW';
  completedReviewRounds?: number;
  nextDueDate?: string | null;
  isPinned?: boolean;
  isDeferredToTail?: boolean;
  [key: string]: unknown;
}

export interface TodayQueueResult {
  studyDate: string;
  reviewItems: StudyQueueItem[];
  newItems: StudyQueueItem[];
  completedCount: number;
  totalCount: number;
  overflowReviewCount?: number;
  canExtraBatch?: boolean;
  allPlannedCleared?: boolean;
  effectiveStudySec?: number;
  dailyNewLimit?: number;
  dailyReviewLimit?: number;
  extraReviewSlots?: number;
  extraNewSlots?: number;
  totalDueReviewCount?: number;
  totalUnstartedNewCount?: number;
  [key: string]: unknown;
}

export interface TaskGroupTaskInput {
  title: string;
  capability_key?: CapabilityKey;
  payload?: Record<string, unknown>;
  reference_text?: string;
  polyphone_overrides?: Record<string, string>;
  estimated_duration_sec?: number | null;
}

export interface CreateTaskGroupInput {
  title: string;
  category?: TaskGroupCategory;
  sub_category?: string | null;
  subject?: string | null;
  group_type?: string | null;
  visibility?: TaskGroupVisibility;
  min_review_rounds?: number;
  publish_immediately?: boolean;
  /** Default first task reference text when `tasks` is omitted. */
  reference_text?: string;
  tasks?: TaskGroupTaskInput[];
}

function expectStatus<T>(
  label: string,
  response: ApiResponse<T>,
  expected: number | readonly number[],
): T {
  const allowed = Array.isArray(expected) ? expected : [expected];
  if (!allowed.includes(response.status)) {
    throw new Error(
      `${label} failed with status ${response.status}: ${JSON.stringify(response.body)}`,
    );
  }
  return response.body;
}

function toApiTaskInput(task: TaskGroupTaskInput): Record<string, unknown> {
  const payload = task.payload ?? { reference_text: task.reference_text ?? task.title };
  return {
    title: task.title,
    capability_key: task.capability_key ?? 'voice_recite',
    payload,
    ...(task.estimated_duration_sec !== undefined
      ? { estimated_duration_sec: task.estimated_duration_sec }
      : {}),
    ...(task.polyphone_overrides !== undefined
      ? { polyphone_overrides: task.polyphone_overrides }
      : {}),
  };
}

export async function createTaskGroup(
  api: ApiCaller,
  input: CreateTaskGroupInput,
): Promise<CreateTaskGroupResult> {
  const tasks: TaskGroupTaskInput[] =
    input.tasks !== undefined
      ? input.tasks
      : [
          {
            title: input.title,
            capability_key: 'voice_recite',
            payload: { reference_text: input.reference_text ?? input.title },
          },
        ];

  const body = {
    title: input.title,
    category: input.category ?? 'SPACED_REPETITION',
    visibility: input.visibility ?? 'PUBLIC',
    ...(input.sub_category !== undefined ? { sub_category: input.sub_category } : {}),
    ...(input.subject !== undefined ? { subject: input.subject } : {}),
    ...(input.group_type !== undefined ? { group_type: input.group_type } : {}),
    ...(input.min_review_rounds !== undefined
      ? { min_review_rounds: input.min_review_rounds }
      : {}),
    ...(input.publish_immediately !== undefined
      ? { publish_immediately: input.publish_immediately }
      : {}),
    tasks: tasks.map(toApiTaskInput),
  };

  const response = await api.post<CreateTaskGroupResult>(
    '/api/vipaa/v1/creator/task-groups',
    body,
  );
  return expectStatus('createTaskGroup', response, 201);
}

export async function fetchCreatorGroups(
  api: ApiCaller,
): Promise<CreatorGroupListResult> {
  const response = await api.get<CreatorGroupListResult>(
    '/api/vipaa/v1/creator/task-groups',
  );
  return expectStatus('fetchCreatorGroups', response, 200);
}

export async function fetchGroupTasks(
  api: ApiCaller,
  groupId: string,
): Promise<GroupTasksResult> {
  const response = await api.get<GroupTasksResult>(
    `/api/vipaa/v1/creator/task-groups/${encodeURIComponent(groupId)}/tasks`,
  );
  return expectStatus('fetchGroupTasks', response, 200);
}

export async function publishTaskGroup(
  api: ApiCaller,
  groupId: string,
): Promise<TaskGroupRow> {
  const response = await api.post<TaskGroupRow>(
    `/api/vipaa/v1/creator/task-groups/${encodeURIComponent(groupId)}/publish`,
  );
  return expectStatus('publishTaskGroup', response, 200);
}

export async function deleteTaskGroup(
  api: ApiCaller,
  groupId: string,
): Promise<DeleteTaskGroupResult> {
  const response = await api.delete<DeleteTaskGroupResult>(
    `/api/vipaa/v1/creator/task-groups/${encodeURIComponent(groupId)}`,
  );
  return expectStatus('deleteTaskGroup', response, 200);
}

export async function generateSubscriptionCode(
  api: ApiCaller,
  groupId: string,
  codeType: SubscriptionCodeType = 'SINGLE_USE',
): Promise<SubscriptionCodeRow> {
  const response = await api.post<SubscriptionCodeRow>(
    `/api/vipaa/v1/creator/task-groups/${encodeURIComponent(groupId)}/codes`,
    { code_type: codeType },
  );
  return expectStatus('generateSubscriptionCode', response, 201);
}

export async function redeemCode(
  api: ApiCaller,
  code: string,
): Promise<RedeemCodeResult> {
  const response = await api.post<RedeemCodeResult>(
    '/api/vipaa/v1/subscriptions/redeem',
    { code },
  );
  return expectStatus('redeemCode', response, 200);
}

export async function selfSubscribe(
  api: ApiCaller,
  groupId: string,
): Promise<SelfSubscribeResult> {
  const response = await api.post<SelfSubscribeResult>(
    `/api/vipaa/v1/creator/task-groups/${encodeURIComponent(groupId)}/self-subscribe`,
  );
  return expectStatus('selfSubscribe', response, 200);
}

export async function joinStarterGroup(
  api: ApiCaller,
  groupId: string,
): Promise<JoinStarterGroupResult> {
  const response = await api.post<JoinStarterGroupResult>(
    `/api/vipaa/v1/starter-groups/${encodeURIComponent(groupId)}/join`,
  );
  return expectStatus('joinStarterGroup', response, 200);
}

export async function getTodayQueue(api: ApiCaller): Promise<TodayQueueResult> {
  const response = await api.get<TodayQueueResult>('/api/vipaa/v1/study/today-queue');
  return expectStatus('getTodayQueue', response, 200);
}

export function beijingDateKey(date: Date = new Date()): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(date);
}

/**
 * Upsert `vipaa.system_configs (config_key, config_value)` and return the previous
 * raw JSON value (or `undefined` when the key did not exist) so tests can restore it.
 *
 * Note: the backend caches runtime system configs briefly (QuotaAndBreakerService ~4s,
 * auth-core SystemConfigService up to the current minute), so allow for cache TTL when
 * asserting effects that depend on a freshly written value.
 */
export async function setSystemConfig(key: string, value: unknown): Promise<unknown> {
  return withDbClient(async (client) => {
    const previous = await client.query<{ config_value: unknown }>(
      'SELECT config_value FROM vipaa.system_configs WHERE config_key = $1',
      [key],
    );
    const previousValue = previous.rows[0]?.config_value;

    await client.query(
      `INSERT INTO vipaa.system_configs (config_key, config_value, updated_by, updated_at)
       VALUES ($1, $2::jsonb, $3, NOW())
       ON CONFLICT (config_key) DO UPDATE SET
         config_value = EXCLUDED.config_value,
         updated_by = EXCLUDED.updated_by,
         updated_at = NOW()`,
      [key, JSON.stringify(value), 'e2e-live'],
    );

    return previousValue;
  });
}

/**
 * Promote an existing account profile to permanent root admin (test-only).
 * Callers must ensure the `vipaa.user_profiles` row exists first (for example by
 * calling `GET /api/vipaa/v1/me/profile`); throws if no row was updated.
 */
export async function setPermanentRootAdmin(accountId: string): Promise<void> {
  const updated = await executeSql(
    `UPDATE vipaa.user_profiles
     SET is_permanent_root_admin = TRUE
     WHERE account_id = $1`,
    [accountId],
  );
  if (updated !== 1) {
    throw new Error(
      `setPermanentRootAdmin: expected to update 1 vipaa.user_profiles row for account ${accountId}, updated ${updated}`,
    );
  }
}

export async function makeReviewDue(
  accountId: string,
  taskId: string,
  dateKey: string,
): Promise<number> {
  return executeSql(
    `UPDATE vipaa.task_progress
     SET next_due_date = $3
     WHERE account_id = $1 AND task_id = $2`,
    [accountId, taskId, dateKey],
  );
}

export interface PublishedTaskGroupSetup {
  taskGroup: TaskGroupRow;
  task: TaskRow;
  step: TaskStepRow;
}

/**
 * Create a single-task group as `api`, publish it, and return the first
 * task + step (with ids) so security specs can target grading/study routes.
 */
export async function createPublishedSingleTaskGroup(
  api: ApiCaller,
  input: {
    title: string;
    capability_key: CapabilityKey;
    payload: Record<string, unknown>;
  },
): Promise<PublishedTaskGroupSetup> {
  const created = await createTaskGroup(api, {
    title: input.title,
    tasks: [
      {
        title: input.title,
        capability_key: input.capability_key,
        payload: input.payload,
      },
    ],
  });
  const taskGroup = await publishTaskGroup(api, created.taskGroup.id);
  const groupTasks = await fetchGroupTasks(api, created.taskGroup.id);
  const task = groupTasks.tasks[0];
  if (!task) {
    throw new Error(
      `createPublishedSingleTaskGroup: no task returned for group ${created.taskGroup.id}`,
    );
  }
  const step = task.steps?.[0];
  if (!step) {
    throw new Error(
      `createPublishedSingleTaskGroup: no step returned for task ${task.id}`,
    );
  }
  return { taskGroup, task, step };
}

export type MediaUploadPurpose = 'RECITE_AUDIO' | 'VISION_PHOTO' | 'AVATAR';

export interface PresignUploadInput {
  purpose: MediaUploadPurpose;
  content_type: string;
  size_bytes: number;
}

export interface PresignUploadResult {
  media_key: string;
  upload_url: string;
  expires_in_sec: number;
  placeholder_id: string | null;
  [key: string]: unknown;
}

export async function presignUpload(
  api: ApiCaller,
  input: PresignUploadInput,
): Promise<PresignUploadResult> {
  const response = await api.post<PresignUploadResult>(
    '/api/vipaa/v1/media/presign-upload',
    input,
  );
  return expectStatus('presignUpload', response, 200);
}

export const FRESH_ACCOUNT_PASSWORD = 'E2ePassw0rd!';

const usedFreshPhones = new Set<string>();

/**
 * Generate a unique 11-digit mainland mobile number (`^1[3-9]\d{9}$`), unique
 * within this process so disposable accounts never collide.
 */
export function buildUniqueMainlandPhone(): string {
  for (;;) {
    const secondDigit = crypto.randomInt(3, 10);
    const rest = Array.from({ length: 9 }, () => crypto.randomInt(0, 10)).join('');
    const phone = `1${secondDigit}${rest}`;
    if (!usedFreshPhones.has(phone)) {
      usedFreshPhones.add(phone);
      return phone;
    }
  }
}

/**
 * Register a brand-new disposable account (unique mainland phone + default E2E
 * password) and log in via API so specs stay isolated from seeded roles and
 * per-account rate limits (e.g. redeem 10/min).
 */
export async function createFreshAccount(
  password: string = FRESH_ACCOUNT_PASSWORD,
): Promise<RegisteredAccount> {
  return registerAccount(buildUniqueMainlandPhone(), password);
}

let idempotencySequence = 0;

/** Build a unique idempotency key (<= 64 chars) for grading requests. */
export function makeIdempotencyKey(prefix: string): string {
  idempotencySequence += 1;
  const suffix = `${Date.now().toString(36)}${idempotencySequence.toString(36)}${crypto.randomBytes(3).toString('hex')}`;
  return `${prefix}-${suffix}`.slice(0, 64);
}

/** Short unique suffix for titles / batch ids within a test run. */
export function uniqueSuffix(): string {
  return `${Date.now().toString(36)}${crypto.randomBytes(2).toString('hex')}`;
}

/** Add whole days to a Beijing `YYYY-MM-DD` date key. */
export function addDaysToBeijingDate(dateKey: string, days: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!match) {
    throw new Error(`Invalid Beijing date key: ${dateKey}`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const shifted = new Date(Date.UTC(year, month - 1, day) + days * 24 * 60 * 60 * 1000);
  return beijingDateKey(shifted);
}
