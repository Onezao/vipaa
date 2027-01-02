/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { createHash } from 'node:crypto';
import { ApiError, generateShortUuid, type DatabaseService } from '@topeetop/shared-core';
import type { DbClient } from '../../db/BaseMapper.js';
import type { ComplianceAuditLogMapper } from '../../db/ComplianceAuditLogMapper.js';
import type { SubscriptionCodeMapper } from '../../db/SubscriptionCodeMapper.js';
import type { SubscriptionMapper } from '../../db/SubscriptionMapper.js';
import type { TaskGroupMapper } from '../../db/TaskGroupMapper.js';
import type { TaskMapper } from '../../db/TaskMapper.js';
import type { TaskProgressMapper } from '../../db/TaskProgressMapper.js';
import type { TaskStepMapper } from '../../db/TaskStepMapper.js';
import type { UserProfileMapper } from '../../db/UserProfileMapper.js';
import type {
  CapabilityKey,
  TaskGroupCategory,
  TaskGroupRow,
  TaskGroupVisibility,
  TaskRow,
  TaskStepRow,
} from '../../types/index.js';
import type { SharedTtsService } from '../tts/SharedTtsService.js';
import { normalizeTtsText } from '../tts/ttsHash.utils.js';
import { isActivePermanentRootAdmin } from './contentPermissions.utils.js';
import { isValidSubjectCode, type SubjectCode } from './subjectCatalog.utils.js';
import {
  TTS_SOURCE_MODULE_M1,
  extractTtsReferenceText,
  resolveTtsLocaleBySubCategory,
} from './TaskAudioService.js';

export const MAX_NON_DELETED_GROUPS = 50;
export const MAX_TASKS_PER_GROUP = 300;
export const MAX_REFERENCE_TEXT_LENGTH = 2000;
export const LARGE_CONTENT_DIFF_THRESHOLD = 0.5;
export const MIN_REVIEW_ROUNDS = 1;
export const MAX_REVIEW_ROUNDS = 5;

function throwSubjectValidationError(reasonCode: 'REQUIRED' | 'INVALID_ENUM'): never {
  throw new ApiError('Task group payload validation failed', 400, 'TASK_GROUP_VALIDATION_FAILED', {
    issues: [{ itemIndex: null, fieldPath: 'subject', reasonCode }],
  });
}

export function assertValidSubjectCode(value: unknown): SubjectCode {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throwSubjectValidationError('REQUIRED');
  }
  const trimmed = value.trim();
  if (!isValidSubjectCode(trimmed)) {
    throwSubjectValidationError('INVALID_ENUM');
  }
  return trimmed;
}

function normalizeDedupeText(text: string): string {
  return text.normalize('NFKC').trim().replace(/\s+/g, ' ');
}

export function computeContentDedupeHash(title: string, primaryText: string): string {
  const canonical = `${normalizeDedupeText(title)}\0${normalizeDedupeText(primaryText)}`;
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

export function computeTtsTextHash(
  text: string,
  polyphoneOverrides?: Record<string, string>,
): string {
  const normalizedText = normalizeDedupeText(text);
  const overrides = polyphoneOverrides ?? {};
  const sortedEntries = Object.keys(overrides)
    .sort()
    .map((key) => [key, overrides[key]]);
  const canonical = `${normalizedText}\0${JSON.stringify(sortedEntries)}`;
  return createHash('sha256').update(canonical, 'utf8').digest('hex').slice(0, 16);
}

export function computeEditDistanceRatio(oldText: string, newText: string): number {
  const a = Array.from(oldText);
  const b = Array.from(newText);
  const lenA = a.length;
  const lenB = b.length;

  if (lenA === 0 && lenB === 0) {
    return 0;
  }

  let prev = new Array<number>(lenB + 1);
  let curr = new Array<number>(lenB + 1);
  for (let j = 0; j <= lenB; j += 1) {
    prev[j] = j;
  }

  for (let i = 1; i <= lenA; i += 1) {
    curr[0] = i;
    for (let j = 1; j <= lenB; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    const swap = prev;
    prev = curr;
    curr = swap;
  }

  return prev[lenB] / Math.max(lenA, lenB);
}

function extractPrimaryText(payload: Record<string, unknown>): string {
  if (typeof payload.reference_text === 'string') {
    return payload.reference_text;
  }
  if (typeof payload.text === 'string') {
    return payload.text;
  }
  if (typeof payload.prompt === 'string') {
    return `${payload.prompt}\0${JSON.stringify(payload.blanks ?? [])}`;
  }
  return JSON.stringify(payload);
}

export interface TaskGroupServiceDeps {
  db: Pick<DatabaseService, 'executeTx'>;
  taskGroupMapper: TaskGroupMapper;
  taskMapper: TaskMapper;
  taskProgressMapper: TaskProgressMapper;
  taskStepMapper: TaskStepMapper;
  subscriptionMapper: SubscriptionMapper;
  subscriptionCodeMapper: SubscriptionCodeMapper;
  complianceAuditLogMapper: ComplianceAuditLogMapper;
  userProfileMapper?: UserProfileMapper;
  sharedTtsService?: Pick<SharedTtsService, 'tryAutoMatchReadyAssetsBatch'>;
}

export interface TaskInputItem {
  title: string;
  estimatedDurationSec?: number | null;
  capabilityKey?: CapabilityKey;
  payload: Record<string, unknown>;
  polyphoneOverrides?: Record<string, string>;
}

export interface CreateTaskGroupInput {
  creatorAccountId: string;
  title: string;
  category: TaskGroupCategory;
  subCategory?: string | null;
  subject: SubjectCode;
  groupType?: string | null;
  visibility?: TaskGroupVisibility;
  minReviewRounds?: number;
  publishImmediately?: boolean;
  tasks?: TaskInputItem[];
}

export interface CreateTaskGroupResult {
  taskGroup: TaskGroupRow;
  tasks: TaskRow[];
}

export interface GroupActionInput {
  creatorAccountId: string;
  taskGroupId: string;
}

export interface BatchAppendTasksInput {
  creatorAccountId: string;
  taskGroupId: string;
  tasks: TaskInputItem[];
  dryRun?: boolean;
}

export interface BatchAppendTasksResult {
  duplicateCount: number;
  newCount: number;
  dryRun: boolean;
  appendedIds: string[];
}

export interface HotUpdateTaskInput {
  creatorAccountId: string;
  taskGroupId: string;
  taskId: string;
  stepId: string;
  title: string;
  payload: Record<string, unknown>;
  estimatedDurationSec?: number | null;
  polyphoneOverrides?: Record<string, string>;
  confirmLargeDiff?: boolean;
  category?: TaskGroupCategory;
  subCategory?: string | null;
  groupType?: string | null;
}

export interface HotUpdateTaskResult {
  task: TaskRow;
  step: TaskStepRow;
}

export interface RemoveTaskInput {
  creatorAccountId: string;
  taskGroupId: string;
  taskId: string;
}

export interface RemoveTaskResult {
  taskId: string;
  removedMode: 'HARD' | 'SOFT';
}

export interface ReorderTasksInput {
  creatorAccountId: string;
  taskGroupId: string;
  taskIds: string[];
}

export interface ReorderTasksResult {
  reorderedCount: number;
}

export interface UpdateTaskGroupMetaInput {
  creatorAccountId: string;
  taskGroupId: string;
  title?: string;
  subject?: SubjectCode;
  minReviewRounds?: number;
}

export interface TaskWithSteps extends TaskRow {
  steps: TaskStepRow[];
}

export interface ListGroupTasksResult {
  taskGroup: TaskGroupRow;
  tasks: TaskWithSteps[];
}

export class TaskGroupService {
  private readonly db: Pick<DatabaseService, 'executeTx'>;
  private readonly taskGroupMapper: TaskGroupMapper;
  private readonly taskMapper: TaskMapper;
  private readonly taskProgressMapper: TaskProgressMapper;
  private readonly taskStepMapper: TaskStepMapper;
  private readonly subscriptionMapper: SubscriptionMapper;
  private readonly subscriptionCodeMapper: SubscriptionCodeMapper;
  private readonly complianceAuditLogMapper: ComplianceAuditLogMapper;
  private readonly userProfileMapper?: UserProfileMapper;
  private readonly sharedTtsService?: Pick<
    SharedTtsService,
    'tryAutoMatchReadyAssetsBatch'
  >;

  constructor(deps: TaskGroupServiceDeps) {
    this.db = deps.db;
    this.taskGroupMapper = deps.taskGroupMapper;
    this.taskMapper = deps.taskMapper;
    this.taskProgressMapper = deps.taskProgressMapper;
    this.taskStepMapper = deps.taskStepMapper;
    this.subscriptionMapper = deps.subscriptionMapper;
    this.subscriptionCodeMapper = deps.subscriptionCodeMapper;
    this.complianceAuditLogMapper = deps.complianceAuditLogMapper;
    this.userProfileMapper = deps.userProfileMapper;
    this.sharedTtsService = deps.sharedTtsService;
  }

  private async autoMatchAndBindSteps(
    group: TaskGroupRow,
    steps: TaskStepRow[],
    triggeredByAccountId: string,
    client: DbClient,
  ): Promise<void> {
    if (!this.sharedTtsService || steps.length === 0) {
      return;
    }
    const locale = resolveTtsLocaleBySubCategory(group.sub_category);
    if (!locale) {
      return;
    }

    const items = steps
      .filter((step) => step.capability_key === 'voice_recite' && !step.tts_audio_asset_id)
      .map((step) => ({
        sourceModule: TTS_SOURCE_MODULE_M1,
        sourceObjectId: step.id,
        triggeredByAccountId,
        text: extractTtsReferenceText(step.payload),
        locale,
      }))
      .filter((item) => normalizeTtsText(item.text).length > 0);

    if (items.length === 0) {
      return;
    }

    const matches = await this.sharedTtsService.tryAutoMatchReadyAssetsBatch(
      items,
      undefined,
      client,
    );
    for (const [stepId, match] of matches.entries()) {
      await this.taskStepMapper.bindReadyAsset(
        stepId,
        match.assetId,
        { clearStale: true },
        client,
      );
    }
  }

  private async assertGroupOwnershipForUpdate(
    taskGroupId: string,
    creatorAccountId: string,
    client: DbClient,
  ): Promise<TaskGroupRow> {
    const group = await this.taskGroupMapper.findByIdForUpdate(taskGroupId, client);
    if (!group) {
      throw new ApiError('Task group not found', 404, 'TASK_GROUP_NOT_FOUND');
    }
    if (group.creator_account_id !== creatorAccountId) {
      const isAllowedAdmin =
        group.is_official_starter === true &&
        (await isActivePermanentRootAdmin(this.userProfileMapper, creatorAccountId, client));
      if (!isAllowedAdmin) {
        throw new ApiError('Forbidden task group access', 403, 'TASK_GROUP_FORBIDDEN');
      }
    }
    return group;
  }

  private validateTaskItems(tasks: TaskInputItem[]): void {
    const issues: Array<{ itemIndex: number; fieldPath: string; reasonCode: string }> = [];
    for (let index = 0; index < tasks.length; index += 1) {
      const text = extractPrimaryText(tasks[index].payload);
      if (text.length > MAX_REFERENCE_TEXT_LENGTH) {
        issues.push({
          itemIndex: index,
          fieldPath: `tasks[${index}].payload.reference_text`,
          reasonCode: 'TEXT_TOO_LONG',
        });
      }
    }
    if (issues.length > 0) {
      throw new ApiError('Task validation failed', 400, 'TASK_GROUP_VALIDATION_FAILED', {
        issues,
      });
    }
  }

  async createTaskGroup(input: CreateTaskGroupInput): Promise<CreateTaskGroupResult> {
    const subject = assertValidSubjectCode(input.subject);
    const tasks = input.tasks ?? [];
    if (tasks.length > MAX_TASKS_PER_GROUP) {
      throw new ApiError(
        'Task count exceeds maximum of 300 per group',
        400,
        'TASK_GROUP_VALIDATION_FAILED',
        {
          issues: [
            { itemIndex: -1, fieldPath: 'tasks', reasonCode: 'TASK_LIMIT_EXCEEDED' },
          ],
        },
      );
    }

    this.validateTaskItems(tasks);

    if (input.publishImmediately && tasks.length === 0) {
      throw new ApiError(
        'Cannot publish an empty task group',
        400,
        'TASK_GROUP_EMPTY',
      );
    }

    const profile = this.userProfileMapper
      ? await this.userProfileMapper.findByAccountId(input.creatorAccountId)
      : null;
    const isWhitelisted = Boolean(profile?.is_creator_whitelisted);

    if (!isWhitelisted) {
      const currentCount = await this.taskGroupMapper.countNonDeletedByCreator(
        input.creatorAccountId,
      );
      if (currentCount >= MAX_NON_DELETED_GROUPS) {
        throw new ApiError(
          'Maximum number of task groups exceeded',
          409,
          'TASK_GROUP_LIMIT_EXCEEDED',
        );
      }
    }

    const resolvedVisibility: TaskGroupVisibility = isWhitelisted
      ? input.visibility ?? 'PRIVATE'
      : 'PRIVATE';

    return this.db.executeTx<CreateTaskGroupResult>(async (client: DbClient) => {
      const status = input.publishImmediately ? 'PUBLISHED' : 'DRAFT';
      const createdGroup = await this.taskGroupMapper.create(
        {
          creatorAccountId: input.creatorAccountId,
          title: input.title,
          category: input.category,
          subCategory: input.subCategory ?? null,
          subject,
          groupType: input.groupType ?? null,
          visibility: resolvedVisibility,
          minReviewRounds: input.minReviewRounds ?? 5,
          stepTemplateKey: 'SINGLE_STEP',
          status,
        },
        client,
      );

      let createdTasks: TaskRow[] = [];
      if (tasks.length > 0) {
        const taskCreateInputs = tasks.map((item, index) => {
          const id = generateShortUuid();
          const primaryText = extractPrimaryText(item.payload);
          return {
            id,
            taskGroupId: createdGroup.id,
            sortOrder: index,
            title: item.title,
            estimatedDurationSec: item.estimatedDurationSec ?? null,
            status: 'ACTIVE' as const,
            contentDedupeHash: computeContentDedupeHash(item.title, primaryText),
          };
        });

        createdTasks = await this.taskMapper.createBatch(taskCreateInputs, client);

        const stepCreateInputs = tasks.map((item, index) => {
          const taskId = createdTasks[index]?.id ?? taskCreateInputs[index].id;
          const capabilityKey = item.capabilityKey ?? 'voice_recite';
          const primaryText = extractPrimaryText(item.payload);
          return {
            taskId,
            stepOrder: 1,
            stepRole: 'LEARN' as const,
            capabilityKey,
            payload: item.payload,
            ttsTextHash:
              capabilityKey === 'voice_recite'
                ? computeTtsTextHash(primaryText, item.polyphoneOverrides)
                : null,
            ttsStatus: 'NONE' as const,
          };
        });

        const createdSteps = await this.taskStepMapper.createBatch(
          stepCreateInputs,
          client,
        );
        await this.autoMatchAndBindSteps(
          createdGroup,
          createdSteps,
          input.creatorAccountId,
          client,
        );

        const updatedGroup = await this.taskGroupMapper.incrementActiveTaskCount(
          createdGroup.id,
          createdTasks.length,
          input.publishImmediately ? new Date() : null,
          client,
        );
        if (updatedGroup) {
          Object.assign(createdGroup, updatedGroup);
        }
      }

      if (input.publishImmediately) {
        await this.complianceAuditLogMapper.insert(
          {
            accountId: input.creatorAccountId,
            actorId: input.creatorAccountId,
            eventType: 'TASK_GROUP_PUBLISHED',
            payload: {
              taskGroupId: createdGroup.id,
              taskCount: createdTasks.length,
            },
          },
          client,
        );
      }

      return {
        taskGroup: createdGroup,
        tasks: createdTasks,
      };
    });
  }

  async publishTaskGroup(input: GroupActionInput): Promise<TaskGroupRow> {
    return this.db.executeTx<TaskGroupRow>(async (client: DbClient) => {
      const group = await this.assertGroupOwnershipForUpdate(
        input.taskGroupId,
        input.creatorAccountId,
        client,
      );
      if (group.status !== 'DRAFT') {
        throw new ApiError('Only draft task groups can be published', 409, 'TASK_GROUP_NOT_DRAFT');
      }
      if (group.active_task_count < 1) {
        throw new ApiError(
          'Task group must contain at least one active task before publishing',
          409,
          'TASK_GROUP_EMPTY',
        );
      }

      const updated = await this.taskGroupMapper.updateStatus(
        group.id,
        'PUBLISHED',
        null,
        client,
      );
      if (!updated) {
        throw new ApiError('Task group not found', 404, 'TASK_GROUP_NOT_FOUND');
      }

      if (this.sharedTtsService && resolveTtsLocaleBySubCategory(group.sub_category)) {
        const activeTasks = await this.taskMapper.listActiveByGroup(group.id, client);
        if (activeTasks.length > 0) {
          const steps = await this.taskStepMapper.listByTaskIds(
            activeTasks.map((task) => task.id),
            client,
          );
          await this.autoMatchAndBindSteps(
            updated,
            steps,
            input.creatorAccountId,
            client,
          );
        }
      }

      await this.complianceAuditLogMapper.insert(
        {
          accountId: input.creatorAccountId,
          actorId: input.creatorAccountId,
          eventType: 'TASK_GROUP_PUBLISHED',
          payload: {
            taskGroupId: group.id,
            activeTaskCount: group.active_task_count,
          },
        },
        client,
      );

      return updated;
    });
  }

  async takedownTaskGroup(input: GroupActionInput): Promise<TaskGroupRow> {
    return this.db.executeTx<TaskGroupRow>(async (client: DbClient) => {
      const group = await this.assertGroupOwnershipForUpdate(
        input.taskGroupId,
        input.creatorAccountId,
        client,
      );
      if (group.status !== 'PUBLISHED') {
        throw new ApiError(
          'Only published task groups can be taken down',
          409,
          'TASK_GROUP_NOT_PUBLISHED',
        );
      }

      await this.subscriptionCodeMapper.revokeAllActiveByGroup(group.id, client);
      const updated = await this.taskGroupMapper.updateStatus(
        group.id,
        'TAKEDOWN',
        'CREATOR',
        client,
      );
      if (!updated) {
        throw new ApiError('Task group not found', 404, 'TASK_GROUP_NOT_FOUND');
      }

      await this.complianceAuditLogMapper.insert(
        {
          accountId: input.creatorAccountId,
          actorId: input.creatorAccountId,
          eventType: 'TASK_GROUP_TAKEDOWN',
          payload: {
            taskGroupId: group.id,
            reason: 'CREATOR',
          },
        },
        client,
      );

      return updated;
    });
  }

  async republishTaskGroup(input: GroupActionInput): Promise<TaskGroupRow> {
    return this.db.executeTx<TaskGroupRow>(async (client: DbClient) => {
      const group = await this.assertGroupOwnershipForUpdate(
        input.taskGroupId,
        input.creatorAccountId,
        client,
      );
      if (group.status !== 'TAKEDOWN' || group.takedown_reason !== 'CREATOR') {
        throw new ApiError(
          'Republish is only allowed for creator-initiated takedowns',
          409,
          'REPUBLISH_NOT_ALLOWED',
        );
      }

      const updated = await this.taskGroupMapper.updateStatus(
        group.id,
        'PUBLISHED',
        null,
        client,
      );
      if (!updated) {
        throw new ApiError('Task group not found', 404, 'TASK_GROUP_NOT_FOUND');
      }

      await this.complianceAuditLogMapper.insert(
        {
          accountId: input.creatorAccountId,
          actorId: input.creatorAccountId,
          eventType: 'TASK_GROUP_REPUBLISHED',
          payload: {
            taskGroupId: group.id,
          },
        },
        client,
      );

      return updated;
    });
  }

  async deleteTaskGroup(
    input: GroupActionInput,
  ): Promise<{ deleted: boolean; taskGroupId: string }> {
    return this.db.executeTx<{ deleted: boolean; taskGroupId: string }>(
      async (client: DbClient) => {
        const group = await this.assertGroupOwnershipForUpdate(
          input.taskGroupId,
          input.creatorAccountId,
          client,
        );

        const canDeleteByStatus =
          group.status === 'DRAFT' ||
          (group.status === 'PUBLISHED' && group.subscriber_count === 0);
        if (!canDeleteByStatus) {
          throw new ApiError(
            'Task group with subscriber history cannot be physically deleted',
            409,
            'TASK_GROUP_HAS_SUBSCRIBERS',
          );
        }

        const hasAnySubscription = await this.subscriptionMapper.existsAnyForGroup(
          group.id,
          client,
        );
        if (hasAnySubscription) {
          throw new ApiError(
            'Task group with subscriber history cannot be physically deleted',
            409,
            'TASK_GROUP_HAS_SUBSCRIBERS',
          );
        }

        await this.taskProgressMapper.deleteByGroup(group.id, client);
        await this.taskStepMapper.clearAudioBindingsByGroupId(group.id, client);
        await this.taskStepMapper.deleteByTaskGroup(group.id, client);
        await this.taskMapper.deleteByGroup(group.id, client);
        await this.subscriptionCodeMapper.deleteByGroup(group.id, client);

        const deleted = await this.taskGroupMapper.deleteByIdAndCreator(
          group.id,
          group.creator_account_id,
          client,
        );
        if (!deleted) {
          throw new ApiError(
            'Task group with subscriber history cannot be physically deleted',
            409,
            'TASK_GROUP_HAS_SUBSCRIBERS',
          );
        }

        return { deleted: true, taskGroupId: group.id };
      },
    );
  }

  async batchAppendTasks(input: BatchAppendTasksInput): Promise<BatchAppendTasksResult> {
    this.validateTaskItems(input.tasks);

    return this.db.executeTx<BatchAppendTasksResult>(async (client: DbClient) => {
      const group = await this.assertGroupOwnershipForUpdate(
        input.taskGroupId,
        input.creatorAccountId,
        client,
      );
      if (group.status === 'TAKEDOWN' && group.takedown_reason === 'ACCOUNT_DELETED') {
        throw new ApiError('Task group is read-only', 409, 'TASK_GROUP_READONLY');
      }

      const existingHashes = await this.taskMapper.findActiveDedupeHashesByGroup(
        group.id,
        client,
      );
      const seenHashes = new Set<string>(existingHashes);
      const uniqueItems: Array<{ item: TaskInputItem; hash: string; primaryText: string }> = [];
      let duplicateCount = 0;

      for (const item of input.tasks) {
        const primaryText = extractPrimaryText(item.payload);
        const hash = computeContentDedupeHash(item.title, primaryText);
        if (seenHashes.has(hash)) {
          duplicateCount += 1;
          continue;
        }
        seenHashes.add(hash);
        uniqueItems.push({ item, hash, primaryText });
      }

      if (group.active_task_count + uniqueItems.length > MAX_TASKS_PER_GROUP) {
        throw new ApiError(
          'Task count exceeds maximum of 300 per group',
          409,
          'TASK_GROUP_TASK_LIMIT_EXCEEDED',
        );
      }

      if (input.dryRun || uniqueItems.length === 0) {
        return {
          duplicateCount,
          newCount: uniqueItems.length,
          dryRun: Boolean(input.dryRun),
          appendedIds: [],
        };
      }

      const activeTasks = await this.taskMapper.listActiveByGroup(group.id, client);
      const startOrder =
        activeTasks.length > 0
          ? Math.max(...activeTasks.map((task) => task.sort_order)) + 1
          : 0;

      const taskCreateInputs = uniqueItems.map((entry, index) => ({
        id: generateShortUuid(),
        taskGroupId: group.id,
        sortOrder: startOrder + index,
        title: entry.item.title,
        estimatedDurationSec: entry.item.estimatedDurationSec ?? null,
        status: 'ACTIVE' as const,
        contentDedupeHash: entry.hash,
      }));

      const createdTasks = await this.taskMapper.createBatch(taskCreateInputs, client);

      const stepCreateInputs = uniqueItems.map((entry, index) => {
        const capabilityKey = entry.item.capabilityKey ?? 'voice_recite';
        return {
          taskId: createdTasks[index]?.id ?? taskCreateInputs[index].id,
          stepOrder: 1,
          stepRole: 'LEARN' as const,
          capabilityKey,
          payload: entry.item.payload,
          ttsTextHash:
            capabilityKey === 'voice_recite'
              ? computeTtsTextHash(entry.primaryText, entry.item.polyphoneOverrides)
              : null,
          ttsStatus: 'NONE' as const,
        };
      });

      const createdSteps = await this.taskStepMapper.createBatch(
        stepCreateInputs,
        client,
      );
      await this.autoMatchAndBindSteps(
        group,
        createdSteps,
        input.creatorAccountId,
        client,
      );

      await this.taskGroupMapper.incrementActiveTaskCount(
        group.id,
        createdTasks.length,
        group.status === 'PUBLISHED' ? new Date() : null,
        client,
      );

      return {
        duplicateCount,
        newCount: createdTasks.length,
        dryRun: false,
        appendedIds: createdTasks.map((task) => task.id),
      };
    });
  }

  async hotUpdateTask(input: HotUpdateTaskInput): Promise<HotUpdateTaskResult> {
    const newText = extractPrimaryText(input.payload);
    if (newText.length > MAX_REFERENCE_TEXT_LENGTH) {
      throw new ApiError('Task validation failed', 400, 'TASK_GROUP_VALIDATION_FAILED', {
        issues: [
          {
            itemIndex: 0,
            fieldPath: 'payload.reference_text',
            reasonCode: 'TEXT_TOO_LONG',
          },
        ],
      });
    }

    return this.db.executeTx<HotUpdateTaskResult>(async (client: DbClient) => {
      const group = await this.assertGroupOwnershipForUpdate(
        input.taskGroupId,
        input.creatorAccountId,
        client,
      );
      if (group.status === 'TAKEDOWN' && group.takedown_reason === 'ACCOUNT_DELETED') {
        throw new ApiError('Task group is read-only', 409, 'TASK_GROUP_READONLY');
      }

      const attemptsLockedFieldEdit =
        (input.category !== undefined && input.category !== group.category) ||
        (input.subCategory !== undefined && input.subCategory !== group.sub_category) ||
        (input.groupType !== undefined && input.groupType !== group.group_type);
      if (group.status !== 'DRAFT' && attemptsLockedFieldEdit) {
        throw new ApiError(
          'Group category, sub_category, and group_type are locked after publish',
          409,
          'GROUP_FIELDS_LOCKED_AFTER_PUBLISH',
        );
      }

      const task = await this.taskMapper.findByIdAndGroup(input.taskId, group.id, client);
      if (!task) {
        throw new ApiError('Task not found', 404, 'TASK_NOT_FOUND');
      }

      const step = await this.taskStepMapper.findById(input.stepId, client);
      if (!step || step.task_id !== task.id) {
        throw new ApiError('Task step not found', 404, 'TASK_STEP_NOT_FOUND');
      }

      const oldText = extractPrimaryText(step.payload);
      if (group.status === 'PUBLISHED') {
        const diffRatio = computeEditDistanceRatio(oldText, newText);
        if (diffRatio > LARGE_CONTENT_DIFF_THRESHOLD && !input.confirmLargeDiff) {
          throw new ApiError(
            'Large content change requires confirmation',
            409,
            'LARGE_CONTENT_DIFF_CONFIRM_REQUIRED',
            { diffRatio },
          );
        }
      }

      const newDedupeHash = computeContentDedupeHash(input.title, newText);
      const newTtsTextHash =
        step.capability_key === 'voice_recite'
          ? computeTtsTextHash(newText, input.polyphoneOverrides)
          : step.tts_text_hash;
      const ttsTextChanged = newTtsTextHash !== step.tts_text_hash;
      const normalizedTextChanged =
        step.capability_key === 'voice_recite' &&
        normalizeTtsText(oldText) !== normalizeTtsText(newText);
      const shouldMarkStale =
        normalizedTextChanged && step.tts_audio_asset_id !== null;

      const updatedStep = await this.taskStepMapper.updatePayloadAndTtsHash(
        step.id,
        {
          payload: input.payload,
          ttsTextHash: newTtsTextHash,
          ttsStatus: step.tts_status,
          ttsAudioKey: step.tts_audio_key,
          ttsAudioAssetId: step.tts_audio_asset_id,
          ttsAudioStale: shouldMarkStale ? true : step.tts_audio_stale,
          ttsRetryHour: step.tts_retry_hour,
          ttsRetryCount: step.tts_retry_count,
        },
        client,
      );
      if (!updatedStep) {
        throw new ApiError('Task step not found', 404, 'TASK_STEP_NOT_FOUND');
      }

      const updatedTask = await this.taskMapper.updateContentAndHash(
        task.id,
        group.id,
        {
          title: input.title,
          estimatedDurationSec:
            input.estimatedDurationSec !== undefined
              ? input.estimatedDurationSec
              : task.estimated_duration_sec,
          contentDedupeHash: newDedupeHash,
        },
        client,
      );
      if (!updatedTask) {
        throw new ApiError('Task not found', 404, 'TASK_NOT_FOUND');
      }

      await this.complianceAuditLogMapper.insert(
        {
          accountId: input.creatorAccountId,
          actorId: input.creatorAccountId,
          eventType: 'TASK_HOT_UPDATED',
          payload: {
            taskGroupId: group.id,
            taskId: task.id,
            stepId: step.id,
            previousTitle: task.title,
            previousPayload: step.payload,
            newTitle: input.title,
            ttsTextChanged,
          },
        },
        client,
      );

      return { task: updatedTask, step: updatedStep };
    });
  }

  async removeTask(input: RemoveTaskInput): Promise<RemoveTaskResult> {
    return this.db.executeTx<RemoveTaskResult>(async (client: DbClient) => {
      const group = await this.assertGroupOwnershipForUpdate(
        input.taskGroupId,
        input.creatorAccountId,
        client,
      );
      if (group.status === 'TAKEDOWN' && group.takedown_reason === 'ACCOUNT_DELETED') {
        throw new ApiError('Task group is read-only', 409, 'TASK_GROUP_READONLY');
      }

      const task = await this.taskMapper.findByIdAndGroup(input.taskId, group.id, client);
      if (!task) {
        throw new ApiError('Task not found', 404, 'TASK_NOT_FOUND');
      }

      if (group.status === 'DRAFT') {
        await this.taskStepMapper.clearAudioBindingsByTaskId(task.id, client);
        await this.taskMapper.deleteById(task.id, group.id, client);
        await this.taskGroupMapper.incrementActiveTaskCount(group.id, -1, null, client);
        return { taskId: task.id, removedMode: 'HARD' };
      }

      if (group.active_task_count <= 1) {
        throw new ApiError(
          'Cannot remove the last active task of a published task group',
          409,
          'LAST_ACTIVE_TASK_CANNOT_REMOVE',
        );
      }

      const removed = await this.taskMapper.softRemove(task.id, group.id, client);
      if (!removed) {
        throw new ApiError('Task not found', 404, 'TASK_NOT_FOUND');
      }

      await this.taskGroupMapper.incrementActiveTaskCount(group.id, -1, null, client);

      await this.complianceAuditLogMapper.insert(
        {
          accountId: input.creatorAccountId,
          actorId: input.creatorAccountId,
          eventType: 'TASK_REMOVED',
          payload: {
            taskGroupId: group.id,
            taskId: task.id,
            previousTitle: task.title,
          },
        },
        client,
      );

      return { taskId: task.id, removedMode: 'SOFT' };
    });
  }

  async reorderTasks(input: ReorderTasksInput): Promise<ReorderTasksResult> {
    return this.db.executeTx<ReorderTasksResult>(async (client: DbClient) => {
      const group = await this.assertGroupOwnershipForUpdate(
        input.taskGroupId,
        input.creatorAccountId,
        client,
      );
      if (group.status === 'TAKEDOWN' && group.takedown_reason === 'ACCOUNT_DELETED') {
        throw new ApiError('Task group is read-only', 409, 'TASK_GROUP_READONLY');
      }

      const activeTasks = await this.taskMapper.listActiveByGroup(group.id, client);
      const activeIdSet = new Set(activeTasks.map((task) => task.id));
      const inputIdSet = new Set(input.taskIds);

      if (
        input.taskIds.length !== activeTasks.length ||
        inputIdSet.size !== activeIdSet.size ||
        input.taskIds.some((id) => !activeIdSet.has(id))
      ) {
        throw new ApiError(
          'Reorder taskIds must exactly match all active tasks in the group',
          400,
          'INVALID_TASK_REORDER_LIST',
        );
      }

      const items = input.taskIds.map((id, index) => ({ id, sortOrder: index }));
      await this.taskMapper.reorderBatch(group.id, items, client);

      return { reorderedCount: items.length };
    });
  }

  async updateTaskGroupMeta(input: UpdateTaskGroupMetaInput): Promise<TaskGroupRow> {
    return this.db.executeTx<TaskGroupRow>(async (client: DbClient) => {
      const group = await this.assertGroupOwnershipForUpdate(
        input.taskGroupId,
        input.creatorAccountId,
        client,
      );

      const nextTitle = input.title === undefined ? undefined : input.title.trim();
      if (nextTitle !== undefined && nextTitle.length === 0) {
        throw new ApiError(
          'Task group payload validation failed',
          400,
          'TASK_GROUP_VALIDATION_FAILED',
          {
            issues: [{ itemIndex: null, fieldPath: 'title', reasonCode: 'REQUIRED' }],
          },
        );
      }

      if (input.minReviewRounds !== undefined) {
        if (
          !Number.isInteger(input.minReviewRounds) ||
          input.minReviewRounds < MIN_REVIEW_ROUNDS ||
          input.minReviewRounds > MAX_REVIEW_ROUNDS
        ) {
          throw new ApiError(
            'Task group payload validation failed',
            400,
            'TASK_GROUP_VALIDATION_FAILED',
            {
              issues: [
                { itemIndex: null, fieldPath: 'min_review_rounds', reasonCode: 'OUT_OF_RANGE' },
              ],
            },
          );
        }
      }

      let nextSubject: SubjectCode | undefined;
      if (input.subject !== undefined) {
        nextSubject = assertValidSubjectCode(input.subject);
        if (group.status !== 'DRAFT') {
          throw new ApiError(
            'Subject is locked after publish',
            409,
            'SUBJECT_LOCKED_AFTER_PUBLISH',
          );
        }
      }

      if (
        nextTitle === undefined &&
        nextSubject === undefined &&
        input.minReviewRounds === undefined
      ) {
        return group;
      }

      const updated = await this.taskGroupMapper.updateMeta(
        group.id,
        {
          ...(nextTitle !== undefined ? { title: nextTitle } : {}),
          ...(nextSubject !== undefined ? { subject: nextSubject } : {}),
          ...(input.minReviewRounds !== undefined
            ? { minReviewRounds: input.minReviewRounds }
            : {}),
        },
        client,
      );
      if (!updated) {
        throw new ApiError('Task group not found', 404, 'TASK_GROUP_NOT_FOUND');
      }

      await this.complianceAuditLogMapper.insert(
        {
          accountId: input.creatorAccountId,
          actorId: input.creatorAccountId,
          eventType: 'TASK_GROUP_META_UPDATED',
          payload: {
            taskGroupId: group.id,
            ...(nextTitle !== undefined
              ? { previousTitle: group.title, title: nextTitle }
              : {}),
            ...(nextSubject !== undefined
              ? { previousSubject: group.subject, subject: nextSubject }
              : {}),
            ...(input.minReviewRounds !== undefined
              ? { minReviewRounds: input.minReviewRounds }
              : {}),
          },
        },
        client,
      );

      return updated;
    });
  }

  async listManagedGroups(accountId: string): Promise<TaskGroupRow[]> {
    const own = await this.taskGroupMapper.listByCreator(accountId);
    const isPermanentRootAdmin = await isActivePermanentRootAdmin(
      this.userProfileMapper,
      accountId,
    );
    if (!isPermanentRootAdmin) {
      return own;
    }

    const starters = await this.taskGroupMapper.listOfficialStarterGroupsForManagement();
    const merged = [...own];
    const seenIds = new Set(own.map((group) => group.id));
    for (const group of starters) {
      if (!seenIds.has(group.id)) {
        seenIds.add(group.id);
        merged.push(group);
      }
    }
    return merged;
  }

  async listGroupTasks(
    creatorAccountId: string,
    groupId: string,
  ): Promise<ListGroupTasksResult> {
    const taskGroup = await this.taskGroupMapper.findById(groupId);
    if (!taskGroup) {
      throw new ApiError('Task group not found', 404, 'TASK_GROUP_NOT_FOUND');
    }
    if (taskGroup.creator_account_id !== creatorAccountId) {
      const isAllowedAdmin =
        taskGroup.is_official_starter === true &&
        (await isActivePermanentRootAdmin(this.userProfileMapper, creatorAccountId));
      if (!isAllowedAdmin) {
        throw new ApiError(
          'Forbidden task group access',
          403,
          'TASK_GROUP_FORBIDDEN',
        );
      }
    }

    const tasks = await this.taskMapper.listActiveByGroup(groupId);
    if (tasks.length === 0) {
      return { taskGroup, tasks: [] };
    }

    const steps = await this.taskStepMapper.listByTaskIds(tasks.map((task) => task.id));
    const stepsByTaskId = new Map<string, TaskStepRow[]>();
    for (const step of steps) {
      const existing = stepsByTaskId.get(step.task_id);
      if (existing) {
        existing.push(step);
      } else {
        stepsByTaskId.set(step.task_id, [step]);
      }
    }
    for (const taskSteps of stepsByTaskId.values()) {
      taskSteps.sort((a, b) => a.step_order - b.step_order);
    }

    return {
      taskGroup,
      tasks: tasks.map((task) => ({
        ...task,
        steps: stepsByTaskId.get(task.id) ?? [],
      })),
    };
  }
}
