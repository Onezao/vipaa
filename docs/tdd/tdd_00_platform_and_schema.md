/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

# TDD-00 — 全站共用技术底座、数据总模型与能力注册表 (`Platform & Schema`)

| 字段 | 说明 |
| :--- | :--- |
| **层级与定位** | Layer 1 — 全站后端与数据库公共底座（`vipaa.` Schema 唯一设计源头） |
| **覆盖模块 / PRD** | [m0a_auth_and_account.md](../prd/m0a_auth_and_account.md) · [m0b_shared_tts_audio.md](../prd/m0b_shared_tts_audio.md) · [BUSINESS_RULES.md](../BUSINESS_RULES.md) · 支撑 M1 / M2 / M3 / M4 全部垂直模块 |
| **关联架构规范** | [TDD_STANDARDS.md](../TDD_STANDARDS.md) · [CODING_STANDARDS.md](../CODING_STANDARDS.md) · [recite_asr_api_tech_spec.md](./recite_asr_api_tech_spec.md) · [vision_grading_api_tech_spec.md](./vision_grading_api_tech_spec.md) |
| **文档状态** | 已通过 Red-Team 复审 · 封板待实施 (Approved) · 2027-01-01 增补 `task_groups.subject` 受控科目 code 契约 · 2027-01-02 增补 M0B 公用语音合成与共享音频资产底座（已通过 Red-Team 复审收敛） |
| **创建与更新日期** | 2026-12-27（初稿并经 Red-Team 复审修订：一期去 Redis 化增补 3 张 PG 轻基础设施表、注销改两阶段幂等状态机、`attempt_media` 改为预签名占位防误删、补齐 M1/M2/M4 4 处 Schema 缺口、Step 0 幂等覆盖 `422` 糊图终态）；2027-01-01 增补：`task_groups.subject` 明确为受控科目 code 枚举（11 项，`NOT NULL DEFAULT 'OTHER'` + `CHECK`，存量经 `migration_v005` 归一化），业务契约详见 [tdd_m1 §5.6](./tdd_m1_content_and_distribution.md)；2027-01-02 增补 & Red-Team 收敛：对齐 [M0B PRD](../prd/m0b_shared_tts_audio.md) 新增 `vipaa.tts_audio_assets` 与 `vipaa.tts_generation_jobs`（全站扩展为 17 张表，`migration_v006` 采用过渡期兼容 `CHECK` 保回滚安全），新增共用组件六 `SharedTtsService`（批量 `tryAutoMatchReadyAssetsBatch` 防 N+1、投递失败即时补偿 + `expires_at` 180s 惰性超时防卡死、`UPSERT` 状态守卫、`TtsJobCompletionHook` 依赖倒置与删题容错） |

---

## 1. 背景与上下文 (Context)

Vipaa 是面向 10 岁以上学习者与内容创作者的 **纯 UGC 单账号、基于任务组的多步骤学习系统**。在 Monorepo（`vipaa-core` / `vipaa-backend` / `vipaa-worker` / `vipaa-frontend` / `db-schema`）架构下，多个业务域与可插拔 AI 能力共同依赖一批横切技术底座：全站 PostgreSQL `vipaa.` 表模型、中国大陆 `+86` 手机号认证底座、私有对象存储预签名直传与过期清理、AI 配额/熔断/在途并发锁、Step 0 幂等编排器以及内置能力注册表。

本 TDD 作为 **Layer 1 公共底座与全站数据库 Schema SSOT**，统一固化所有跨模块数据表边界与共用组件契约，确保后续 L2 业务域 TDD（M1 / M2 / M4）与 L3 能力插件 TDD（`voice_recite`、`vision_dictation`、`vision_blanks` 及二期扩展）零冲突、零重复建设。

---

## 2. 问题定义与设计原则 (Problem Statement & Motivation)

| 架构挑战 | 不解决的后果 | 本底座应对策略 |
| :--- | :--- | :--- |
| **各业务 TDD 各自建表** | 产生字段冲突、外键/冗余口径不一致、无法一次生成完整幂等迁移脚本 | 由本 TDD 统一管辖 `vipaa.` 全部 17 张表（12 张核心业务表 + 5 张轻量基础设施与公用能力表）的边界、索引与约束，统一规划 `db-schema/migration_vXXX.sql` |
| **账号底座与业务耦合** | 自建 `accounts` / 密码表违背安全合规红线；或跨底座注销发生半提交撕裂 | 强制复用 `@topeetop/auth-core` 承接 `+86` 手机号与密码凭据；业务侧仅维护 `vipaa.user_profiles` 扩展表，注销采用两阶段幂等状态机（先 `DELETING` + 归档，再停用释放手机号 + Worker 补偿） |
| **多模态 AI 能力重复造轮子** | 语音、默写、填空及二期考试各自写一遍配额、熔断、并发锁、幂等与 M2 事务推进 | 抽离统一的 `GradingOrchestratorService` 与编译期 `CapabilityRegistry`（策略插件模式），新增能力零侵入底座 |
| **免费配额遭批量注册与并发穿刺** | 免费邮箱批量薅羊毛、并发双提交或 `422` 糊图弱网重试重复烧钱、跨外部 AI 请求持 DB 锁打爆连接池 | 仅支持中国大陆 `+86` 手机号注册 + 单号每日 8 条短信上限；一期**零 Redis**，用纯 PostgreSQL `grading_idempotency_records` 实现两阶段短事务 + `max_in_flight = 1` + `200/422` 终态幂等 |
| **时区错乱与中英文硬编码** | 切日/热力图/配额重置跨时区漂移；后端报错硬编码中文破坏 i18n | 全站统一 `TIMESTAMPTZ` UTC 存储 + 唯一 `Asia/Shanghai` 自然日工具；`vipaa-core` 零中文 + 大写下划线 `ApiError` |

---

## 3. 范围定义 (Scope)

### 3.1 本期交付范围 (`In Scope — Phase 1 MVP`)
- **全站 `vipaa.` 17 张表数据总模型**（12 张核心业务表 + 5 张零 Redis 轻量基础设施与公用能力表，含 M0B 公用语音合成资产与任务流水表；全部 12 位短 ID `VARCHAR(12)`、`TIMESTAMPTZ`、`JSONB`、幂等迁移规划与一表一 Mapper 映射）。
- **认证与账号安全底座集成**：基于 `@topeetop/auth-core` 的 `+86` 手机号注册、手机号+密码登录、7 天活跃滑动续期、2 次错密图形码、5 次错密锁 24h、两步换绑手机号、普通注销验密 + 两阶段幂等只读归档联动 + 永久主管理员硬锁。
- **6 大共用后端技术组件**：`CapabilityRegistry` & `GradingOrchestratorService`（含 `200/422` 终态幂等与 PG 并发锁）、统一私有媒体预签名占位直传与 Worker 过期清理、纯 PG 全站 AI 配额/日成本熔断（默认 `¥50/日` 可配）、统一北京时间自然日工具、统一 `ApiError` / Zod 校验 / Telemetry 脱敏，以及 **`SharedTtsService` 公用语音合成与指纹去重底座**。

### 3.2 本期范围外 (`Out of Scope — Phase 1`)
- 前端 PWA 外壳、IndexedDB 离线草稿与 Service Worker 三级保护（独立归口 `tdd_01_frontend_pwa_shell.md`）。
- 二期前端【管理员管理】后台页、白名单审批流、OpenAPI Key 推送表及管理员发放额外配额流水表（本期仅在 `quota_source` 与 `user_profiles` 预留扩展位，不建未用空表）。
- M0B 公用语音合成二期扩展项：多用户跨任务在途并发合并订阅广播（`MERGED_IN_FLIGHT`）、零引用静默 180 天自动冷清理调度、多音字注音介入 TTS 指纹/SSML 控制以及前端音频纠错质检面板。

---

## 4. 总体系统架构与包分层 (System Architecture)

```mermaid
flowchart TB
    FE["vipaa-frontend (Vue 3 PWA · :5174)<br/>StepRunnerRegistry + Pinia + IndexedDB"]

    subgraph Server["服务端 Monorepo"]
        BE["vipaa-backend (Fastify · :8080)<br/>Routes + Zod + JWT Auth + RateLimit"]
        WK["vipaa-worker (TaskRelay · :8082)<br/>TTS 生成 / 媒体过期清理 / 成本聚合"]
        CORE["vipaa-core (纯领域核心库 · 零中文)<br/>Services → GradingOrchestrator → CapabilityRegistry → Mappers"]
    end

    subgraph Infra["外部依赖与持久化（严格遵守 TDD_STANDARDS §2 · 一期零 Redis）"]
        AUTH["@topeetop/auth-core<br/>+86 手机号/密码/短信/JWT 底座"]
        PG[("PostgreSQL (vipaa.*)<br/>12 业务表 + 5 基础设施/公用表<br/>(开关/全站成本/并发幂等锁/共享TTS资产与流水)")]
        S3["国内私有对象存储 (OSS/COS)<br/>预签名占位直传 + 24h/90d/180d 清理"]
        AI["百炼 AI 网关<br/>ASR / VLM / TTS"]
    end

    FE -->|HTTPS /api/v1| BE
    FE -. 预签名 PUT/GET .-> S3
    BE --> CORE
    WK --> CORE
    BE --> AUTH
    CORE --> PG
    CORE --> S3
    CORE --> AI
```

### 强制分层红线（对齐 [CODING_STANDARDS.md §1–§2](../CODING_STANDARDS.md)）
1. **跨包导入**：仅允许 `@topeetop/*` 包名引用，严禁相对路径穿透。
2. **SQL 绝对隔离**：全部 SQL 仅写在 `vipaa-core/src/db/*Mapper.ts`（一表一 Mapper，继承 `BaseMapper`，构造函数支持 `db?: DatabaseService` DI）；严禁 Controller / Route / Worker 绕过 Service 直接调用 Mapper。
3. **事务边界**：跨表写操作在 Service 层统一开启短事务并透传事务客户端至 Mapper；**严禁跨越任何外部 HTTP（ASR / VLM / TTS / 短信）持有数据库事务或行锁**。

---

## 5. 全站 `vipaa.` 数据库总模型 (Database Schema SSOT)

> 所有表显式使用 `vipaa.` 前缀；主键统一 `VARCHAR(12)`（`@topeetop/shared-core` `generateShortUuid()`），严禁 `SERIAL` 与 36 位 UUID；所有时间列使用 `TIMESTAMPTZ`（UTC 存储），业务自然日 `DATE` 统一按 `Asia/Shanghai` 写入。

### 5.1 核心实体关系图 (ER Diagram)

```mermaid
erDiagram
    user_profiles ||--o{ task_groups : "creates"
    user_profiles ||--o{ subscriptions : "subscribes"
    user_profiles ||--o{ task_progress : "tracks"
    user_profiles ||--o{ attempt_records : "submits"
    user_profiles ||--o{ daily_ai_quotas : "consumes"
    user_profiles ||--o{ daily_study_stats : "aggregates"

    task_groups ||--o{ tasks : "contains"
    task_groups ||--o{ subscription_codes : "distributes"
    task_groups ||--o{ subscriptions : "subscribed_by"
    tasks ||--o{ task_steps : "has_steps"
    tasks ||--o{ task_progress : "tracked_in"

    attempt_records ||--o{ attempt_media : "attaches"
    tasks ||--o{ attempt_records : "attempted_in"

    tts_audio_assets ||--o{ task_steps : "bound_to"
    tts_audio_assets ||--o{ tts_generation_jobs : "recorded_by"
    user_profiles ||--o{ tts_generation_jobs : "triggers"
```

### 5.2 全站 17 张表与一表一 Mapper 映射清单（12 张业务表 + 5 张轻量基础设施与公用能力表）

| # | 表名（`vipaa.`） | 对应 Mapper（`vipaa-core`） | 归属模块 | 核心字段、唯一约束与关键索引 |
| :-: | :--- | :--- | :---: | :--- |
| **1** | `vipaa.user_profiles` | `UserProfileMapper` | M0A / M2 | `account_id VARCHAR(12) PK`（关联 `@topeetop/auth-core`，不存密码/明文认证凭据）、`account_status VARCHAR(16) NOT NULL DEFAULT 'ACTIVE'`（`ACTIVE`/`BANNED`/`DELETING`/`DELETED`，鉴权中间件拦截非 `ACTIVE` 写读与注销封禁校验）、`nickname VARCHAR(30)`、`avatar_key`、`bio`、`gender`、`locale`（`zh-CN`/`en-US`）、`daily_new_limit SMALLINT DEFAULT 2`、`daily_review_limit SMALLINT DEFAULT 5`、`fuzzy_pinyin_enabled BOOLEAN DEFAULT FALSE`、`is_creator_whitelisted BOOLEAN DEFAULT FALSE`、`is_permanent_root_admin BOOLEAN DEFAULT FALSE`、`created_at`、`updated_at` |
| **2** | `vipaa.compliance_audit_logs` | `ComplianceAuditLogMapper` | M0A / M1 | `id VARCHAR(12) PK`、`account_id VARCHAR(12)`、`actor_id VARCHAR(12)`、`event_type VARCHAR(48)`（协议同意/改密/换绑/注销/发布/热更新快照/删题/作废码）、`payload JSONB`、`created_at`；仅后台追加写入，前端严禁查询暴露；索引 `(account_id, created_at DESC)` |
| **3** | `vipaa.task_groups` | `TaskGroupMapper` | M1 | `id PK`、`creator_account_id`、`title VARCHAR(80)`、`category`（`SPACED_REPETITION`/`ONE_TIME`）、`sub_category`（发布锁定）、`subject VARCHAR(32) NOT NULL DEFAULT 'OTHER'`（受控科目 code 枚举 11 项：`CHINESE`/`ENGLISH`/`MATH`/`HISTORY`/`GEOGRAPHY`/`CHEMISTRY`/`PHYSICS`/`MORALITY_AND_LAW`/`BIOLOGY`/`POLITICS`/`OTHER`，业务契约与迁移口径见 [tdd_m1 §5.6](./tdd_m1_content_and_distribution.md)）、`group_type`、`visibility`（`PRIVATE`/`PUBLIC`）、`min_review_rounds SMALLINT DEFAULT 5`、`step_template_key VARCHAR(32) DEFAULT 'SINGLE_STEP'`、`status`（`DRAFT`/`PUBLISHED`/`TAKEDOWN`）、`takedown_reason`（`CREATOR`/`ADMIN_VIOLATION`/`ACCOUNT_DELETED`）、`subscriber_count INT DEFAULT 0`（严格经同事务原子 SQL 更新，禁应用层覆盖）、`active_task_count INT DEFAULT 0`（同事务原子更新）、`is_official_starter BOOLEAN DEFAULT FALSE`、`latest_task_added_at TIMESTAMPTZ`、`created_at`、`updated_at`；索引 `(creator_account_id, status)` |
| **4** | `vipaa.tasks` | `TaskMapper` | M1 | `id PK`、`task_group_id`、`sort_order INT`、`title VARCHAR(120)`、`estimated_duration_sec INT`、`status`（`ACTIVE`/`REMOVED`）、`content_dedupe_hash CHAR(64)`（按「标题+步骤原文」计算，热更新 `task_steps.payload` 时必须在**同事务**内重算同步）、`removed_at TIMESTAMPTZ`、`created_at`、`updated_at`；索引 `(task_group_id, status, sort_order)`、部分索引 `(task_group_id, content_dedupe_hash) WHERE status = 'ACTIVE'` |
| **5** | `vipaa.task_steps` | `TaskStepMapper` | M1 / 能力层 | `id PK`、`task_id`、`step_order SMALLINT DEFAULT 1`、`step_role`（`LEARN`/`PREVIEW`/`EXAM`/`REVIEW`）、`capability_key VARCHAR(32)`（一期：`voice_recite`/`vision_dictation`/`vision_blanks`）、`payload JSONB NOT NULL`（原文/多音字表/填空答案数组）、`tts_audio_asset_id VARCHAR(12) NULL REFERENCES vipaa.tts_audio_assets(id) ON DELETE RESTRICT`（绑定最新可用共享音频资产；重生成进行中或失败时保留旧引用不清空）、`tts_pending_job_id VARCHAR(12) NULL REFERENCES vipaa.tts_generation_jobs(id)`（在途合成任务 ID，用于单题防重、超时租约核验与回写 CAS 校验）、`tts_audio_stale BOOLEAN NOT NULL DEFAULT FALSE`（热更新改朗读正文时标记，提示「原文已更新，建议重新生成音频」；改标题/题序/多音字不置位）、`tts_status`（新代码仅写 `NONE`/`GENERATING`/`READY`/`FAILED`；`migration_v006` 过渡期 `CHECK` 保留旧枚举保回滚安全）、`tts_retry_hour VARCHAR(13)`、`tts_retry_count SMALLINT DEFAULT 0`、`tts_audio_key VARCHAR(255)`（历史废弃列，新代码停止写入，仅保留兼容旧镜像）、`tts_text_hash CHAR(16)`（历史废弃列，新代码停止写入）、`created_at`、`updated_at`；`UNIQUE (task_id, step_order)`；部分索引 `(tts_audio_asset_id) WHERE tts_audio_asset_id IS NOT NULL` |
| **6** | `vipaa.subscription_codes` | `SubscriptionCodeMapper` | M1 | `id PK`、`task_group_id`、`creator_account_id`、`code VARCHAR(8) UNIQUE`（排除 `0/O/1/I`）、`code_type`（`SINGLE_USE`/`LIMITED_SHARED`）、`max_uses INT`、`used_count INT DEFAULT 0`、`status`（`ACTIVE`/`EXHAUSTED`/`EXPIRED`/`REVOKED`）、`expires_at TIMESTAMPTZ`、`created_at`；索引 `(task_group_id, status)` |
| **7** | `vipaa.subscriptions` | `SubscriptionMapper` | M1 / M2 | `id PK`、`account_id`、`task_group_id`、`source_code_id VARCHAR(12)`、`status`（`SUBSCRIBED`/`UNSUBSCRIBED`）、`is_pinned BOOLEAN DEFAULT FALSE`、`pinned_at TIMESTAMPTZ`、`last_viewed_new_at TIMESTAMPTZ`、`created_at`、`updated_at`；`UNIQUE (account_id, task_group_id)`；索引 `(account_id, status, is_pinned)` |
| **8** | `vipaa.task_progress` | `TaskProgressMapper` | M2 | `id PK`、`account_id`、`task_group_id`、`task_id`、`current_step_order SMALLINT DEFAULT 1`、`status`（`UNSTARTED`/`LEARNING`/`MASTERED`/`PAUSED`）、`completed_review_rounds SMALLINT DEFAULT 0`、`next_due_date DATE`（北京时间）、`first_failed_date DATE`（长周期当日首败防假掌握判定）、`deferred_to_tail_date DATE`、`deferred_at TIMESTAMPTZ`（移至今日队尾）、`created_at`、`updated_at`；`UNIQUE (account_id, task_id)`；索引 `(account_id, status, next_due_date)` |
| **9** | `vipaa.attempt_records` | `AttemptRecordMapper` | M3 / M4 | `id PK`、`account_id`、`task_group_id`、`task_id`、`step_id`、`capability_key`、`practice_mode`（`PLANNED`/`FREE`）、`status`（最终业务态：`PASSED`/`FAILED`/`MANUAL_PASSED`/`SELF_CHECKED`）、`ai_score SMALLINT`（客观评分，永久只读，自查为 `NULL`）、`ai_passed BOOLEAN`（原始 AI 达标判定，永久只读）、`has_mistakes BOOLEAN NOT NULL DEFAULT FALSE`（是否含任意错字/错空，直接支撑 M4 近 90 天去重错题查询，无需扫 JSONB）、`ai_raw_result JSONB`（永久只读）、`task_content_snapshot JSONB NOT NULL`、`audio_duration_sec INT`、`photo_count SMALLINT`、`quota_source`（`DAILY_FREE`/`EXTRA_QUOTA`/`NONE`）、`manual_override BOOLEAN DEFAULT FALSE`、`manual_override_reason VARCHAR(32)`、`manual_override_at TIMESTAMPTZ`、`idempotency_key VARCHAR(64) NOT NULL`、`created_at`；`UNIQUE (account_id, idempotency_key)`；索引 `(account_id, created_at DESC)`、`(account_id, task_id, created_at DESC)`（支撑 `DISTINCT ON (task_id)` 错题去重） |
| **10** | `vipaa.attempt_media` | `AttemptMediaMapper` | M3 / M4 | `id PK`、`attempt_id VARCHAR(12) NULL`（预签名占位时为空，提交短事务②绑定）、`account_id`、`binding_status VARCHAR(16) NOT NULL DEFAULT 'PENDING'`（`PENDING`/`BOUND`）、`media_type`（`AUDIO`/`IMAGE`）、`media_key VARCHAR(255) UNIQUE NOT NULL`（全局单次绑定防重放）、`sort_order SMALLINT DEFAULT 1`、`size_bytes INT`、`expires_at TIMESTAMPTZ NOT NULL`（占位默认 `+24h`，绑定后改为 `+90d/+180d`，人工通过延至 `+180d`）、`cleaned_at TIMESTAMPTZ`、`created_at`；单一清理索引 `(expires_at) WHERE cleaned_at IS NULL` |
| **11** | `vipaa.daily_ai_quotas` | `DailyAiQuotaMapper` | M3 / M1 | `id PK`、`account_id`、`quota_date DATE NOT NULL`（北京时间）、`voice_used_sec INT DEFAULT 0`、`photo_used_count INT DEFAULT 0`、`blurry_free_retry_count INT DEFAULT 0`（按张数，日限免 5 张）、`tts_generated_count INT DEFAULT 0`（创作者日限 50 题）、`updated_at`；`UNIQUE (account_id, quota_date)` |
| **12** | `vipaa.daily_study_stats` | `DailyStudyStatMapper` | M4 / M2 | `id PK`、`account_id`、`study_date DATE NOT NULL`（北京时间）、`effective_study_sec INT DEFAULT 0`、`recent_heartbeat_batches JSONB NOT NULL DEFAULT '[]'`（保留最近 20 个有效时长心跳 `batchId` 滑动窗，零建表实现 `/api/v1/study/heartbeat` 幂等去重与补报防重）、`attempt_count INT DEFAULT 0`、`planned_completed_count INT DEFAULT 0`、`planned_review_completed_count SMALLINT DEFAULT 0`、`planned_new_completed_count SMALLINT DEFAULT 0`、`extra_review_slots SMALLINT DEFAULT 0`、`extra_new_slots SMALLINT DEFAULT 0`（持久化当日「加练一组」槽位，不静态存动态分母，今日分母按 `已完成 + 实时剩余队列` 动态算防倒挂）、`all_planned_cleared BOOLEAN NOT NULL DEFAULT FALSE`（**当日单调锁存**：当日存在 `>= 1` 计划待办且清零即锁存 `TRUE`，后续新订阅不回撤；原本无待办恒为 `FALSE`）、`heatmap_level SMALLINT DEFAULT 0`（`0~3`）、`updated_at`；`UNIQUE (account_id, study_date)` |
| **13** | `vipaa.system_configs` | `SystemConfigMapper` | 平台底座 | `config_key VARCHAR(64) PK`、`config_value JSONB NOT NULL`、`updated_by VARCHAR(12)`、`updated_at TIMESTAMPTZ`；承载零发版秒级全局开关与可调阈值（`registration_enabled`、`global_ai_circuit_breaker_manual`、`global_daily_ai_cost_limit_fen` 默认 `5000` 即 `¥50/日`、`global_daily_ai_cost_warn_ratio` 默认 `0.7` 即 `¥35`、配额基线等），进程内最多 `3~5s` 短缓存 |
| **14** | `vipaa.daily_global_ai_costs` | `DailyGlobalAiCostMapper` | 平台底座 | `cost_date DATE PK`（北京时间）、`asr_used_sec INT DEFAULT 0`、`vlm_used_images INT DEFAULT 0`、`tts_used_chars INT DEFAULT 0`、`estimated_cost_fen INT DEFAULT 0`（整型“分”防浮点漂移）、`warning_sent_at TIMESTAMPTZ`、`auto_tripped_at TIMESTAMPTZ`、`updated_at`；每次真实 AI 调用（含 `200`、`422` 糊图及产生计费的异常响应）均原子 `UPSERT` 累加 |
| **15** | `vipaa.grading_idempotency_records` | `GradingIdempotencyRecordMapper` | 平台底座 | `id PK`、`account_id`、`idempotency_key VARCHAR(64) NOT NULL`、`state VARCHAR(24) NOT NULL`（`IN_FLIGHT`/`SUCCEEDED`/`REJECTED_BLURRY`/`FAILED_RETRYABLE`）、`http_status SMALLINT`、`response_snapshot JSONB`（缓存 `200` 与 `422 IMAGE_UNREADABLE_BLURRY` 终态响应，防弱网重试重复烧 VLM 费用）、`lock_expires_at TIMESTAMPTZ NOT NULL`（`IN_FLIGHT` 默认 `+50s`）、`expires_at TIMESTAMPTZ NOT NULL`（`+24h` 供 Worker 定时清理）、`created_at`、`updated_at`；`UNIQUE (account_id, idempotency_key)`；**部分唯一索引** `(account_id) WHERE state = 'IN_FLIGHT'`（纯 PG 原子实现 `max_in_flight = 1`） |
| **16** | `vipaa.tts_audio_assets` | `TtsAudioAssetMapper` | M0B 公用底座 | `id VARCHAR(12) PK`、`content_hash CHAR(64) UNIQUE NOT NULL`（`SHA-256(locale + '\0' + voice_code + '\0' + normalize(text))`，一期不含多音字）、`locale VARCHAR(16) NOT NULL`（`zh-CN`/`en-US`）、`voice_code VARCHAR(48) NOT NULL`（平台预置音色 code）、`normalized_text TEXT NOT NULL`、`char_count INT NOT NULL`、`status VARCHAR(16) NOT NULL`（`GENERATING`/`READY`/`FAILED`/`ARCHIVED`）、`audio_key VARCHAR(255) NULL`（内容寻址私有桶路径 `tts/shared/{content_hash}.mp3`，剥离一切创作者与任务组元信息）、`audio_duration_ms INT NULL`、`last_error_code VARCHAR(64) NULL`、`last_accessed_at TIMESTAMPTZ NULL`（预留二期 180 天冷清理）、`created_at`、`updated_at`；索引 `UNIQUE (content_hash)`、`(status, last_accessed_at)` |
| **17** | `vipaa.tts_generation_jobs` | `TtsGenerationJobMapper` | M0B 公用底座 | `id VARCHAR(12) PK`、`asset_id VARCHAR(12) NOT NULL REFERENCES vipaa.tts_audio_assets(id) ON DELETE RESTRICT`、`content_hash CHAR(64) NOT NULL`、`source_module VARCHAR(32) NOT NULL`（如 `M1_CONTENT`）、`source_object_id VARCHAR(12) NOT NULL`（如 `task_steps.id`）、`triggered_by_account_id VARCHAR(12) NOT NULL`、`trigger_mode VARCHAR(24) NOT NULL`（`AUTO_MATCH`/`MANUAL_GENERATE`）、`outcome_type VARCHAR(24) NOT NULL`（`CACHE_HIT`/`SYNTHESIZING`；预留二期 `MERGED_IN_FLIGHT`）、`status VARCHAR(16) NOT NULL`（`CACHE_HIT`/`SYNTHESIZING`/`SUCCEEDED`/`FAILED`）、`locale VARCHAR(16) NOT NULL`、`voice_code VARCHAR(48) NOT NULL`、`char_count INT NOT NULL`、`quota_consumed BOOLEAN NOT NULL DEFAULT FALSE`（仅 `SYNTHESIZING` 为 `TRUE`）、`estimated_cost_fen INT NOT NULL DEFAULT 0`、`error_code VARCHAR(64) NULL`、`stat_date DATE NOT NULL`（北京时间自然日）、`started_at TIMESTAMPTZ NOT NULL`、`expires_at TIMESTAMPTZ NOT NULL`（`SYNTHESIZING` 默认 `+180s` 租约超时防卡死，`CACHE_HIT` 置 `NOW()`）、`completed_at TIMESTAMPTZ NULL`、`duration_ms INT NULL`、`created_at`；索引 `(stat_date, outcome_type, status)`、`(source_module, source_object_id, created_at DESC)`、`(triggered_by_account_id, stat_date)` |

### 5.3 迁移策略
- `db-schema/migration_v001.sql` 已初始化 `CREATE SCHEMA IF NOT EXISTS vipaa;`。
- 初始 15 张表与索引按 `CREATE TABLE IF NOT EXISTS` / `CREATE INDEX IF NOT EXISTS` 幂等落盘于 `db-schema/migration_v002.sql`（含 `system_configs` 默认初值幂等 `INSERT ... ON CONFLICT DO NOTHING`）；官方 1–2 套 10+ 岁冷启动体验任务组种子脚本独立幂等执行（`migration_v003_starter_seed.sql`）；`migration_v004_starter_admin.sql` 幂等将 `superadmin@topee.top` 锚定为永久主管理员；`migration_v005_subject_codes.sql` 完成科目受控清单归一化与 `CHECK` 约束。
- **新增公用 TTS 底座迁移（`db-schema/migration_v006_shared_tts_audio.sql`，严格幂等且支持旧镜像安全回滚）**：
  1. `CREATE TABLE IF NOT EXISTS` 创建 `vipaa.tts_audio_assets` 与 `vipaa.tts_generation_jobs` 及全部索引；
  2. 为 `vipaa.task_steps` 增量添加 `tts_audio_asset_id`（`ON DELETE RESTRICT`）、`tts_pending_job_id`、`tts_audio_stale BOOLEAN NOT NULL DEFAULT FALSE` 与部分索引 `(tts_audio_asset_id) WHERE tts_audio_asset_id IS NOT NULL`；
  3. **滚动发布与回滚兼容约束**：将 `task_steps.tts_status` 的 `CHECK` 约束更新为**扩展过渡枚举** `IN ('NONE', 'GENERATING', 'READY', 'FAILED', 'DRAFT_ON_DEMAND', 'PENDING', 'DEFERRED_TOMORROW')`（严禁在 `v006` 立刻移除旧枚举，确保回滚到旧版容器时写入 `'DRAFT_ON_DEMAND'` 不触发 `23514` 崩溃；新代码只写新 4 态、读时将旧态归一化为 `NONE`/`GENERATING`，待稳定 1 个版本后再收窄约束）；将历史 `DRAFT_ON_DEMAND` / `DEFERRED_TOMORROW` / `PENDING` 行平滑归类为 `NONE`（不强行把旧 16 位哈希私有路径伪造写入 `tts_audio_assets` 污染公用池；旧列 `tts_audio_key`/`tts_text_hash` 停止写入仅留作兼容）；同步将 `migration_v003_starter_seed.sql` 中 `tts_status` 初始值改为 `'NONE'`。

---

## 6. 六大共用技术组件契约 (Shared Technical Components)

### 6.1 组件一：账号认证底座集成（`@topeetop/auth-core` + `+86` 手机号适配）
- **身份解耦**：严禁在 `vipaa.` 自建 `accounts` / 密码表；所有注册、登录、找回密码、改密、两步换绑手机号、JWT 签发与刷新均委托 `@topeetop/auth-core`；业务侧通过 JWT 解析出的 `account_id` 读写 `vipaa.user_profiles` 及全部业务表。
- **核心防薅与安全参数（对齐 [M0A §8.2](../prd/m0a_auth_and_account.md)）**：
  - 仅允许中国大陆 11 位手机号（`^1[3-9]\d{9}$`，`+86`）注册，日常仅支持「手机号 + 密码」登录（关闭邮箱注册与短信免密登录）；
  - 6 位短信验证码：有效 `300 秒`（5 分钟）、重发冷却 `120 秒`、单码连错 `5` 次作废、**单手机号每日发码上限 `8` 条（UTC+8 `00:00` 重置）** + 高频/找回密码弹图形验证码（`300 秒` 有效）；
  - 登录防爆破：连错 `2` 次展图形验证码、连错 `5` 次临时锁定 `24 小时`（找回密码重设顺带解锁）；
  - 保活策略与 CSRF 防护：前后端同源反代部署，Refresh Token 固定写入 `HttpOnly; Secure; SameSite=Lax` Cookie（默认勾选「记住我」`Max-Age=7d` 活跃滑动续期并轮换；取消勾选签发 Session Cookie）；`/api/v1/auth/refresh` 校验 `Origin` + `X-Requested-With: vipaa-pwa` 防 CSRF；改密/重置密码立即吊销全端 Refresh Token；
  - 两步安全换绑手机号：旧手机号短信确权获得 `600 秒` 换绑凭证 → 新手机号短信验证且校验唯一 → 成功即刻释放旧号；
  - 账号注销两阶段幂等状态机（杜绝跨底座事务撕裂）：前置校验当前登录密码 + 阻断 `is_permanent_root_admin = true` 自助注销 + 阻断 `account_status = 'BANNED'` 自助注销 → **阶段①（`vipaa.` 单短事务）**：置 `user_profiles.account_status = 'DELETING'`、将名下 `subscriber_count > 0` 的 `PUBLISHED` 任务组转为 `TAKEDOWN (ACCOUNT_DELETED)` 只读归档副本、归档其余私密/无人订阅组、写入 `compliance_audit_logs`（鉴权中间件立拒 `DELETING / DELETED` 账号一切后续请求）→ **阶段②（调用 `@topeetop/auth-core`）**：停用账号、吊销全端 Refresh Token 并**即时释放普通用户原手机号**（违规封禁永不释放），随后将 `user_profiles.account_status` 更新为 `'DELETED'`；若阶段②瞬时失败，由 `vipaa-worker` 定时扫描 `DELETING` 记录幂等补偿重试，确保最终一致性。
- **关键外部依赖核验项**：Phase 0 启动前须先安装并核验 `@topeetop/auth-core@^0.9.115` 是否已内置 `+86` 手机号/短信验证码与短信服务商签名资质（含国内企业签名/模板备案周期）；若当前仅支持邮箱，须先在 `@topeetop/auth-core` 增量扩展手机号通道，严禁绕开底座在 `vipaa.` 自建密码表。
- **已落地接线与配置契约**：`vipaa-backend` 已通过 `src/config/env.config.ts`、`src/plugins/authCore.plugin.ts` 与 `src/composition/backend.composition.ts` 完成 JWT Two-Slot（`JWT_CURRENT_*` / `JWT_PREVIOUS_*`）、`*_CIPHER` 密文解密（`@topeetop/env-secure-conf`）、`@topeetop/auth-core`（`/api/auth/v1` + `/api/auth/.well-known`）及 `TASK_RELAY_*` 的真实装配，业务路由运行于 `/api/vipaa/v1/...`；环境变量模板见 `vipaa-backend/.env.example` 与 `vipaa-worker/.env.example`。

### 6.2 组件二：内置能力注册表与统一批改编排器 (`CapabilityRegistry` & `GradingOrchestratorService`)
- **编译期注册模式（禁动态第三方插件 / 禁 `if/else` 蔓延）**：
  - `CapabilityRegistry` 维护 `Map<CapabilityKey, CapabilityHandler>`，一期注册 3 个内置能力：`voice_recite`、`vision_dictation`、`vision_blanks`。
  - 每个 `CapabilityHandler` 必须实现统一契约：`key`、`quotaResource`（`VOICE_SECONDS` / `PHOTO_COUNT` / `NONE`）、`validateStepPayload(payload)`（Zod）、`evaluate(context) => StandardGradingResult`（统一返回 `score`、`passed`、`hasMistakes`、`rawResult`、`consumptionAmount`、`wrongItems[]`）。
- **统一编排器执行骨架（`GradingOrchestratorService` · 纯 PG 并发锁与 `200/422` 终态幂等）**：
  1. **短事务①（Step 0 终态幂等优先 + 并发占位 + 前置守卫）**：
     - 惰性回收该账号已过期的 `IN_FLIGHT` 锁（`lock_expires_at < NOW()` → `FAILED_RETRYABLE`）；
     - 查 `vipaa.grading_idempotency_records(account_id, idempotency_key)`：若为 `SUCCEEDED`（`200`）或 `REJECTED_BLURRY`（`422`），**直接原样重放 `response_snapshot`**（跳过 `media_key` 状态校验、不重调 AI、不重复扣配额或糊图免扣次数）；若为 `IN_FLIGHT` 返回 `409 GRADING_IN_FLIGHT`；
     - 否则原子写入/抢占 `state = 'IN_FLIGHT'`（`lock_expires_at = NOW() + 50s`），由部分唯一索引 `(account_id) WHERE state = 'IN_FLIGHT'` 强制执行 **`max_in_flight = 1`**；同步校验订阅归属、剩余配额、全站熔断及 `media_keys[]` 在 `attempt_media` 中归属本人且处于 `binding_status = 'PENDING'`；提交短事务①并立即释放 DB 连接。
  2. **DB 事务外执行能力评阅**：调用 `handler.evaluate()`（ASR / VLM 外部 HTTP 调用全程不持 DB 锁）。
  3. **短事务②（按终态原子落库与释放锁）**：
     - **正常评阅 (`200 OK`)**：单事务内写入 `attempt_records`（含 `has_mistakes`、`ai_passed`、`task_content_snapshot`）+ 更新 `attempt_media`（`PENDING → BOUND`、绑定 `attempt_id`、延长 `expires_at` 至 `+90d/+180d`）+ 扣 `daily_ai_quotas` + 累加 `daily_global_ai_costs` + 达标时驱动 M2 `TaskProgressService.advance()` + 更新 `daily_study_stats`（含 `all_planned_cleared` 单调锁存）+ 更新 `grading_idempotency_records` 为 `SUCCEEDED` 并存 `response_snapshot`；
     - **糊图拦截 (`422 IMAGE_UNREADABLE_BLURRY`)**：不写 `attempt_records`、保持 `attempt_media` 为 `PENDING`（24h 后自动清理）；原子累加 `daily_ai_quotas.blurry_free_retry_count`（超 5 张部分计入 `photo_used_count`）+ 累加 `daily_global_ai_costs`（真实已发生 VLM 成本）+ 更新 `grading_idempotency_records` 为 `REJECTED_BLURRY` 并存 `response_snapshot`；
     - **上游瞬态异常 (`503/504`)**：若上游已发生可计费调用则仍记入 `daily_global_ai_costs`；将 `grading_idempotency_records` 置为 `FAILED_RETRYABLE` 释放并发锁，允许用户同键或新键安全重试。
- **统一共享端点**：`POST /api/v1/attempts/:attemptId/manual-override`（强制校验仅允许对**当前账号该任务当日最新的 `FAILED` 批改记录**触发覆写，严禁对 M4 历史旧记录反向覆写污染 M2 进度；同步将关联 `attempt_media.expires_at` 延长至 `+180d`）与 `POST /api/v1/attempts/self-check` 归属编排器统一实现，跨全部能力 100% 复用。

### 6.3 组件三：私有对象存储预签名占位直传与生命周期清理 (`MediaService`)
- 统一采用 **国内低延迟 S3 兼容私有桶（阿里云 OSS / 腾讯云 COS 国内区）**，经 `@aws-sdk/client-s3` + `@aws-sdk/s3-request-presigner` 封装。
- **统一预签名占位接口**：`POST /api/v1/media/presign-upload` 支持 `purpose: 'RECITE_AUDIO' | 'VISION_PHOTO' | 'AVATAR'`：
  - 对象路径强制嵌入 `account_id`（如 `{purpose}/{YYYYMMDD}/{account_id}/{shortId}.{ext}`），防止跨账号篡改；
  - 按 `purpose` 校验格式、体积上限（音频 `≤ 10MB`、拍图 `≤ 4MB` 且 `1~3` 张、头像 `≤ 2MB`）及对应剩余配额/熔断；
  - 对 `RECITE_AUDIO` / `VISION_PHOTO`，签发 300 秒有效 PUT URL 时**同步在 `vipaa.attempt_media` 写入占位行**（`attempt_id = NULL`、`binding_status = 'PENDING'`、`expires_at = NOW() + 24 hours`）；回放与传给百炼 ASR/VLM 签发 180 秒有效 GET URL。
- **统一单一索引自动清理（零 S3 Copy、零全桶扫描、绝不误删）**：
  - **严禁**在正式业务前缀上配置 OSS 24 小时生命周期规则（防误删已绑定的 90/180 天证据）；
  - 24 小时内未绑定的孤儿上传（`PENDING`）与超期证据（`BOUND` 满 90/180 天）统一由 `vipaa-worker` 每日定时按单一索引 `(expires_at) WHERE cleaned_at IS NULL` 批量扫描 `attempt_media`，删 S3 对象并标记 `cleaned_at`，保留主记录文字与热力图统计。

### 6.4 组件四：统一北京时间工具、每日配额与全站成本熔断 (`QuotaAndBreakerService`)
- **全局唯一自然日工具**：`vipaa-core` 提供唯一 `getBeijingDate(now?: Date): string`（固定 `Asia/Shanghai`，严禁使用服务器系统本地时区或客户端时区），供每日待办切日、热力图聚合、AI 配额重置、全站成本归集与短信日上限共享。
- **每日免费配额基线（存 `vipaa.system_configs` 动态可调）**：
  - 学习者 AI 批改：语音 `300 秒/日`（发起前剩余 `>0s` 允许完成本次提交，以服务端解析的音频容器时长为扣减权威值）、拍图 `12 张/日`（按提交张数扣减）、糊图免扣 `5 张/日`；
  - 创作者 TTS：默认 `50 次/日`（仅未命中公用音频池且真实发起外部合成时扣减；导入/发布自动匹配与手动命中 `READY` 共享资产均**不扣减**当日配额，且**不受全站成本熔断拦截**；达上限或熔断时仅拦截新增外部合成，绝不阻断发布与学习）；
  - 二期扩展挂钩：配额扣减抽象出 `QuotaResolution`（一期 `DAILY_FREE → SELF_CHECKED`；二期无缝插入 `DAILY_FREE → EXTRA_QUOTA → SELF_CHECKED`）。
- **纯 PG 全站每日成本熔断**：
  - `vipaa.daily_global_ai_costs` 按北京时间自然日原子累加当日全站预估费用（单位：分，ASR 秒数 × 单价 + VLM 张数 × 单价 + TTS 字符 × 单价）；
  - 初期冷启动默认熔断阈值存 `vipaa.system_configs`：`global_daily_ai_cost_limit_fen = 5000`（**默认 `¥50 / 日`**，后台零发版随时可调），达到 `70%`（`¥35`）触发预警通知并记录 `warning_sent_at`，达到 `100%` 自动置位 `auto_tripped_at` 触发熔断（管理员亦可将 `global_ai_circuit_breaker_manual` 置为 `true` 秒级手动熔断）；熔断优先级高于一切个人配额，无缝降级为「对照原文自查」。

### 6.5 组件五：统一错误处理、Zod 校验与遥测脱敏
- **零中文与标准化错误响应**：`vipaa-core` 与 `vipaa-backend` 仅抛出携带全英文 `message` 与大写下划线 `code` 的 `ApiError`（HTTP 响应结构 `{ error: { code, message, details? } }`）；前端 `vue-i18n` 按 `error.code` 映射中英文双语用户提示。
- **入参强校验**：全部路由参数、Body、JSON/YAML 任务组载荷与 AI 原始响应均经 Zod Schema 强校验。
- **遥测与日志脱敏**：接入 `@topeetop/telemetry-core`，日志拦截器强制深拷贝脱敏 `password / token / secret / key / api_key / authorization / cookie / credential / phone`（手机号脱敏保留 `138****5678`），严禁打印签名 URL 查询串与媒体 Base64。

### 6.6 组件六：公用语音合成与内容指纹去重底座 (`SharedTtsService` · 对齐 [M0B PRD](../prd/m0b_shared_tts_audio.md))
- **模块归口与零耦合边界**：在 `vipaa-core/src/modules/tts/` 独立落盘 `SharedTtsService`、`TtsVoiceCatalog` 与指纹工具函数，依赖 `TtsAudioAssetMapper`、`TtsGenerationJobMapper`、`QuotaAndBreakerService` 与 `MediaService`，**严禁**反向依赖 M1 `TaskGroupService` 等业务服务。
- **平台预置音色目录（`TTS_VOICE_CATALOG`）**：
  - 按 `locale`（`zh-CN` / `en-US`）编译期维护预置音色目录，每项包含 `voiceCode`（稳定业务标识，如 `ZH_FEMALE_STANDARD`）、`locale`、`providerModel`（默认 `qwen-audio-3.1-tts-flash`）、`providerVoice`、`isDefault`（每语言严格仅 1 项）与 `enabled`；
  - 停用旧音色仅置 `enabled = false`（新选择面板隐藏并拒绝新合成），历史已就绪的 `tts_audio_assets` 依然可正常签发短期播放 URL；
  - **实施前置核验**：上线除默认 `longanhuan_v3.1` 外的其他音色（男声、童声、英文音色）前，必须在百炼控制台/实测脚本确认对应 `providerVoice` 在 `qwen-audio-3.1-tts-flash` 可用且听感达标。
- **内容指纹规范化算法（一期不含多音字）**：
  - `normalizeTtsText(rawText)` 执行 `NFKC` 规范化、去除首尾空白并折叠连续空白字符为单空格；
  - `computeTtsContentHash(text, locale, voiceCode)` = `SHA-256("${locale}\0${voiceCode}\0${normalizeTtsText(text)}")`（64 位小写 Hex），固定作为 `tts_audio_assets.content_hash` 唯一键与内容寻址存储路径 `tts/shared/{content_hash}.mp3`；
  - 一期明确**不纳入 `polyphone_overrides`**（多音字覆写仅服务于 M3 批改对齐），避免拆分缓存且防止底层 TTS 未消费多音字导致的无效重合成。
- **两大公用服务契约**：
  1. **只读自动匹配 `tryAutoMatchReadyAsset(input)` & 批量版 `tryAutoMatchReadyAssetsBatch(items[])`（消灭 300 题 N+1）**：供业务模块在新建、批量导入、追加、发布时调用；批量版以单次 `WHERE content_hash = ANY($1) AND status = 'READY'` 查表，并对全部命中项以单次 Multi-Row `INSERT INTO vipaa.tts_generation_jobs(trigger_mode='AUTO_MATCH', outcome_type='CACHE_HIT', status='CACHE_HIT', quota_consumed=FALSE)` 写入命中流水（300 题导入最多 2 条 TTS SQL），返回 `Map<sourceObjectId, MatchedAsset>`；未命中直接跳过，**严禁**入队外部合成、**严禁**扣配额、**不受**全站熔断拦截。
  2. **手动选音色触发 `requestManualSynthesis(input)`**：
     - 前置校验：文本非空且 `≤ 2,000` 字、`(locale, voiceCode)` 在目录中启用；若调用方传入的 `currentBoundAssetId` 对应 `content_hash === targetHash` 且资产为 `READY`，直接拒绝 `409 TTS_AUDIO_ALREADY_CURRENT`；
     - **分支 A（缓存命中）**：查 `tts_audio_assets` 命中 `READY` → 短事务写入 `tts_generation_jobs(MANUAL_GENERATE, CACHE_HIT, quota_consumed=FALSE)` 并秒级返回 `{ mode: 'CACHE_HIT', assetId, voiceCode, durationMs }`（不扣配额、不受熔断拦截）；
     - **分支 B（未命中 / `FAILED` / `ARCHIVED` / 一期极端并发遇到 `GENERATING`）**：短事务校验创作者当日配额（`daily_ai_quotas.tts_generated_count < 50`，白名单/永久主管理员可放宽）、调用方小时频控（`≤ 3` 次/小时）与全站日成本熔断（`QuotaAndBreakerService`）→ 带状态守卫 `UPSERT` 共享资产占位（`INSERT ... ON CONFLICT (content_hash) DO UPDATE SET status = 'GENERATING', updated_at = NOW() WHERE tts_audio_assets.status IN ('FAILED', 'ARCHIVED')`——**严禁将并发间刚完成的 `READY` 资产倒退回 `GENERATING`**；若冲突后读到已是 `READY`，立即转为分支 A `CACHE_HIT` 不扣配额；若一期极端并发读到 `GENERATING`，继续创建各自 `SYNTHESIZING` 作业并在完成时幂等收敛为单份 `READY` 资产）→ 原子扣减 1 次当日配额并插入 `tts_generation_jobs(MANUAL_GENERATE, SYNTHESIZING, quota_consumed=TRUE, expires_at = NOW() + 180s)` → 提交短事务释放 DB 锁 → 经 `@topeetop/task-relay-client` 投递异步合成作业（幂等键 `tts-job:{jobId}`）。
- **防 `GENERATING` 永卡死机制（投递补偿 + 180s 惰性超时租约）**：
  - **投递失败即时补偿**：短事务提交后若 `enqueueTtsJob()` 抛错（如 TaskRelay 网络抖动或配置缺失），立即执行补偿短事务将该 `jobId` 置 `FAILED (TTS_ENQUEUE_FAILED)`、仅当资产仍为 `GENERATING` 时置 `FAILED`，并触发调用方失败 Hook 释放步骤 `tts_pending_job_id`（保留既有 `tts_audio_asset_id`），绝不遗留永卡死锁；
  - **惰性超时回收**：调用方查询音频状态或再次触发生成前，惰性检查若 `tts_pending_job_id` 对应作业处于 `SYNTHESIZING` 且 `expires_at < NOW()`，执行短事务自动翻转为 `FAILED (TTS_JOB_TIMEOUT)` 并释放步骤 `tts_pending_job_id`（保留既有 `tts_audio_asset_id`），确保即使 Worker 进程崩溃或回调丢失，3 分钟后自动恢复可重试。
- **依赖倒置回调（`TtsJobCompletionHook`）与 Worker 回写边界**：
  - **零反向依赖（IoC）**：`SharedTtsService` 暴露 `TtsJobCompletionHook` 接口（`onSucceeded(tx: DbClient, ctx)` / `onFailed(tx: DbClient, ctx)`），由组合根（`VipaaRuntime`）按 `sourceModule` 注册各业务模块 Hook（如 `M1_CONTENT` → `TaskAudioService`）；回调在同一短事务 `tx` 内执行，兼顾强一致与 L1 零反向依赖 L2；
  - `vipaa-worker` 调用 `DashScopeTtsSynthesizer`（按作业透传的 `providerVoice` / `providerModel`，超长正文按句界分段合成拼接）→ 上传私有桶 `tts/shared/{content_hash}.mp3`（剥离业务 ID 与创作者标识）；`audio_duration_ms` 保持可空（优先纯 JS 轻量解析 MP3 帧头，无法解析落 `NULL`，**严禁**引入 `ffmpeg`）；
  - **成功回调短事务**：原子更新 `tts_audio_assets(status='READY', audio_key, audio_duration_ms)`、`tts_generation_jobs(status='SUCCEEDED', completed_at, duration_ms, estimated_cost_fen)`、`daily_global_ai_costs` 累加，并同事务调用已注册的 `hook.onSucceeded(tx, ...)`；**删题容错红线**：若业务步骤已被物理删除导致 Hook 更新 0 行，Hook 必须静默返回，**严禁抛 `404` 或回滚已成功的共享资产落盘**；
  - **失败回调短事务与禁止队列静默重试**：Worker 捕获上游合成/上传异常后，执行失败短事务（更新 `tts_generation_jobs(status='FAILED', error_code)`、仅当资产仍为 `GENERATING` 时将 `tts_audio_assets.status` 置 `FAILED`，并调用 `hook.onFailed(tx, ...)` 释放步骤锁定且**绝不清空既有 `tts_audio_asset_id`**），随后向 TaskRelay 返回 HTTP `200 { status: 'FAILED', errorCode }` **终止队列自动重试**，由创作者按需手动重试，彻底避免后台重试与用户手动重试竞态；
  - **只读零误删红线**：上层业务删除单题/任务组时仅将自身外键置空/删除引用行，外键 `ON DELETE RESTRICT` 从数据库层物理阻断误删在用 `tts_audio_assets`；一期共享资产长期只读留存（零引用 180 天冷清理调度与多用户并发订阅推送 `MERGED_IN_FLIGHT` 均划归 `[二期]`）。
  - **播放鉴权边界**：仅提供经业务模块验权后调用的 `issuePlaybackUrl(assetId)` 签发 180 秒私有桶 GET URL，严禁对外暴露按 `content_hash` 或 `asset_id` 无鉴权查询/枚举接口。

---

## 7. 风险、监控与回滚方案 (Risks, Observability & Rollback)

| 风险 | 影响 | 概率 | 缓解措施 |
| :--- | :---: | :---: | :--- |
| `@topeetop/auth-core` 未内置 `+86` 短信通道或国内短信签名审核延期 | 高 | 中 | Phase 0 第一天即安装检视 `@topeetop/auth-core@^0.9.115` 并同步提交国内短信企业签名与模板备案；若底座缺手机号通道优先在 `auth-core` 增量补齐，绝不在 `vipaa.` 自建密码表。 |
| 注销跨底座调用 `@topeetop/auth-core` 瞬时失败 | 高 | 低 | 采用两阶段幂等状态机（先 `vipaa.` 短事务置 `DELETING` 并归档任务组，鉴权中间件立拒后续请求），由 `vipaa-worker` 幂等补偿停用并释放手机号。 |
| `grading_idempotency_records` 异常崩溃遗留僵死 `IN_FLIGHT` 锁 | 中 | 低 | `lock_expires_at` 固定 `+50s`，每次进入短事务①先惰性回收过期锁；`vipaa-worker` 每日定时清理 `expires_at < NOW()` 的 24h 历史幂等行。 |
| `tts_audio_assets` 被业务删题误删、投递/回调丢失导致 `GENERATING` 永卡死，或未验收预置音色上线发音异常 | 高 | 中 | 外键 `ON DELETE RESTRICT` 物理阻断删资产；`enqueueTtsJob` 失败即时补偿 + `tts_generation_jobs.expires_at (+180s)` 惰性超时自动释放；`UPSERT` 带 `WHERE status IN ('FAILED','ARCHIVED')` 防覆盖 `READY`；除默认 `longanhuan_v3.1` 外，新增音色须百炼实测通过后再启用。 |
| 迁移脚本破坏已有测试数据或索引漏建导致慢查询 | 中 | 低 | 所有 `migration_vXXX.sql` 保持幂等可重复执行；核心查询索引（`account_id`、`next_due_date`、`created_at`、部分唯一并发锁、活性去重索引与 `tts_audio_assets.content_hash` 唯一索引）随迁移一并落盘并用 `EXPLAIN` 验证。 |
| 全站成本统计漂移导致熔断延迟 | 高 | 低 | 按每次 AI 真实响应计费量（含 `422` 糊图）原子累加 `daily_global_ai_costs`，并与每日账单抽样核对，默认 `¥50/日` 留 30%（`¥35`）预警缓冲带。 |

- **监控指标**：API 请求 P95 延迟与 4xx/5xx 错误码分布、短信发送量与日上限触发率、全站当日 AI 预估费用占比（70% 预警 / 100% 熔断）、并发锁冲突率、`attempt_media` 过期清理成功率、`tts_generation_jobs` 日缓存命中率（`CACHE_HIT` 占比）与真实合成耗时/失败率。
- **回滚策略**：全站成本熔断开关与注册开放开关均支持零发版秒级切换；DB 迁移遵循前向兼容（只增不破坏旧列），后端容器保留前一稳定镜像一键回滚。

---

## 8. 测试策略与实施计划 (Testing & Implementation Plan)

### 8.1 测试策略
- **单元测试（`vipaa-core`，Jest + DI `mockDb`）**：17 个 Mapper SQL 与事务透传测试；`getBeijingDate` 跨午夜边界测试；`GradingOrchestratorService` Step 0 `200/422` 终态幂等重放、PG 部分唯一并发锁抢占/过期回收、配额边界与 `¥50/日` 熔断降级全分支覆盖；`SharedTtsService` 规范化指纹（同文同音色同 Hash、切音色不同 Hash、多音字不改 Hash）、`tryAutoMatchReadyAssetsBatch` 批查免 N+1、手动命中免配额且穿透熔断、同配置 `409` 拦截、`enqueueTtsJob` 失败即时补偿、`expires_at` 180s 惰性超时回收、并发 `UPSERT` 不覆盖 `READY`、步骤已删时 Hook 容错不回滚共享资产全分支测试；日志脱敏测试。
- **集成与安全测试（`vipaa-backend`）**：IDOR 越权矩阵（跨账号读取/提交任务、跨账号 `media_key`、伪造 `self-check` 原因、越权获取他人私密任务 TTS 播放 URL）；短信日 8 条与 120s 冷却压测；注销两阶段状态机补偿与永久主管理员硬锁测试；`attempt_media` 24h 孤儿与 90/180d 清理测试；`tts_audio_assets` `ON DELETE RESTRICT` 防误删验证。

### 8.2 分阶段实施顺序（依赖前置）
1. **Phase 0（前置核验 · 1d）**：安装并核验 `@topeetop/auth-core@^0.9.115` `+86` 手机号/短信能力、国内短信签名备案状态、阿里云百炼 Key（含实测 `qwen-audio-3.1-tts-flash` 各语种预置音色编码）与国内 OSS/COS 私有桶凭据注入（`@topeetop/env-secure-conf`）。
2. **Phase 1（DB 迁移与 17 Mapper · 3d）**：维护 `db-schema/migration_v002.sql` ~ `migration_v006_shared_tts_audio.sql` 并在本地 PostgreSQL 执行 `db:check-migrations` 验证；在 `vipaa-core` 实现全部 17 个 Mapper（含 `TtsAudioAssetMapper`、`TtsGenerationJobMapper`）及单测。
3. **Phase 2（6 大共用组件 · 4.5d）**：实现 `auth-core` 适配与两阶段注销联动、`CapabilityRegistry` & `GradingOrchestratorService`（纯 PG 并发幂等锁）、`MediaService`（预签名占位直传 + Worker 清理）、`QuotaAndBreakerService`（`system_configs` + `daily_global_ai_costs`）、`SharedTtsService`（公用指纹去重、自动匹配与任务流水）、统一 `ApiError` & 脱敏中间件。
4. **Phase 3（下游 TDD 与业务交付）**：依次交付 `tdd_01_frontend_pwa_shell`、`tdd_m1`、`tdd_m2`、`tdd_m4` 与 L3 能力实现。

---

## 9. 安全设计强制检查清单 (Security Checklist — 对齐 `TDD_STANDARDS.md §3`)

- [x] **1. 防越权 (IDOR)**：全部业务表以 `account_id` 做物理归属隔离，所有 Service/Mapper 读写强制附加 `account_id` 过滤；`user_profiles.account_status` 联动中间件拦截非 `ACTIVE` 账号；`media_key` 路径前缀与 `attempt_media` 占位行强绑定 `account_id`；`tts_audio_assets` 严禁按 `content_hash` 公开枚举，播放 URL 仅经业务侧验权后签发；`compliance_audit_logs` 前端不可见。
- [x] **2. OpenAPI 安全**：一期不开放外部 OpenAPI；所有业务接口统一走 `/api/v1` Bearer JWT 鉴权（二期 `/openapi/v1` 仅存 Key 哈希、独立限流与审计）。
- [x] **3. AI 成本熔断**：单账号每日配额（语音 5 分钟 / 拍图 12 张 / 糊图限免 5 张 / 创作者 TTS 真实合成 50 次）+ 纯 PG 单账号 `max_in_flight = 1` 并发锁 + 短信日 8 条上限 + `daily_global_ai_costs` 与 `system_configs` 全站日成本熔断（默认 `¥50/日` / 预警 `¥35`）；公用 TTS 池 `READY` 命中零成本免扣配额且不受熔断误伤。
- [x] **4. 媒体隐私**：全部录音、手写照片、头像与公用 TTS 音频强制落国内私有对象存储桶（OSS/COS），统一短期预签名 URL 上传/读取，禁止公开桶匿名枚举；公用 TTS 存储路径 `tts/shared/{content_hash}.mp3` 剥离一切创作者与任务组归属元信息；`attempt_media` 预签名占位 `PENDING (+24h)` → 提交绑定 `BOUND (+90d/+180d)`，`media_key UNIQUE` 防重放并由 Worker 单索引统一清理。
- [x] **5. 日志脱敏**：统一接入 `@topeetop/telemetry-core` 与深拷贝脱敏，严禁明文打印密钥、Token、签名 URL 查询参数、音频/图片 Base64 及明文手机号（脱敏 `138****5678`）。
- [x] **6. 数据一致性**：跨表写操作在 Service 层以毫秒级短事务原子提交，严禁跨外部 HTTP 持 DB 锁；注销采用两阶段幂等状态机 + Worker 补偿防跨底座撕裂；Step 0 通过 `grading_idempotency_records` 同时保证 `200` 与 `422` 糊图终态重放幂等；`tts_audio_assets` 通过 `UNIQUE (content_hash)` 幂等收敛与外键 `ON DELETE RESTRICT` 物理防误删。
