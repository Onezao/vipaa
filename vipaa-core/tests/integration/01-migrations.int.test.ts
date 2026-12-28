/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import {
  EXPECTED_VIPAA_TABLES,
  applyAllMigrations,
  createEphemeralPgContext,
  type PgTestContext,
} from './helpers/pgTestHarness.js';
import { seedUserProfile } from './helpers/seedFactory.js';

interface PgErrorShape {
  code?: string;
  constraint?: string;
  message?: string;
}

async function expectPgError(
  promise: Promise<unknown>,
  code: string,
  constraint?: string,
): Promise<PgErrorShape> {
  try {
    await promise;
  } catch (error) {
    const shape = error as PgErrorShape;
    expect(shape.code).toBe(code);
    if (constraint) {
      expect(shape.constraint).toBe(constraint);
    }
    return shape;
  }
  throw new Error(
    `Expected PostgreSQL error ${code}${constraint ? ` (${constraint})` : ''} but query succeeded`,
  );
}

describe('L3 migrations against real PostgreSQL', () => {
  let ctx: PgTestContext;

  beforeAll(async () => {
    ctx = await createEphemeralPgContext('migrations');
    await seedUserProfile(ctx.db, { accountId: 'ACCINTCK0001', nickname: 'Constraint User 1' });
    await seedUserProfile(ctx.db, { accountId: 'ACCINTCK0002', nickname: 'Constraint User 2' });
  });

  afterAll(async () => {
    await ctx.assertInvariantsClean();
    await ctx.dispose();
  });

  it('creates vipaa schema with all 15 tables from an empty database', async () => {
    const schemaRows = await ctx.query<{ schema_name: string }>(
      `SELECT schema_name
       FROM information_schema.schemata
       WHERE schema_name = 'vipaa'`,
    );
    expect(schemaRows).toHaveLength(1);

    const tableRows = await ctx.query<{ table_name: string }>(
      `SELECT table_name
       FROM information_schema.tables
       WHERE table_schema = 'vipaa' AND table_type = 'BASE TABLE'
       ORDER BY table_name`,
    );
    expect(tableRows.map((row) => row.table_name)).toEqual([...EXPECTED_VIPAA_TABLES]);
  });

  it('creates key indexes, unique constraints, and foreign keys', async () => {
    const indexRows = await ctx.query<{ indexname: string; indexdef: string }>(
      `SELECT indexname, indexdef
       FROM pg_indexes
       WHERE schemaname = 'vipaa'`,
    );
    const indexMap = new Map(indexRows.map((row) => [row.indexname, row.indexdef]));

    const expectedIndexes = [
      'idx_compliance_audit_logs_account_created',
      'idx_task_groups_creator_status',
      'idx_tasks_group_status_order',
      'idx_tasks_group_dedupe_active',
      'uq_task_steps_task_order',
      'idx_subscription_codes_group_status',
      'idx_subscriptions_account_status_pinned',
      'idx_task_progress_account_status_due',
      'uq_task_progress_account_task',
      'uq_attempt_records_account_idempotency',
      'idx_attempt_records_account_created',
      'idx_attempt_records_account_task_created',
      'idx_attempt_media_expires_uncleaned',
      'uq_daily_ai_quotas_account_date',
      'uq_daily_study_stats_account_date',
      'uq_grading_idempotency_account_key',
      'uq_grading_idempotency_in_flight',
      'uq_subscriptions_account_group',
    ];
    for (const indexName of expectedIndexes) {
      expect(indexMap.has(indexName)).toBe(true);
    }

    const partialDef = indexMap.get('uq_grading_idempotency_in_flight') ?? '';
    expect(partialDef).toMatch(/UNIQUE INDEX/i);
    expect(partialDef).toMatch(/IN_FLIGHT/);

    const uniqueConstraintRows = await ctx.query<{ conname: string }>(
      `SELECT conname
       FROM pg_constraint
       WHERE connamespace = 'vipaa'::regnamespace AND contype = 'u'`,
    );
    const uniqueNames = new Set(uniqueConstraintRows.map((row) => row.conname));
    for (const constraintName of [
      'uq_task_steps_task_order',
      'uq_subscriptions_account_group',
      'uq_task_progress_account_task',
      'uq_attempt_records_account_idempotency',
      'uq_daily_ai_quotas_account_date',
      'uq_daily_study_stats_account_date',
      'uq_grading_idempotency_account_key',
    ]) {
      expect(uniqueNames.has(constraintName)).toBe(true);
    }

    const fkRows = await ctx.query<{ table_name: string; constraint_name: string }>(
      `SELECT tc.table_name, tc.constraint_name
       FROM information_schema.table_constraints tc
       WHERE tc.table_schema = 'vipaa' AND tc.constraint_type = 'FOREIGN KEY'`,
    );
    const fkTables = new Set(fkRows.map((row) => row.table_name));
    expect(fkTables.has('tasks')).toBe(true);
    expect(fkTables.has('task_steps')).toBe(true);
    expect(fkTables.has('subscription_codes')).toBe(true);
    expect(fkTables.has('subscriptions')).toBe(true);
    expect(fkTables.has('task_progress')).toBe(true);
  });

  it('seeds 2 official starter groups, 5 active tasks, 5 steps, and 8 system configs', async () => {
    const starterGroups = await ctx.query<{
      id: string;
      status: string;
      visibility: string;
      active_task_count: number;
      subscriber_count: number;
    }>(
      `SELECT id, status, visibility, active_task_count, subscriber_count
       FROM vipaa.task_groups
       WHERE is_official_starter = TRUE
       ORDER BY id ASC`,
    );
    expect(starterGroups.map((row) => row.id)).toEqual(['GRPSTARTCN01', 'GRPSTARTEN01']);
    for (const group of starterGroups) {
      expect(group.status).toBe('PUBLISHED');
      expect(group.visibility).toBe('PUBLIC');
      expect(group.subscriber_count).toBe(0);
    }
    expect(starterGroups.find((row) => row.id === 'GRPSTARTCN01')?.active_task_count).toBe(3);
    expect(starterGroups.find((row) => row.id === 'GRPSTARTEN01')?.active_task_count).toBe(2);

    const starterTaskRows = await ctx.query<{ id: string; task_group_id: string; status: string }>(
      `SELECT id, task_group_id, status
       FROM vipaa.tasks
       WHERE id IN (
         'TSKSTRTCN001', 'TSKSTRTCN002', 'TSKSTRTCN003',
         'TSKSTRTEN001', 'TSKSTRTEN002'
       )
       ORDER BY id ASC`,
    );
    expect(starterTaskRows).toHaveLength(5);
    expect(starterTaskRows.every((row) => row.status === 'ACTIVE')).toBe(true);
    expect(starterTaskRows.filter((row) => row.task_group_id === 'GRPSTARTCN01')).toHaveLength(3);
    expect(starterTaskRows.filter((row) => row.task_group_id === 'GRPSTARTEN01')).toHaveLength(2);

    const starterStepRows = await ctx.query<{
      id: string;
      task_id: string;
      step_order: number;
      capability_key: string;
    }>(
      `SELECT id, task_id, step_order, capability_key
       FROM vipaa.task_steps
       WHERE id IN (
         'STPSTRTCN001', 'STPSTRTCN002', 'STPSTRTCN003',
         'STPSTRTEN001', 'STPSTRTEN002'
       )
       ORDER BY id ASC`,
    );
    expect(starterStepRows).toHaveLength(5);
    expect(starterStepRows.every((row) => row.step_order === 1)).toBe(true);

    const configRows = await ctx.query<{ config_key: string; config_value: unknown }>(
      `SELECT config_key, config_value
       FROM vipaa.system_configs
       ORDER BY config_key ASC`,
    );
    expect(configRows).toHaveLength(8);
    const configMap = new Map(configRows.map((row) => [row.config_key, row.config_value]));
    expect(configMap.get('registration_enabled')).toBe(true);
    expect(configMap.get('global_ai_circuit_breaker_manual')).toBe(false);
    expect(configMap.get('global_daily_ai_cost_limit_fen')).toBe(5000);
    expect(configMap.get('learner_daily_voice_sec_limit')).toBe(300);
    expect(configMap.get('creator_daily_tts_limit')).toBe(50);
  });

  it('is idempotent when migrations are re-applied', async () => {
    const countAll = async (): Promise<Record<string, number>> => {
      const groups = await ctx.query<{ total: number }>(
        `SELECT COUNT(*)::int AS total FROM vipaa.task_groups`,
      );
      const tasks = await ctx.query<{ total: number }>(
        `SELECT COUNT(*)::int AS total FROM vipaa.tasks`,
      );
      const steps = await ctx.query<{ total: number }>(
        `SELECT COUNT(*)::int AS total FROM vipaa.task_steps`,
      );
      const configs = await ctx.query<{ total: number }>(
        `SELECT COUNT(*)::int AS total FROM vipaa.system_configs`,
      );
      return {
        groups: Number(groups[0]?.total ?? 0),
        tasks: Number(tasks[0]?.total ?? 0),
        steps: Number(steps[0]?.total ?? 0),
        configs: Number(configs[0]?.total ?? 0),
      };
    };

    const before = await countAll();
    await applyAllMigrations(ctx.dbUrl);
    await ctx.reapplyMigrations();
    const after = await countAll();
    expect(after).toEqual(before);
    expect(after.groups).toBeGreaterThanOrEqual(2);
    expect(after.tasks).toBeGreaterThanOrEqual(5);
    expect(after.steps).toBeGreaterThanOrEqual(5);
    expect(after.configs).toBe(8);
  });

  it('enforces CHECK constraints on real writes', async () => {
    await expectPgError(
      ctx.query(
        `INSERT INTO vipaa.user_profiles (account_id, account_status)
         VALUES ($1, $2)`,
        ['ACCINTCK0003', 'LOCKED'],
      ),
      '23514',
      'user_profiles_account_status_check',
    );

    await expectPgError(
      ctx.query(
        `INSERT INTO vipaa.user_profiles (account_id, locale)
         VALUES ($1, $2)`,
        ['ACCINTCK0004', 'fr-FR'],
      ),
      '23514',
      'user_profiles_locale_check',
    );

    await expectPgError(
      ctx.query(
        `INSERT INTO vipaa.task_steps (
           id, task_id, step_order, step_role, capability_key, payload
         )
         VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
        ['STPINTCK0001', 'TSKSTRTCN001', 9, 'LEARN', 'unknown_skill', '{}'],
      ),
      '23514',
      'task_steps_capability_key_check',
    );

    await expectPgError(
      ctx.query(
        `INSERT INTO vipaa.attempt_records (
           id, account_id, task_group_id, task_id, step_id, capability_key,
           practice_mode, status, task_content_snapshot, idempotency_key
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10)`,
        [
          'ATTINTCK0001',
          'ACCINTCK0001',
          'GRPSTARTCN01',
          'TSKSTRTCN001',
          'STPSTRTCN001',
          'voice_recite',
          'ROAMING',
          'PASSED',
          '{}',
          'ck_practice_mode',
        ],
      ),
      '23514',
      'attempt_records_practice_mode_check',
    );
  });

  it('enforces UNIQUE constraints and partial unique index on real writes', async () => {
    await expectPgError(
      ctx.query(
        `INSERT INTO vipaa.task_steps (
           id, task_id, step_order, step_role, capability_key, payload
         )
         VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
        ['STPINTCK0002', 'TSKSTRTCN001', 1, 'LEARN', 'voice_recite', '{}'],
      ),
      '23505',
      'uq_task_steps_task_order',
    );

    const insertedSubscription = await ctx.query<{ id: string }>(
      `INSERT INTO vipaa.subscriptions (id, account_id, task_group_id)
       VALUES ($1, $2, $3)
       RETURNING id`,
      ['SUBINTCK0001', 'ACCINTCK0001', 'GRPSTARTCN01'],
    );
    expect(insertedSubscription[0]?.id).toBe('SUBINTCK0001');

    await expectPgError(
      ctx.query(
        `INSERT INTO vipaa.subscriptions (id, account_id, task_group_id)
         VALUES ($1, $2, $3)`,
        ['SUBINTCK0002', 'ACCINTCK0001', 'GRPSTARTCN01'],
      ),
      '23505',
      'uq_subscriptions_account_group',
    );

    const futureIso = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    await ctx.query(
      `INSERT INTO vipaa.grading_idempotency_records (
         id, account_id, idempotency_key, state, lock_expires_at, expires_at
       )
       VALUES ($1, $2, $3, 'IN_FLIGHT', $4::timestamptz, $5::timestamptz)`,
      ['GIDINTCK0001', 'ACCINTCK0001', 'inflight_key_1', futureIso, futureIso],
    );

    await expectPgError(
      ctx.query(
        `INSERT INTO vipaa.grading_idempotency_records (
           id, account_id, idempotency_key, state, lock_expires_at, expires_at
         )
         VALUES ($1, $2, $3, 'IN_FLIGHT', $4::timestamptz, $5::timestamptz)`,
        ['GIDINTCK0002', 'ACCINTCK0001', 'inflight_key_2', futureIso, futureIso],
      ),
      '23505',
      'uq_grading_idempotency_in_flight',
    );

    await ctx.query(
      `UPDATE vipaa.grading_idempotency_records
       SET state = 'SUCCEEDED'
       WHERE id = $1`,
      ['GIDINTCK0001'],
    );
    const secondInFlight = await ctx.query<{ id: string }>(
      `INSERT INTO vipaa.grading_idempotency_records (
         id, account_id, idempotency_key, state, lock_expires_at, expires_at
       )
       VALUES ($1, $2, $3, 'IN_FLIGHT', $4::timestamptz, $5::timestamptz)
       RETURNING id`,
      ['GIDINTCK0002', 'ACCINTCK0001', 'inflight_key_2', futureIso, futureIso],
    );
    expect(secondInFlight[0]?.id).toBe('GIDINTCK0002');

    await ctx.query(
      `INSERT INTO vipaa.grading_idempotency_records (
         id, account_id, idempotency_key, state, lock_expires_at, expires_at
       )
       VALUES ($1, $2, $3, 'SUCCEEDED', $4::timestamptz, $5::timestamptz)`,
      ['GIDINTCK0003', 'ACCINTCK0002', 'dup_key_1', futureIso, futureIso],
    );
    await expectPgError(
      ctx.query(
        `INSERT INTO vipaa.grading_idempotency_records (
           id, account_id, idempotency_key, state, lock_expires_at, expires_at
         )
         VALUES ($1, $2, $3, 'FAILED_RETRYABLE', $4::timestamptz, $5::timestamptz)`,
        ['GIDINTCK0004', 'ACCINTCK0002', 'dup_key_1', futureIso, futureIso],
      ),
      '23505',
      'uq_grading_idempotency_account_key',
    );

    await expectPgError(
      ctx.query(
        `INSERT INTO vipaa.task_progress (
           id, account_id, task_group_id, task_id
         )
         VALUES ($1, $2, $3, $4)`,
        ['TPRINTCK0001', 'ACCINTCK0001', 'GRPSTARTCN01', 'TSKMISSING01'],
      ),
      '23503',
    );
  });
});
