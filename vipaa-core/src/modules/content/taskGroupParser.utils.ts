/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError } from '@topeetop/shared-core';
import { parseDocument } from 'yaml';
import type { CapabilityKey, TaskGroupCategory } from '../../types/index.js';
import { isValidSubjectCode, type SubjectCode } from './subjectCatalog.utils.js';

export const MAX_TASK_GROUP_PAYLOAD_BYTES = 512 * 1024;
const MAX_TASKS_PER_PARSE = 300;
const MAX_REFERENCE_TEXT_LENGTH = 2000;
const MAX_YAML_ALIAS_COUNT = 50;
const MIN_REVIEW_ROUNDS = 1;
const MAX_REVIEW_ROUNDS = 5;

const VALID_CATEGORIES = new Set<TaskGroupCategory>(['SPACED_REPETITION', 'ONE_TIME']);
const VALID_CAPABILITY_KEYS = new Set<CapabilityKey>([
  'voice_recite',
  'vision_dictation',
  'vision_blanks',
]);

export interface TaskGroupValidationIssue {
  item_index: number | null;
  field_path: string;
  reason_code: string;
}

export interface ParsedTaskItem {
  title: string;
  capability_key: CapabilityKey;
  payload: Record<string, unknown>;
}

export interface ParsedTaskGroupPayload {
  title: string;
  category: TaskGroupCategory;
  sub_category: string;
  subject: SubjectCode;
  group_type: string;
  min_review_rounds?: number;
  tasks: ParsedTaskItem[];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function throwValidationError(issues: TaskGroupValidationIssue[]): never {
  throw new ApiError(
    'Task group payload validation failed',
    400,
    'TASK_GROUP_VALIDATION_FAILED',
    { issues },
  );
}

function parseRawPayload(raw: string, format: 'json' | 'yaml'): unknown {
  if (format === 'json') {
    try {
      return JSON.parse(raw) as unknown;
    } catch {
      throwValidationError([
        { item_index: null, field_path: '$', reason_code: 'INVALID_JSON' },
      ]);
    }
  }

  try {
    const doc = parseDocument(raw, {
      schema: 'core',
      uniqueKeys: true,
    });

    if (doc.errors.length > 0) {
      throwValidationError([
        { item_index: null, field_path: '$', reason_code: 'INVALID_YAML' },
      ]);
    }

    if (doc.warnings.some((warning) => warning.code === 'TAG_RESOLVE_FAILED')) {
      throwValidationError([
        { item_index: null, field_path: '$', reason_code: 'UNSUPPORTED_YAML_TAG' },
      ]);
    }

    return doc.toJS({ maxAliasCount: MAX_YAML_ALIAS_COUNT }) as unknown;
  } catch (error) {
    if (ApiError.isApiError(error)) {
      throw error;
    }
    const message = error instanceof Error ? error.message : '';
    const reasonCode = message.toLowerCase().includes('alias')
      ? 'YAML_ALIAS_LIMIT_EXCEEDED'
      : 'INVALID_YAML';
    throwValidationError([
      { item_index: null, field_path: '$', reason_code: reasonCode },
    ]);
  }
}

function readRequiredString(
  record: Record<string, unknown>,
  field: string,
  issues: TaskGroupValidationIssue[],
  itemIndex: number | null = null,
  fieldPath: string = field,
): string | null {
  const value = record[field];
  if (typeof value !== 'string' || value.trim().length === 0) {
    issues.push({
      item_index: itemIndex,
      field_path: fieldPath,
      reason_code: value === undefined || value === null ? 'REQUIRED' : 'INVALID_STRING',
    });
    return null;
  }
  return value.trim();
}

function parseTaskItem(
  item: unknown,
  index: number,
  issues: TaskGroupValidationIssue[],
): ParsedTaskItem | null {
  const basePath = `tasks[${index}]`;
  if (!isPlainObject(item)) {
    issues.push({
      item_index: index,
      field_path: basePath,
      reason_code: 'INVALID_OBJECT',
    });
    return null;
  }

  const title = readRequiredString(item, 'title', issues, index, `${basePath}.title`);

  const rawCapability = item.capability_key;
  let capabilityKey: CapabilityKey | null = null;
  if (
    typeof rawCapability !== 'string' ||
    !VALID_CAPABILITY_KEYS.has(rawCapability as CapabilityKey)
  ) {
    issues.push({
      item_index: index,
      field_path: `${basePath}.capability_key`,
      reason_code:
        rawCapability === undefined || rawCapability === null
          ? 'REQUIRED'
          : 'INVALID_ENUM',
    });
  } else {
    capabilityKey = rawCapability as CapabilityKey;
  }

  const rawPayload = item.payload;
  let payload: Record<string, unknown> | null = null;
  if (!isPlainObject(rawPayload)) {
    issues.push({
      item_index: index,
      field_path: `${basePath}.payload`,
      reason_code:
        rawPayload === undefined || rawPayload === null ? 'REQUIRED' : 'INVALID_OBJECT',
    });
  } else {
    payload = rawPayload;
    if (
      Object.prototype.hasOwnProperty.call(payload, 'reference_text') &&
      payload.reference_text !== undefined
    ) {
      if (typeof payload.reference_text !== 'string') {
        issues.push({
          item_index: index,
          field_path: `${basePath}.payload.reference_text`,
          reason_code: 'INVALID_TYPE',
        });
      } else if (payload.reference_text.length > MAX_REFERENCE_TEXT_LENGTH) {
        issues.push({
          item_index: index,
          field_path: `${basePath}.payload.reference_text`,
          reason_code: 'TEXT_TOO_LONG',
        });
      }
    }
  }

  if (title === null || capabilityKey === null || payload === null) {
    return null;
  }

  return {
    title,
    capability_key: capabilityKey,
    payload,
  };
}

export function parseTaskGroupPayload(
  raw: string,
  format: 'json' | 'yaml',
): ParsedTaskGroupPayload {
  if (typeof raw !== 'string') {
    throwValidationError([
      { item_index: null, field_path: '$', reason_code: 'INVALID_TYPE' },
    ]);
  }

  if (Buffer.byteLength(raw, 'utf8') > MAX_TASK_GROUP_PAYLOAD_BYTES) {
    throw new ApiError('Task group payload exceeds size limit', 400, 'PAYLOAD_TOO_LARGE');
  }

  const parsed = parseRawPayload(raw, format);
  if (!isPlainObject(parsed)) {
    throwValidationError([
      { item_index: null, field_path: '$', reason_code: 'INVALID_OBJECT' },
    ]);
  }

  const issues: TaskGroupValidationIssue[] = [];

  const title = readRequiredString(parsed, 'title', issues);
  const subCategory = readRequiredString(parsed, 'sub_category', issues);
  const rawSubject = readRequiredString(parsed, 'subject', issues);
  let subject: SubjectCode | null = null;
  if (rawSubject !== null) {
    if (isValidSubjectCode(rawSubject)) {
      subject = rawSubject;
    } else {
      issues.push({
        item_index: null,
        field_path: 'subject',
        reason_code: 'INVALID_ENUM',
      });
    }
  }
  const groupType = readRequiredString(parsed, 'group_type', issues);

  const rawCategory = parsed.category;
  let category: TaskGroupCategory | null = null;
  if (
    typeof rawCategory !== 'string' ||
    !VALID_CATEGORIES.has(rawCategory as TaskGroupCategory)
  ) {
    issues.push({
      item_index: null,
      field_path: 'category',
      reason_code:
        rawCategory === undefined || rawCategory === null ? 'REQUIRED' : 'INVALID_ENUM',
    });
  } else {
    category = rawCategory as TaskGroupCategory;
  }

  let minReviewRounds: number | undefined;
  if (parsed.min_review_rounds !== undefined) {
    if (
      typeof parsed.min_review_rounds !== 'number' ||
      !Number.isInteger(parsed.min_review_rounds) ||
      parsed.min_review_rounds < MIN_REVIEW_ROUNDS ||
      parsed.min_review_rounds > MAX_REVIEW_ROUNDS
    ) {
      issues.push({
        item_index: null,
        field_path: 'min_review_rounds',
        reason_code: 'OUT_OF_RANGE',
      });
    } else {
      minReviewRounds = parsed.min_review_rounds;
    }
  }

  const tasks: ParsedTaskItem[] = [];
  const rawTasks = parsed.tasks;
  if (!Array.isArray(rawTasks)) {
    issues.push({
      item_index: null,
      field_path: 'tasks',
      reason_code: rawTasks === undefined || rawTasks === null ? 'REQUIRED' : 'INVALID_ARRAY',
    });
  } else if (rawTasks.length === 0) {
    issues.push({
      item_index: null,
      field_path: 'tasks',
      reason_code: 'EMPTY_ARRAY',
    });
  } else if (rawTasks.length > MAX_TASKS_PER_PARSE) {
    issues.push({
      item_index: null,
      field_path: 'tasks',
      reason_code: 'TASK_COUNT_EXCEEDED',
    });
  } else {
    for (let index = 0; index < rawTasks.length; index += 1) {
      const parsedTask = parseTaskItem(rawTasks[index], index, issues);
      if (parsedTask !== null) {
        tasks.push(parsedTask);
      }
    }
  }

  if (issues.length > 0) {
    throwValidationError(issues);
  }

  const result: ParsedTaskGroupPayload = {
    title: title as string,
    category: category as TaskGroupCategory,
    sub_category: subCategory as string,
    subject: subject as SubjectCode,
    group_type: groupType as string,
    tasks,
  };

  if (minReviewRounds !== undefined) {
    result.min_review_rounds = minReviewRounds;
  }

  return result;
}
