/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError } from '@topeetop/shared-core';
import {
  MAX_TASK_GROUP_PAYLOAD_BYTES,
  parseTaskGroupPayload,
  type TaskGroupValidationIssue,
} from '../../src/modules/content/taskGroupParser.utils.js';

function catchApiError(fn: () => unknown): ApiError {
  try {
    fn();
  } catch (error) {
    if (ApiError.isApiError(error)) {
      return error;
    }
    throw error;
  }
  throw new Error('Expected function to throw ApiError');
}

function getIssues(error: ApiError): TaskGroupValidationIssue[] {
  const details = error.details as { issues: TaskGroupValidationIssue[] };
  return details.issues;
}

describe('taskGroupParser', () => {
  it('exposes the 512 KB payload limit constant', () => {
    expect(MAX_TASK_GROUP_PAYLOAD_BYTES).toBe(512 * 1024);
  });

  it('parses a valid JSON payload', () => {
    const raw = JSON.stringify({
      title: 'Grade 3 Poetry',
      category: 'SPACED_REPETITION',
      sub_category: 'recitation',
      subject: 'CHINESE',
      group_type: 'course',
      min_review_rounds: 3,
      tasks: [
        {
          title: 'Poem 1',
          capability_key: 'voice_recite',
          payload: {
            reference_text: 'Spring morning sleeps unaware of dawn.',
          },
        },
        {
          title: 'Dictation 1',
          capability_key: 'vision_dictation',
          payload: {
            reference_text: 'apple banana orange',
          },
        },
      ],
    });

    const parsed = parseTaskGroupPayload(raw, 'json');
    expect(parsed).toEqual({
      title: 'Grade 3 Poetry',
      category: 'SPACED_REPETITION',
      sub_category: 'recitation',
      subject: 'CHINESE',
      group_type: 'course',
      min_review_rounds: 3,
      tasks: [
        {
          title: 'Poem 1',
          capability_key: 'voice_recite',
          payload: {
            reference_text: 'Spring morning sleeps unaware of dawn.',
          },
        },
        {
          title: 'Dictation 1',
          capability_key: 'vision_dictation',
          payload: {
            reference_text: 'apple banana orange',
          },
        },
      ],
    });
  });

  it('parses a valid YAML payload without optional min_review_rounds', () => {
    const raw = `
title: Vocabulary Sprint
category: ONE_TIME
sub_category: vocabulary
subject: ENGLISH
group_type: worksheet
tasks:
  - title: Unit 1 Blanks
    capability_key: vision_blanks
    payload:
      reference_text: Fill in the blanks with the correct tense.
`;

    const parsed = parseTaskGroupPayload(raw, 'yaml');
    expect(parsed).toEqual({
      title: 'Vocabulary Sprint',
      category: 'ONE_TIME',
      sub_category: 'vocabulary',
      subject: 'ENGLISH',
      group_type: 'worksheet',
      tasks: [
        {
          title: 'Unit 1 Blanks',
          capability_key: 'vision_blanks',
          payload: {
            reference_text: 'Fill in the blanks with the correct tense.',
          },
        },
      ],
    });
    expect(parsed.min_review_rounds).toBeUndefined();
  });

  it('rejects raw payloads exceeding 512 KB with PAYLOAD_TOO_LARGE', () => {
    const oversized = 'a'.repeat(MAX_TASK_GROUP_PAYLOAD_BYTES + 1);
    const error = catchApiError(() => parseTaskGroupPayload(oversized, 'json'));
    expect(error.statusCode).toBe(400);
    expect(error.errorCode).toBe('PAYLOAD_TOO_LARGE');
  });

  it('rejects malformed JSON with TASK_GROUP_VALIDATION_FAILED', () => {
    const error = catchApiError(() => parseTaskGroupPayload('{ invalid json', 'json'));
    expect(error.statusCode).toBe(400);
    expect(error.errorCode).toBe('TASK_GROUP_VALIDATION_FAILED');
    expect(getIssues(error)).toEqual([
      { item_index: null, field_path: '$', reason_code: 'INVALID_JSON' },
    ]);
  });

  it('rejects malformed YAML and duplicate keys with TASK_GROUP_VALIDATION_FAILED', () => {
    const badSyntax = catchApiError(() => parseTaskGroupPayload('title: [unclosed', 'yaml'));
    expect(badSyntax.statusCode).toBe(400);
    expect(badSyntax.errorCode).toBe('TASK_GROUP_VALIDATION_FAILED');
    expect(getIssues(badSyntax)[0]?.reason_code).toBe('INVALID_YAML');

    const dupKey = catchApiError(() =>
      parseTaskGroupPayload('title: First\ntitle: Second\n', 'yaml'),
    );
    expect(dupKey.statusCode).toBe(400);
    expect(dupKey.errorCode).toBe('TASK_GROUP_VALIDATION_FAILED');
    expect(getIssues(dupKey)[0]?.reason_code).toBe('INVALID_YAML');
  });

  it('rejects custom YAML tags', () => {
    const raw = `
title: !custom Hacked
category: ONE_TIME
sub_category: vocab
subject: ENGLISH
group_type: list
tasks:
  - title: Task 1
    capability_key: voice_recite
    payload:
      reference_text: hello
`;
    const error = catchApiError(() => parseTaskGroupPayload(raw, 'yaml'));
    expect(error.statusCode).toBe(400);
    expect(error.errorCode).toBe('TASK_GROUP_VALIDATION_FAILED');
    expect(getIssues(error)).toEqual([
      { item_index: null, field_path: '$', reason_code: 'UNSUPPORTED_YAML_TAG' },
    ]);
  });

  it('reports exact item_index and field_path for missing title and reference_text > 2000', () => {
    const raw = JSON.stringify({
      title: 'Test Group',
      category: 'SPACED_REPETITION',
      sub_category: 'recitation',
      subject: 'CHINESE',
      group_type: 'course',
      tasks: [
        {
          title: 'Valid Task',
          capability_key: 'voice_recite',
          payload: { reference_text: 'ok' },
        },
        {
          title: '',
          capability_key: 'voice_recite',
          payload: { reference_text: 'ok' },
        },
        {
          title: 'Too Long Text',
          capability_key: 'voice_recite',
          payload: { reference_text: 'x'.repeat(2001) },
        },
      ],
    });

    const error = catchApiError(() => parseTaskGroupPayload(raw, 'json'));
    expect(error.statusCode).toBe(400);
    expect(error.errorCode).toBe('TASK_GROUP_VALIDATION_FAILED');
    expect(getIssues(error)).toEqual([
      {
        item_index: 1,
        field_path: 'tasks[1].title',
        reason_code: 'INVALID_STRING',
      },
      {
        item_index: 2,
        field_path: 'tasks[2].payload.reference_text',
        reason_code: 'TEXT_TOO_LONG',
      },
    ]);
  });

  it('rejects more than 300 tasks with TASK_COUNT_EXCEEDED', () => {
    const tasks = Array.from({ length: 301 }, (_, idx) => ({
      title: `Task ${idx}`,
      capability_key: 'voice_recite',
      payload: { reference_text: 'short' },
    }));
    const raw = JSON.stringify({
      title: 'Too Many Tasks',
      category: 'SPACED_REPETITION',
      sub_category: 'recitation',
      subject: 'CHINESE',
      group_type: 'course',
      tasks,
    });

    const error = catchApiError(() => parseTaskGroupPayload(raw, 'json'));
    expect(error.statusCode).toBe(400);
    expect(error.errorCode).toBe('TASK_GROUP_VALIDATION_FAILED');
    expect(getIssues(error)).toEqual([
      {
        item_index: null,
        field_path: 'tasks',
        reason_code: 'TASK_COUNT_EXCEEDED',
      },
    ]);
  });

  it('requires subject and rejects values outside the controlled catalog', () => {
    const base = {
      title: 'Subject Check',
      category: 'SPACED_REPETITION',
      sub_category: 'recitation',
      group_type: 'course',
      tasks: [
        {
          title: 'Poem 1',
          capability_key: 'voice_recite',
          payload: { reference_text: 'ok' },
        },
      ],
    };

    const missing = catchApiError(() => parseTaskGroupPayload(JSON.stringify(base), 'json'));
    expect(missing.statusCode).toBe(400);
    expect(missing.errorCode).toBe('TASK_GROUP_VALIDATION_FAILED');
    expect(getIssues(missing)).toEqual([
      { item_index: null, field_path: 'subject', reason_code: 'REQUIRED' },
    ]);

    const invalid = catchApiError(() =>
      parseTaskGroupPayload(JSON.stringify({ ...base, subject: 'literature' }), 'json'),
    );
    expect(invalid.statusCode).toBe(400);
    expect(invalid.errorCode).toBe('TASK_GROUP_VALIDATION_FAILED');
    expect(getIssues(invalid)).toEqual([
      { item_index: null, field_path: 'subject', reason_code: 'INVALID_ENUM' },
    ]);
  });

  it('rejects YAML bombs with excessive alias expansion', () => {
    const bomb = [
      'a: &a [lol, lol, lol, lol, lol, lol, lol, lol, lol]',
      'b: &b [*a, *a, *a, *a, *a, *a, *a, *a, *a]',
      'c: &c [*b, *b, *b, *b, *b, *b, *b, *b, *b]',
      'd: &d [*c, *c, *c, *c, *c, *c, *c, *c, *c]',
    ].join('\n');

    const error = catchApiError(() => parseTaskGroupPayload(bomb, 'yaml'));
    expect(error.statusCode).toBe(400);
    expect(error.errorCode).toBe('TASK_GROUP_VALIDATION_FAILED');
    expect(getIssues(error)).toEqual([
      {
        item_index: null,
        field_path: '$',
        reason_code: 'YAML_ALIAS_LIMIT_EXCEEDED',
      },
    ]);
  });
});
