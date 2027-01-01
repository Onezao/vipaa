-- Vipaa Starter Seed Migration v003
-- Idempotent seeding of 2 official starter task groups (5 active tasks, 5 task steps)
-- using fixed 12-char alphanumeric IDs and explicit `vipaa.` schema prefixes.

INSERT INTO vipaa.task_groups (
  id,
  creator_account_id,
  title,
  category,
  sub_category,
  subject,
  group_type,
  visibility,
  min_review_rounds,
  step_template_key,
  status,
  active_task_count,
  is_official_starter
)
VALUES
  (
    'GRPSTARTCN01',
    'SYSSTARTER01',
    '小学必背经典古诗词（精选）',
    'SPACED_REPETITION',
    '古诗文',
    'CHINESE',
    '背诵',
    'PUBLIC',
    5,
    'SINGLE_STEP',
    'PUBLISHED',
    3,
    TRUE
  ),
  (
    'GRPSTARTEN01',
    'SYSSTARTER01',
    '核心英语高频词汇听写（入门）',
    'SPACED_REPETITION',
    '单词拼写',
    'ENGLISH',
    '听写',
    'PUBLIC',
    5,
    'SINGLE_STEP',
    'PUBLISHED',
    2,
    TRUE
  )
ON CONFLICT (id) DO NOTHING;

INSERT INTO vipaa.tasks (
  id,
  task_group_id,
  sort_order,
  title,
  status,
  content_dedupe_hash
)
VALUES
  ('TSKSTRTCN001', 'GRPSTARTCN01', 1, '望庐山瀑布', 'ACTIVE', NULL),
  ('TSKSTRTCN002', 'GRPSTARTCN01', 2, '静夜思', 'ACTIVE', NULL),
  ('TSKSTRTCN003', 'GRPSTARTCN01', 3, '春晓', 'ACTIVE', NULL),
  ('TSKSTRTEN001', 'GRPSTARTEN01', 1, '自然与天气高频词', 'ACTIVE', NULL),
  ('TSKSTRTEN002', 'GRPSTARTEN01', 2, '校园与学习高频词', 'ACTIVE', NULL)
ON CONFLICT (id) DO NOTHING;

INSERT INTO vipaa.task_steps (
  id,
  task_id,
  step_order,
  step_role,
  capability_key,
  payload,
  tts_status
)
VALUES
  (
    'STPSTRTCN001',
    'TSKSTRTCN001',
    1,
    'LEARN',
    'voice_recite',
    '{"reference_text": "日照香炉生紫烟，遥看瀑布挂前川。飞流直下三千尺，疑是银河落九天。", "language": "zh"}'::jsonb,
    'DRAFT_ON_DEMAND'
  ),
  (
    'STPSTRTCN002',
    'TSKSTRTCN002',
    1,
    'LEARN',
    'voice_recite',
    '{"reference_text": "床前明月光，疑是地上霜。举头望明月，低头思故乡。", "language": "zh"}'::jsonb,
    'DRAFT_ON_DEMAND'
  ),
  (
    'STPSTRTCN003',
    'TSKSTRTCN003',
    1,
    'LEARN',
    'voice_recite',
    '{"reference_text": "春眠不觉晓，处处闻啼鸟。夜来风雨声，花落知多少。", "language": "zh"}'::jsonb,
    'DRAFT_ON_DEMAND'
  ),
  (
    'STPSTRTEN001',
    'TSKSTRTEN001',
    1,
    'LEARN',
    'vision_dictation',
    '{"reference_text": "weather, sunshine, rainbow, mountain, river, forest"}'::jsonb,
    'DRAFT_ON_DEMAND'
  ),
  (
    'STPSTRTEN002',
    'TSKSTRTEN002',
    1,
    'LEARN',
    'vision_dictation',
    '{"reference_text": "library, science, notebook, pencil, classroom, homework"}'::jsonb,
    'DRAFT_ON_DEMAND'
  )
ON CONFLICT DO NOTHING;
