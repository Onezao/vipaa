/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { randomInt } from 'node:crypto';
import type {
  AccountStatus,
  AttemptRecordRow,
  AttemptStatus,
  CapabilityKey,
  DailyStudyStatRow,
  HeatmapLevel,
  LocaleCode,
  PracticeMode,
  QuotaSource,
  StepRole,
  SubscriptionCodeRow,
  SubscriptionCodeStatus,
  SubscriptionCodeType,
  SubscriptionRow,
  SubscriptionStatus,
  TakedownReason,
  TaskGroupCategory,
  TaskGroupRow,
  TaskGroupStatus,
  TaskGroupVisibility,
  TaskProgressRow,
  TaskProgressStatus,
  TaskRow,
  TaskStatus,
  TaskStepRow,
  TtsStatus,
  UserProfileRow,
} from '../../../src/types/index.js';

export const SEED_NOW = new Date('2026-12-20T08:00:00.000Z');

const SHORT_ID_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const SUBSCRIPTION_CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

export interface SeedQueryable {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
}

function randomToken(length: number, alphabet: string): string {
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += alphabet[randomInt(0, alphabet.length)];
  }
  return out;
}

export function makeShortId(prefix: string): string {
  const cleaned = prefix.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
  const remaining = Math.max(0, 12 - cleaned.length);
  return `${cleaned}${randomToken(remaining, SHORT_ID_ALPHABET)}`.slice(0, 12);
}

export function makeSubscriptionCode(): string {
  return randomToken(8, SUBSCRIPTION_CODE_ALPHABET);
}

function requireRow<T>(rows: T[], label: string): T {
  const row = rows[0];
  if (!row) {
    throw new Error(`SEED_${label}_FAILED`);
  }
  return row;
}

function toJson(value: unknown): string {
  return JSON.stringify(value);
}

// ---------------------------------------------------------------------------
// User Profiles
// ---------------------------------------------------------------------------

export interface SeedUserProfileInput {
  accountId?: string;
  accountStatus?: AccountStatus;
  nickname?: string | null;
  locale?: LocaleCode;
  dailyNewLimit?: number;
  dailyReviewLimit?: number;
  fuzzyPinyinEnabled?: boolean;
  isCreatorWhitelisted?: boolean;
  isPermanentRootAdmin?: boolean;
  now?: Date;
}

export async function seedUserProfile(
  db: SeedQueryable,
  input: SeedUserProfileInput = {},
): Promise<UserProfileRow> {
  const accountId = input.accountId ?? makeShortId('ACC');
  const now = input.now ?? SEED_NOW;
  const rows = await db.query<UserProfileRow>(
    `INSERT INTO vipaa.user_profiles (
       account_id, account_status, nickname, locale,
       daily_new_limit, daily_review_limit, fuzzy_pinyin_enabled,
       is_creator_whitelisted, is_permanent_root_admin, created_at, updated_at
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     RETURNING *`,
    [
      accountId,
      input.accountStatus ?? 'ACTIVE',
      input.nickname ?? 'Seed User',
      input.locale ?? 'en-US',
      input.dailyNewLimit ?? 2,
      input.dailyReviewLimit ?? 5,
      input.fuzzyPinyinEnabled ?? false,
      input.isCreatorWhitelisted ?? false,
      input.isPermanentRootAdmin ?? false,
      now,
      now,
    ],
  );
  return requireRow(rows, 'USER_PROFILE');
}

// ---------------------------------------------------------------------------
// Task Groups
// ---------------------------------------------------------------------------

export interface SeedTaskGroupInput {
  id?: string;
  creatorAccountId: string;
  title?: string;
  category?: TaskGroupCategory;
  subCategory?: string | null;
  subject?: string | null;
  groupType?: string | null;
  visibility?: TaskGroupVisibility;
  minReviewRounds?: number;
  stepTemplateKey?: string;
  status?: TaskGroupStatus;
  takedownReason?: TakedownReason | null;
  subscriberCount?: number;
  activeTaskCount?: number;
  isOfficialStarter?: boolean;
  latestTaskAddedAt?: Date | null;
  now?: Date;
}

export async function seedTaskGroup(
  db: SeedQueryable,
  input: SeedTaskGroupInput,
): Promise<TaskGroupRow> {
  const id = input.id ?? makeShortId('GRP');
  const now = input.now ?? SEED_NOW;
  const rows = await db.query<TaskGroupRow>(
    `INSERT INTO vipaa.task_groups (
       id, creator_account_id, title, category, sub_category, subject, group_type,
       visibility, min_review_rounds, step_template_key, status, takedown_reason,
       subscriber_count, active_task_count, is_official_starter, latest_task_added_at,
       created_at, updated_at
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)
     RETURNING *`,
    [
      id,
      input.creatorAccountId,
      input.title ?? 'Seed Group',
      input.category ?? 'SPACED_REPETITION',
      input.subCategory ?? null,
      input.subject ?? 'OTHER',
      input.groupType ?? null,
      input.visibility ?? 'PRIVATE',
      input.minReviewRounds ?? 5,
      input.stepTemplateKey ?? 'SINGLE_STEP',
      input.status ?? 'DRAFT',
      input.takedownReason ?? null,
      input.subscriberCount ?? 0,
      input.activeTaskCount ?? 0,
      input.isOfficialStarter ?? false,
      input.latestTaskAddedAt ?? null,
      now,
      now,
    ],
  );
  return requireRow(rows, 'TASK_GROUP');
}

// ---------------------------------------------------------------------------
// Tasks + Task Steps
// ---------------------------------------------------------------------------

export interface SeedTaskStepInput {
  id?: string;
  stepOrder?: number;
  stepRole?: StepRole;
  capabilityKey?: CapabilityKey;
  payload?: Record<string, unknown>;
  ttsAudioKey?: string | null;
  ttsTextHash?: string | null;
  ttsStatus?: TtsStatus;
  ttsRetryHour?: string | null;
  ttsRetryCount?: number;
  now?: Date;
}

export interface SeedTaskWithStepsInput {
  id?: string;
  taskGroupId: string;
  sortOrder?: number;
  title?: string;
  estimatedDurationSec?: number | null;
  status?: TaskStatus;
  contentDedupeHash?: string | null;
  now?: Date;
  steps?: SeedTaskStepInput[];
}

export interface SeedTaskWithStepsResult {
  task: TaskRow;
  steps: TaskStepRow[];
}

export async function seedTaskWithSteps(
  db: SeedQueryable,
  input: SeedTaskWithStepsInput,
): Promise<SeedTaskWithStepsResult> {
  const id = input.id ?? makeShortId('TSK');
  const now = input.now ?? SEED_NOW;
  const taskRows = await db.query<TaskRow>(
    `INSERT INTO vipaa.tasks (
       id, task_group_id, sort_order, title, estimated_duration_sec,
       status, content_dedupe_hash, created_at, updated_at
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     RETURNING *`,
    [
      id,
      input.taskGroupId,
      input.sortOrder ?? 0,
      input.title ?? 'Seed Task',
      input.estimatedDurationSec ?? null,
      input.status ?? 'ACTIVE',
      input.contentDedupeHash ?? null,
      now,
      now,
    ],
  );
  const task = requireRow(taskRows, 'TASK');

  const stepInputs: SeedTaskStepInput[] =
    input.steps !== undefined
      ? input.steps
      : [
          {
            stepOrder: 1,
            stepRole: 'LEARN',
            capabilityKey: 'voice_recite',
            payload: { reference_text: 'Seed reference text', language: 'en' },
          },
        ];

  const steps: TaskStepRow[] = [];
  for (let index = 0; index < stepInputs.length; index += 1) {
    const stepInput = stepInputs[index];
    const stepNow = stepInput.now ?? now;
    const stepRows = await db.query<TaskStepRow>(
      `INSERT INTO vipaa.task_steps (
         id, task_id, step_order, step_role, capability_key, payload,
         tts_audio_key, tts_text_hash, tts_status, tts_retry_hour, tts_retry_count,
         created_at, updated_at
       )
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10, $11, $12, $13)
       RETURNING *`,
      [
        stepInput.id ?? makeShortId('STP'),
        task.id,
        stepInput.stepOrder ?? index + 1,
        stepInput.stepRole ?? 'LEARN',
        stepInput.capabilityKey ?? 'voice_recite',
        toJson(
          stepInput.payload ?? {
            reference_text: 'Seed reference text',
            language: 'en',
          },
        ),
        stepInput.ttsAudioKey ?? null,
        stepInput.ttsTextHash ?? null,
        stepInput.ttsStatus ?? 'DRAFT_ON_DEMAND',
        stepInput.ttsRetryHour ?? null,
        stepInput.ttsRetryCount ?? 0,
        stepNow,
        stepNow,
      ],
    );
    steps.push(requireRow(stepRows, 'TASK_STEP'));
  }

  return { task, steps };
}

// ---------------------------------------------------------------------------
// Subscription Codes + Subscriptions
// ---------------------------------------------------------------------------

export interface SeedSubscriptionCodeInput {
  id?: string;
  taskGroupId: string;
  creatorAccountId: string;
  code?: string;
  codeType?: SubscriptionCodeType;
  maxUses?: number | null;
  usedCount?: number;
  status?: SubscriptionCodeStatus;
  expiresAt?: Date | null;
  now?: Date;
}

export async function seedSubscriptionCode(
  db: SeedQueryable,
  input: SeedSubscriptionCodeInput,
): Promise<SubscriptionCodeRow> {
  const id = input.id ?? makeShortId('COD');
  const codeType = input.codeType ?? 'SINGLE_USE';
  const rows = await db.query<SubscriptionCodeRow>(
    `INSERT INTO vipaa.subscription_codes (
       id, task_group_id, creator_account_id, code, code_type,
       max_uses, used_count, status, expires_at, created_at
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     RETURNING *`,
    [
      id,
      input.taskGroupId,
      input.creatorAccountId,
      input.code ?? makeSubscriptionCode(),
      codeType,
      input.maxUses !== undefined
        ? input.maxUses
        : codeType === 'SINGLE_USE'
          ? 1
          : 100,
      input.usedCount ?? 0,
      input.status ?? 'ACTIVE',
      input.expiresAt ?? null,
      input.now ?? SEED_NOW,
    ],
  );
  return requireRow(rows, 'SUBSCRIPTION_CODE');
}

export interface SeedSubscriptionInput {
  id?: string;
  accountId: string;
  taskGroupId: string;
  sourceCodeId?: string | null;
  status?: SubscriptionStatus;
  isPinned?: boolean;
  pinnedAt?: Date | null;
  lastViewedNewAt?: Date | null;
  now?: Date;
  updatedAt?: Date;
}

export async function seedSubscription(
  db: SeedQueryable,
  input: SeedSubscriptionInput,
): Promise<SubscriptionRow> {
  const id = input.id ?? makeShortId('SUB');
  const now = input.now ?? SEED_NOW;
  const isPinned = input.isPinned ?? false;
  const rows = await db.query<SubscriptionRow>(
    `INSERT INTO vipaa.subscriptions (
       id, account_id, task_group_id, source_code_id, status,
       is_pinned, pinned_at, last_viewed_new_at, created_at, updated_at
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     RETURNING *`,
    [
      id,
      input.accountId,
      input.taskGroupId,
      input.sourceCodeId ?? null,
      input.status ?? 'SUBSCRIBED',
      isPinned,
      input.pinnedAt ?? (isPinned ? now : null),
      input.lastViewedNewAt ?? null,
      now,
      input.updatedAt ?? now,
    ],
  );
  return requireRow(rows, 'SUBSCRIPTION');
}

// ---------------------------------------------------------------------------
// Task Progress
// ---------------------------------------------------------------------------

export interface SeedTaskProgressInput {
  id?: string;
  accountId: string;
  taskGroupId: string;
  taskId: string;
  currentStepOrder?: number;
  status?: TaskProgressStatus;
  completedReviewRounds?: number;
  nextDueDate?: string | null;
  firstFailedDate?: string | null;
  deferredToTailDate?: string | null;
  deferredAt?: Date | null;
  now?: Date;
}

export async function seedTaskProgress(
  db: SeedQueryable,
  input: SeedTaskProgressInput,
): Promise<TaskProgressRow> {
  const id = input.id ?? makeShortId('TPR');
  const now = input.now ?? SEED_NOW;
  const rows = await db.query<TaskProgressRow>(
    `INSERT INTO vipaa.task_progress (
       id, account_id, task_group_id, task_id, current_step_order, status,
       completed_review_rounds, next_due_date, first_failed_date,
       deferred_to_tail_date, deferred_at, created_at, updated_at
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::date, $9::date, $10::date, $11::timestamptz, $12, $13)
     RETURNING *`,
    [
      id,
      input.accountId,
      input.taskGroupId,
      input.taskId,
      input.currentStepOrder ?? 1,
      input.status ?? 'UNSTARTED',
      input.completedReviewRounds ?? 0,
      input.nextDueDate ?? null,
      input.firstFailedDate ?? null,
      input.deferredToTailDate ?? null,
      input.deferredAt ?? null,
      now,
      now,
    ],
  );
  return requireRow(rows, 'TASK_PROGRESS');
}

// ---------------------------------------------------------------------------
// Attempt Records
// ---------------------------------------------------------------------------

export interface SeedAttemptRecordInput {
  id?: string;
  accountId: string;
  taskGroupId: string;
  taskId: string;
  stepId: string;
  capabilityKey?: string;
  practiceMode?: PracticeMode;
  status?: AttemptStatus;
  aiScore?: number | null;
  aiPassed?: boolean | null;
  hasMistakes?: boolean;
  aiRawResult?: Record<string, unknown> | null;
  taskContentSnapshot?: Record<string, unknown>;
  audioDurationSec?: number | null;
  photoCount?: number | null;
  quotaSource?: QuotaSource;
  manualOverride?: boolean;
  manualOverrideReason?: string | null;
  manualOverrideAt?: Date | null;
  idempotencyKey?: string;
  createdAt?: Date;
}

export async function seedAttemptRecord(
  db: SeedQueryable,
  input: SeedAttemptRecordInput,
): Promise<AttemptRecordRow> {
  const id = input.id ?? makeShortId('ATT');
  const createdAt = input.createdAt ?? SEED_NOW;
  const rows = await db.query<AttemptRecordRow>(
    `INSERT INTO vipaa.attempt_records (
       id, account_id, task_group_id, task_id, step_id, capability_key,
       practice_mode, status, ai_score, ai_passed, has_mistakes, ai_raw_result,
       task_content_snapshot, audio_duration_sec, photo_count, quota_source,
       manual_override, manual_override_reason, manual_override_at,
       idempotency_key, created_at
     )
     VALUES (
       $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb,
       $13::jsonb, $14, $15, $16, $17, $18, $19::timestamptz, $20, $21::timestamptz
     )
     RETURNING *`,
    [
      id,
      input.accountId,
      input.taskGroupId,
      input.taskId,
      input.stepId,
      input.capabilityKey ?? 'voice_recite',
      input.practiceMode ?? 'PLANNED',
      input.status ?? 'PASSED',
      input.aiScore !== undefined ? input.aiScore : 90,
      input.aiPassed !== undefined ? input.aiPassed : true,
      input.hasMistakes ?? false,
      input.aiRawResult === undefined || input.aiRawResult === null
        ? null
        : toJson(input.aiRawResult),
      toJson(
        input.taskContentSnapshot ?? {
          title: 'Seed Task',
          reference_text: 'Seed reference text',
        },
      ),
      input.audioDurationSec ?? null,
      input.photoCount ?? null,
      input.quotaSource ?? 'DAILY_FREE',
      input.manualOverride ?? false,
      input.manualOverrideReason ?? null,
      input.manualOverrideAt ?? null,
      input.idempotencyKey ?? `idem_${id}`,
      createdAt,
    ],
  );
  return requireRow(rows, 'ATTEMPT_RECORD');
}

// ---------------------------------------------------------------------------
// Daily Study Stats
// ---------------------------------------------------------------------------

export interface SeedDailyStudyStatInput {
  id?: string;
  accountId: string;
  studyDate: string;
  effectiveStudySec?: number;
  recentHeartbeatBatches?: string[];
  attemptCount?: number;
  plannedCompletedCount?: number;
  plannedReviewCompletedCount?: number;
  plannedNewCompletedCount?: number;
  extraReviewSlots?: number;
  extraNewSlots?: number;
  allPlannedCleared?: boolean;
  heatmapLevel?: HeatmapLevel;
  now?: Date;
}

export async function seedDailyStudyStat(
  db: SeedQueryable,
  input: SeedDailyStudyStatInput,
): Promise<DailyStudyStatRow> {
  const id = input.id ?? makeShortId('DST');
  const rows = await db.query<DailyStudyStatRow>(
    `INSERT INTO vipaa.daily_study_stats (
       id, account_id, study_date, effective_study_sec, recent_heartbeat_batches,
       attempt_count, planned_completed_count, planned_review_completed_count,
       planned_new_completed_count, extra_review_slots, extra_new_slots,
       all_planned_cleared, heatmap_level, updated_at
     )
     VALUES ($1, $2, $3::date, $4, $5::jsonb, $6, $7, $8, $9, $10, $11, $12, $13, $14)
     RETURNING *`,
    [
      id,
      input.accountId,
      input.studyDate,
      input.effectiveStudySec ?? 0,
      toJson(input.recentHeartbeatBatches ?? []),
      input.attemptCount ?? 0,
      input.plannedCompletedCount ?? 0,
      input.plannedReviewCompletedCount ?? 0,
      input.plannedNewCompletedCount ?? 0,
      input.extraReviewSlots ?? 0,
      input.extraNewSlots ?? 0,
      input.allPlannedCleared ?? false,
      input.heatmapLevel ?? 0,
      input.now ?? SEED_NOW,
    ],
  );
  return requireRow(rows, 'DAILY_STUDY_STAT');
}

// ---------------------------------------------------------------------------
// Composite Base Seed (reusable across integration suites)
// ---------------------------------------------------------------------------

export interface SeedBaseEntitiesOverrides {
  creatorAccountId?: string;
  learnerAId?: string;
  learnerBId?: string;
  publicGroupId?: string;
  privateGroupId?: string;
  taskId?: string;
  stepId?: string;
  subscriptionId?: string;
  progressId?: string;
  now?: Date;
}

export interface SeedBaseEntitiesResult {
  creator: UserProfileRow;
  learnerA: UserProfileRow;
  learnerB: UserProfileRow;
  publicGroup: TaskGroupRow;
  privateGroup: TaskGroupRow;
  task: TaskRow;
  step: TaskStepRow;
  subscription: SubscriptionRow;
  progress: TaskProgressRow;
}

export async function seedBaseEntities(
  db: SeedQueryable,
  overrides: SeedBaseEntitiesOverrides = {},
): Promise<SeedBaseEntitiesResult> {
  const now = overrides.now ?? SEED_NOW;
  const creatorId = overrides.creatorAccountId ?? 'ACCINTCRE001';
  const learnerAId = overrides.learnerAId ?? 'ACCINTA00001';
  const learnerBId = overrides.learnerBId ?? 'ACCINTB00001';
  const publicGroupId = overrides.publicGroupId ?? 'GRPINT000001';
  const privateGroupId = overrides.privateGroupId ?? 'GRPINT000002';
  const taskId = overrides.taskId ?? 'TSKINT000001';
  const stepId = overrides.stepId ?? 'STPINT000001';
  const subscriptionId = overrides.subscriptionId ?? 'SUBINT000001';
  const progressId = overrides.progressId ?? 'TPRINT000001';

  const creator = await seedUserProfile(db, {
    accountId: creatorId,
    nickname: 'Creator Account',
    now,
  });
  const learnerA = await seedUserProfile(db, {
    accountId: learnerAId,
    nickname: 'Learner A',
    now,
  });
  const learnerB = await seedUserProfile(db, {
    accountId: learnerBId,
    nickname: 'Learner B',
    now,
  });

  const publicGroup = await seedTaskGroup(db, {
    id: publicGroupId,
    creatorAccountId: creatorId,
    title: 'Seed Public Group',
    category: 'SPACED_REPETITION',
    subCategory: 'poetry',
    subject: 'CHINESE',
    groupType: 'recitation',
    visibility: 'PUBLIC',
    status: 'PUBLISHED',
    subscriberCount: 1,
    activeTaskCount: 1,
    latestTaskAddedAt: now,
    now,
  });

  const privateGroup = await seedTaskGroup(db, {
    id: privateGroupId,
    creatorAccountId: creatorId,
    title: 'Seed Private Group',
    category: 'SPACED_REPETITION',
    visibility: 'PRIVATE',
    status: 'PUBLISHED',
    activeTaskCount: 0,
    subscriberCount: 0,
    now,
  });

  const { task, steps } = await seedTaskWithSteps(db, {
    id: taskId,
    taskGroupId: publicGroupId,
    sortOrder: 1,
    title: 'Seed Task One',
    estimatedDurationSec: 60,
    status: 'ACTIVE',
    contentDedupeHash: null,
    now,
    steps: [
      {
        id: stepId,
        stepOrder: 1,
        stepRole: 'LEARN',
        capabilityKey: 'voice_recite',
        payload: { reference_text: 'Seed public task text', language: 'en' },
        ttsTextHash: '0123456789abcdef',
        ttsStatus: 'DRAFT_ON_DEMAND',
        now,
      },
    ],
  });
  const step = requireRow(steps, 'BASE_TASK_STEP');

  const subscription = await seedSubscription(db, {
    id: subscriptionId,
    accountId: learnerAId,
    taskGroupId: publicGroupId,
    status: 'SUBSCRIBED',
    isPinned: false,
    now,
  });

  const progress = await seedTaskProgress(db, {
    id: progressId,
    accountId: learnerAId,
    taskGroupId: publicGroupId,
    taskId,
    currentStepOrder: 1,
    status: 'UNSTARTED',
    completedReviewRounds: 0,
    nextDueDate: null,
    firstFailedDate: null,
    now,
  });

  return {
    creator,
    learnerA,
    learnerB,
    publicGroup,
    privateGroup,
    task,
    step,
    subscription,
    progress,
  };
}
