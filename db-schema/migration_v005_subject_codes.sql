-- Vipaa Subject Codes Migration v005
-- Normalizes vipaa.task_groups.subject to the controlled 11-code catalog
-- (CHINESE/ENGLISH/MATH/HISTORY/GEOGRAPHY/CHEMISTRY/PHYSICS/MORALITY_AND_LAW/BIOLOGY/POLITICS/OTHER),
-- snapshots the previous value into vipaa.compliance_audit_logs for traceability/rollback,
-- then enforces NOT NULL + DEFAULT + CHECK. Idempotent: safe to re-run.

-- 1. Snapshot legacy values before normalization (one deterministic log row per affected task group).
INSERT INTO vipaa.compliance_audit_logs (id, account_id, actor_id, event_type, payload, created_at)
SELECT
  left(md5(g.id || ':subject-normalize'), 12),
  g.creator_account_id,
  g.creator_account_id,
  'SUBJECT_CODE_NORMALIZED',
  jsonb_build_object('taskGroupId', g.id, 'previousSubject', g.subject),
  NOW()
FROM vipaa.task_groups g
WHERE (
  g.subject IS NULL
  OR g.subject NOT IN (
    'CHINESE', 'ENGLISH', 'MATH', 'HISTORY', 'GEOGRAPHY', 'CHEMISTRY',
    'PHYSICS', 'MORALITY_AND_LAW', 'BIOLOGY', 'POLITICS', 'OTHER'
  )
)
AND NOT EXISTS (
  SELECT 1
  FROM vipaa.compliance_audit_logs l
  WHERE l.event_type = 'SUBJECT_CODE_NORMALIZED'
    AND l.payload ->> 'taskGroupId' = g.id
);

-- 2. Normalize legacy values: Chinese aliases map to their code, everything else falls back to OTHER.
UPDATE vipaa.task_groups
SET subject = CASE
  WHEN subject = '语文' THEN 'CHINESE'
  WHEN subject = '英语' THEN 'ENGLISH'
  WHEN subject = '数学' THEN 'MATH'
  WHEN subject = '历史' THEN 'HISTORY'
  WHEN subject = '地理' THEN 'GEOGRAPHY'
  WHEN subject = '化学' THEN 'CHEMISTRY'
  WHEN subject = '物理' THEN 'PHYSICS'
  WHEN subject IN ('道法', '道德与法治') THEN 'MORALITY_AND_LAW'
  WHEN subject = '生物' THEN 'BIOLOGY'
  WHEN subject = '政治' THEN 'POLITICS'
  WHEN subject = '其他' THEN 'OTHER'
  ELSE 'OTHER'
END
WHERE subject IS NULL
   OR subject NOT IN (
     'CHINESE', 'ENGLISH', 'MATH', 'HISTORY', 'GEOGRAPHY', 'CHEMISTRY',
     'PHYSICS', 'MORALITY_AND_LAW', 'BIOLOGY', 'POLITICS', 'OTHER'
   );

-- 3. Enforce NOT NULL + DEFAULT + controlled catalog CHECK (idempotent).
ALTER TABLE vipaa.task_groups ALTER COLUMN subject SET DEFAULT 'OTHER';

UPDATE vipaa.task_groups
SET subject = 'OTHER'
WHERE subject IS NULL;

ALTER TABLE vipaa.task_groups ALTER COLUMN subject SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_task_groups_subject_catalog'
      AND conrelid = 'vipaa.task_groups'::regclass
  ) THEN
    ALTER TABLE vipaa.task_groups
      ADD CONSTRAINT chk_task_groups_subject_catalog
      CHECK (subject IN (
        'CHINESE', 'ENGLISH', 'MATH', 'HISTORY', 'GEOGRAPHY', 'CHEMISTRY',
        'PHYSICS', 'MORALITY_AND_LAW', 'BIOLOGY', 'POLITICS', 'OTHER'
      ));
  END IF;
END $$;
