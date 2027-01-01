/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

# TDD-M1 — 任务组生产、热更新、订阅码分发与任务库 (`Content & Distribution`)

| 字段 | 说明 |
| :--- | :--- |
| **层级与定位** | Layer 2 — 核心业务域 TDD（1:1 映射 M1 PRD，复用于 L1 底座） |
| **覆盖模块 / PRD** | [m1_content_and_distribution.md](../prd/m1_content_and_distribution.md) |
| **依赖底座 TDD** | [tdd_00_platform_and_schema.md](./tdd_00_platform_and_schema.md)（Schema 与共享组件） · [tdd_01_frontend_pwa_shell.md](./tdd_01_frontend_pwa_shell.md)（前端外壳与 L1 脏表单保护） |
| **关联架构规范** | [TDD_STANDARDS.md](../TDD_STANDARDS.md) · [BUSINESS_RULES.md](../BUSINESS_RULES.md) · [CODING_STANDARDS.md](../CODING_STANDARDS.md) |
| **文档状态** | 已通过 Red-Team 复审 · 封板待实施 (Approved) · 2027-01-01 增补科目受控清单（待复审） |
| **创建与更新日期** | 2026-12-27（初稿并经 Red-Team 复审修订：TTS 增加 `tts_text_hash` CAS 防乱序覆盖与 `SKIP LOCKED` 补齐防重、物理删组收紧至历史订阅数为 0 防孤儿、兑换码补频控、300 题 Multi-Row 批插 + 写接口 `Idempotency-Key`、补 `reorder` 与 `yaml` v2 选型）；2027-01-01 增补：科目受控清单 11 项必填 + `DRAFT`-only 可改 + 服务端强校验、新增组元信息 `PATCH` 端点、任务库「3 胶囊 + 更多科目抽屉」筛选、`migration_v005` 存量归一化与 `CHECK` 约束（详见 §5.6） |

---

## 1. 背景与上下文 (Context)

M1 是 Vipaa 纯 UGC 架构的内容供给与分发中枢：同一注册账号既是学习者，也可直接进入底栏「创作」Tab 生产学习任务组、通过 8 位订阅码定向分享给同学或家人，并持续对已发布任务组追加新题或热更新勘误。学习者则通过官方冷启动体验卡或 8 位订阅码将任务组加入「任务库」书架，支持置顶优先推送、单篇自由练习及无痛移出/恢复学习。

本 TDD 完全建立在 [tdd_00_platform_and_schema.md](./tdd_00_platform_and_schema.md) 已封板的 15 张表与共用组件之上（**不新增额外业务表**），重点解决 JSON/YAML 安全解析与精准报错、批量追加自动去重、热更新保进度与大改防呆、订阅码高并发防超卖、TTS 异步配额顺延，以及退订/物理删除的严格数据一致性边界。

---

## 2. 问题定义与设计原则 (Problem Statement & Motivation)

| 业务与工程难点 | 不解决的后果 | 本方案设计策略 |
| :--- | :--- | :--- |
| **批量导入母稿重复灌入旧题** | 创作者反复粘贴含旧题的 JSON/YAML，向全体订阅者刷屏灌入重复题破坏学习节奏 | 规范化计算 `content_dedupe_hash`，先在批次内自去重再对照 `tasks` 活性部分索引自动跳过旧题并汇总提示 |
| **热更新勘误误改成全新篇目** | 静默替换整首古诗却沿用旧进度，导致学生“名义已掌握、实则未背过” | 单题热更新默认 100% 保留 `task_progress` 与历史记录；后端检测正文编辑距离改动 **`> 50%`** 时强制返回二次确认拦截码 |
| **限额订阅码高并发超卖** | 限额 1 人的一次性码被微信群多人同时点击兑换，被超额兑出 3 份 | 短事务内用单条原子条件更新语句推进 `used_count` 与 `EXHAUSTED` 状态，先检重复订阅再扣次数 |
| **唯一订阅者退订后被创作者物理删组** | 退订者收进「已移出」期望随时恢复，若退订将计数减为 0 触发物理删组则产生死链 | 明确 `task_groups.subscriber_count` 为**累计曾订阅去重人数**（仅首次订阅 `+1`，退订/恢复不减不重加），物理删组仅允许 `DRAFT` 或累计 `subscriber_count = 0` |
| **草稿期反复修改空耗 TTS 费用** | 创作者调草稿每存一次全量生成 100 题示范音，打爆百炼配额与成本 | 草稿仅预览沙盒单题按需点播；发布/追加/改朗读正文时异步批生成，受 `50 题/日` 配额约束，超限置 `DEFERRED_TOMORROW` 次日补齐，绝不阻断发布与学习 |
| **科目自由文本导致筛选漏项与脏值** | 同一科目出现 `语文` / `chinese` / `literature` 等同义异值，任务库筛选只能靠子串匹配导致漏项，二期大厅检索与统计口径不可信 | 科目改为**受控清单**（10 学科 + `OTHER` 共 11 项 code）必填，新建/修改由服务端强校验（`vipaa-core` 单一真源）；存量取值经幂等迁移归一化，前端对清单外值兜底归 `OTHER`，不阻断学习（详见 §5.6） |

---

## 3. 范围定义 (Scope)

### 3.1 本期交付范围 (`In Scope — Phase 1 MVP`)
- **任务组与单题全生命周期**：表单新建与 JSON/YAML 批量导入（`≤ 50` 组、`≤ 300` 题/组、`≤ 2,000` 字/题）、发布后永久锁定大类/小类/类型、热更新（含 `>50%` 改动确认）、单题与批量追加自动去重、逻辑删单题（保留至少 1 题与快照）、物理删草稿/0 订阅组、下架与创作者主动重上架、预览沙盒（仅草稿按需点播 TTS，不调付费 ASR/VLM、不写打卡记录）。
- **8 位订阅码受控分发**：生成（单组最多 `20` 个 `ACTIVE` 码，排除 `0/O/1/I`）、作废、高并发防超卖兑换、仅向创作者返回匿名计数（严禁泄露任何学习者明细）。
- **冷启动体验与「任务库」书架**：内置 1–2 套 10+ 岁官方体验组一键加入并直达第 1 题沉浸页；任务库筛选、实时有效题数掌握进度、`+N 新题` 未读角标与消退、最多置顶 `2` 组、移出至折叠「已移出」区与一键恢复学习。
- **TTS 示范朗读异步流水线**：通过 `@topeetop/task-relay-client` 投递至 `vipaa-worker`，落实 `50 题/日` 创作者配额、次日补齐、失败单题 `≤ 3 次/小时` 手动重试与私有桶短期 GET 签名播放。
- **科目受控清单与筛选**：新建/导入科目必填且取值限于 11 项受控 code（服务端强校验）；科目仅 `DRAFT` 态可改、`PUBLISHED` 永久锁定（新增组元信息 `PATCH` 端点承载）；任务库科目筛选为「常驻 `全部 / 语文 / 英语` 三胶囊 + 「更多科目」抽屉单选」，清单外取值统一归入 `OTHER`。

### 3.2 本期范围外 (`Out of Scope — Phase 1`)
- 二期公开订阅大厅检索、内容举报与平台管理员违规下架后台页面。
- 二期外部 OpenAPI Key 推送接口（`/openapi/v1/*`）。
- 二期多步骤模板编辑器（一期固定单步骤 `step_template_key = 'SINGLE_STEP'`，`task_steps` 写 1 条 `step_order = 1`）。
- 科目「其他」展开自定义自由文本输入、科目与小类/类型的联动约束、任务库科目多选筛选（均对齐 M1 PRD §7）。
- 科目清单的运营侧动态配置入口（本期清单为编译期常量，扩充随版本发布）。

---

## 4. 领域服务分层与核心交互流程 (Architecture & Core Flows)

### 4.1 服务编排与表边界（零新表，100% 复用 `tdd_00` Schema）

| 领域服务 (`vipaa-core`) | 职责边界 | 涉及 `tdd_00` 表（经对应 Mapper） |
| :--- | :--- | :--- |
| **`TaskGroupService`** | 任务组创建、JSON/YAML 解析校验、发布锁字段、热更新、批量追加去重、逻辑删题、删组/下架/重上架、科目受控清单校验与 `DRAFT`-only 守卫 | `task_groups`、`tasks`、`task_steps`、`compliance_audit_logs` |
| **`SubscriptionCodeService`** | 8 位订阅码防碰撞生成、手动作废、原子防超卖兑换（联动订阅创建/恢复） | `subscription_codes`、`subscriptions`、`task_groups`、`compliance_audit_logs` |
| **`SubscriptionLibraryService`** | 官方体验组一键加入、任务库书架聚合（实时分母 + `+N 新题`）、置顶 `≤ 2` 组校验、移出与折叠恢复、书架条目输出 `subject` code（清单外值由前端兜底归 `OTHER`） | `subscriptions`、`task_groups`、`tasks`、`task_progress` |
| **`TtsGenerationService`** | 示范音按需点播、发布/追加/改文入队、`50 题/日` 配额与全站成本联动、单题 `3 次/h` 重试及次日补齐 | `task_steps`、`daily_ai_quotas`、`daily_global_ai_costs`、`system_configs` |

### 4.2 订阅码防超卖兑换与恢复进度时序

```mermaid
sequenceDiagram
    autonumber
    participant FE as 前端 PWA (首页/任务库)
    participant API as vipaa-backend (/api/v1)
    participant SVC as SubscriptionCodeService
    participant DB as PostgreSQL (vipaa.*)

    FE->>API: POST /api/v1/subscriptions/redeem { code }
    API->>SVC: 规范化 code (去空白/大写/校验8位白名单字符集)
    SVC->>DB: 开启毫秒级短事务
    SVC->>DB: 查 subscription_codes + 关联 task_groups 状态
    alt 码不存在 / 组非 PUBLISHED / 过期 / 已作废 / 已用尽
        SVC-->>API: 抛对应英文 ApiError (404 / 409)
    else 校验该账号是否已有订阅记录
        SVC->>DB: 查 subscriptions (account_id, task_group_id)
        alt 已处于 SUBSCRIBED 态
            SVC-->>API: 抛 409 ALREADY_SUBSCRIBED (绝不消耗码次数)
        else 首次订阅 或 曾 UNSUBSCRIBED
            SVC->>DB: 原子条件更新 subscription_codes<br/>(used_count+1, 满额自动置 EXHAUSTED, WHERE ACTIVE AND used_count < max_uses)
            alt 并发抢光 (0 行更新)
                SVC-->>API: 回滚并抛 409 SUBSCRIPTION_CODE_EXHAUSTED
            else 扣减成功
                SVC->>DB: UPSERT subscriptions -> SUBSCRIBED (设置 last_viewed_new_at = NOW())<br/>仅首次 INSERT 时原子更新 task_groups.subscriber_count + 1
                SVC-->>API: 提交短事务，返回任务组摘要与是否恢复旧进度标志
            end
        end
    end
```

### 4.3 示范朗读 TTS 异步生成、配额顺延与次日补齐流

```mermaid
flowchart LR
    TRIG["触发源<br/>① 预览沙盒单题点播 (草稿)<br/>② 发布 / 新增 / 批量追加<br/>③ 热更新修改朗读正文"] --> CHECK{"是否 voice_recite<br/>且朗读正文变化?"}
    CHECK -- 否 --> SKIP["无需生成/复用既有音频"]
    CHECK -- 是 --> QUOTA{"检查创作者日配额<br/>(默认 50 题/日)<br/>与全站成本熔断"}
    QUOTA -- "超限或全站熔断" --> DEFER["写 task_steps:<br/>tts_status = DEFERRED_TOMORROW<br/>(绝不阻断发布与学习)"]
    QUOTA -- "额度充足" --> ENQ["原子扣减 tts_generated_count<br/>置 PENDING + 写 tts_text_hash → 投递 TaskRelay"]
    ENQ --> WK["vipaa-worker 消费<br/>调用百炼 TTS (超长按句分段) → 传私有桶<br/>CAS 写回 (WHERE tts_text_hash 匹配) + READY<br/>累加 daily_global_ai_costs"]
    WK -- "上游失败" --> FAIL["置 FAILED (支持每小时 ≤3 次手动重试)"]
    CRON["vipaa-worker 每日<br/>北京时间 00:10 定时任务"] -. "FOR UPDATE SKIP LOCKED 抢占 DEFERRED_TOMORROW" .-> QUOTA
```

---

## 5. 核心机制与契约设计 (Detailed Design & API Contracts)

### 5.1 REST API 端点总览（统一 Bearer JWT 鉴权）

> **路由前缀以 [CODING_STANDARDS.md §4.1](../CODING_STANDARDS.md) 为准：实际实现统一为 `/api/vipaa/v1/...`**；下表沿用 `/api/v1` 简写形式。

| 模块 | 方法与路径 | 核心能力与守卫 |
| :--- | :--- | :--- |
| **创作管理** | `GET /api/v1/creator/task-groups` | 当前账号任务组列表 `{ groups }`（永久主管理员额外包含全部官方入门组；普通创作者仅返回本人创建组） |
| | `POST /api/v1/creator/task-groups` | 表单建草稿或 JSON/YAML 批量导入（`mode: 'DRAFT' \| 'PUBLISH'`；支持 `Idempotency-Key` 防弱网双击；单事务 Multi-Row 批插；校验未删总组数 `≤50`（含 `DRAFT/PUBLISHED/TAKEDOWN`）、`≤300` 题、`≤2000` 字；`subject` **必填**且必须为受控清单 11 项 code 之一，否则 `400 TASK_GROUP_VALIDATION_FAILED` + `field_path: 'subject'`） |
| | `PATCH /api/v1/creator/task-groups/:groupId` | 组级元信息局部更新（字段守卫矩阵：`subject` **仅 `DRAFT` 可改**，`PUBLISHED`/`TAKEDOWN` 返 `409 SUBJECT_LOCKED_AFTER_PUBLISH`；`title`、`min_review_rounds` 允许 `PUBLISHED` 热更新且 100% 保留订阅者进度；`category`/`sub_category`/`group_type`/`visibility` 一律拒改；非创建者 `403`） |
| | `POST /api/v1/creator/task-groups/:groupId/publish` | 草稿正式发布（校验有效题 `≥1`、锁大类/小类/类型、普通用户强制 `PRIVATE`、触发 TTS 入队、写审计） |
| | `POST /api/v1/creator/task-groups/:groupId/takedown` | 创作者主动下架（停用全部 `ACTIVE` 码，保留已订阅者进度与历史） |
| | `POST /api/v1/creator/task-groups/:groupId/republish` | 仅 `takedown_reason = 'CREATOR'` 允许重新上架 |
| | `DELETE /api/v1/creator/task-groups/:groupId` | 物理删除（严格限定 `DRAFT` 或 `PUBLISHED` 且 `subscriptions` 历史总行数为 `0`（含创作者本人）；同事务锁行防并发订阅交错） |
| **单题与追加** | `GET /api/v1/creator/task-groups/:groupId/tasks` | 题目管理清单（仅返回 `ACTIVE` 题，固定 `ORDER BY sort_order ASC, id ASC` 及各步 `tts_status`） |
| | `POST /api/v1/creator/task-groups/:groupId/tasks` | 单题新增（支持 `Idempotency-Key` 防重；草稿/已发布通用，同步更新 `active_task_count`、`latest_task_added_at` 与 TTS 入队） |
| | `POST /api/v1/creator/task-groups/:groupId/tasks/batch-append` | 已发布组 JSON/YAML 批量追加（单事务 Multi-Row 批插；支持 `dry_run` 预检返回 `duplicate_count` / `new_count`，去重后总数 `≤300`） |
| | `PATCH /api/v1/creator/task-groups/:groupId/tasks/:taskId` | 单题编辑/热更新（已发布组正文变更 `>50%` 需 `confirm_large_diff: true`；同事务重算去重哈希、更新 `tts_text_hash` 并写审计快照） |
| | `PUT /api/v1/creator/task-groups/:groupId/tasks/reorder` | 批量重排题序（传入有序 `task_ids[]`，单事务原子重写连续 `sort_order`，彻底杜绝序号碰撞） |
| | `DELETE /api/v1/creator/task-groups/:groupId/tasks/:taskId` | 草稿物理删；已发布逻辑置 `REMOVED`（校验 `active_task_count > 1` 防删空、同步减计数、写审计） |
| **示范音与预览** | `POST /api/v1/creator/tasks/:taskId/steps/:stepId/tts/generate` | 草稿预览沙盒按需点播单题示范音（计入创作者当日 50 题配额） |
| | `POST /api/v1/creator/tasks/:taskId/steps/:stepId/tts/retry` | 仅 `FAILED` 态手动重试（校验北京时间 `tts_retry_hour` 每小时 `≤3` 次 + 当日配额） |
| | `GET /api/v1/tasks/:taskId/steps/:stepId/tts-url` | 创作者本人或已订阅学习者按需签发 180 秒私有桶 GET URL（未就绪返回状态码允许前端直接跳过开练） |
| **订阅码分发** | `GET /api/v1/creator/task-groups/:groupId/codes` | 查看该组订阅码列表与匿名已用次数（严禁返回任何学习者账号/昵称/成绩） |
| | `POST /api/v1/creator/task-groups/:groupId/codes` | 生成 8 位订阅码（支持 `Idempotency-Key` 防重；校验组 `PUBLISHED` 且当前 `ACTIVE` 码 `< 20`） |
| | `POST /api/v1/creator/task-groups/:groupId/codes/:codeId/revoke` | 手动作废订阅码（不影响已兑换学习者） |
| **冷启动与任务库** | `GET /api/v1/starter-groups` | 获取 1–2 套官方 10+ 岁冷启动体验组摘要 |
| | `POST /api/v1/starter-groups/:groupId/join` | 一键加入官方体验组并返回 `first_task_id`（前端一步直达第 1 题沉浸页） |
| | `POST /api/v1/subscriptions/redeem` | 输入 8 位订阅码兑换（按账号限流 `≤10 次/分、≤30 次/时` 防暴破；含创作者「一键加入我的学习」专用端点 `POST /api/v1/creator/task-groups/:groupId/self-subscribe`） |
| | `GET /api/v1/library/subscriptions` | 任务库书架（返回有效订阅组、`mastered_count / active_task_count`、`unread_new_count`、置顶态，及折叠「已移出」列表） |
| | `POST /api/v1/library/subscriptions/:groupId/pin` | 置顶/取消置顶（同一账号同时最多置顶 `2` 组，超限返 `409 PINNED_GROUPS_LIMIT_EXCEEDED`） |
| | `POST /api/v1/library/subscriptions/:groupId/ack-new` | 进入任务组篇目页消退 `+N 新题` 角标（更新 `last_viewed_new_at = NOW()`） |
| | `DELETE /api/v1/library/subscriptions/:groupId` | 移出任务库（置 `UNSUBSCRIBED` 收进「已移出」，100% 保留进度与历史） |
| | `POST /api/v1/library/subscriptions/:groupId/restore` | 从「已移出」一键恢复学习（无需原码仍有效、即使任务组已下架仍可恢复既有订阅） |

### 5.2 JSON / YAML 解析安全、批插性能与去重规则
- **解析选型与防攻击**：后端 `vipaa-core` 统一选用轻量安全的 **`yaml` (v2)**（编码 Phase 1 同步写入 `package.json` 并执行依赖同步），解析时强制禁用自定义 Schema tag、限制别名展开次数防 YAML Bomb / 原型链污染；单次粘贴原始文本上限 **`512 KB`**。
- **批插性能与弱网防重**：批量导入与批量追加（最高 300 题）在 Mapper 层必须采用 **单事务 Multi-Row 批量 `INSERT`**（严禁 300 次循环单条 SQL 往返），确保写入 `< 300ms`；建组、单题新增与生成订阅码支持请求头 `Idempotency-Key`（配合前端防连点与弱网重传去重）；普通创作者 `50` 组上限严格统计**该账号全部未物理删除的组（`DRAFT + PUBLISHED + TAKEDOWN`）**。
- **题序稳定排序**：所有按题序返回题单的查询（题目管理、任务库详情、M2 新学池）强制采用稳定二级排序 **`ORDER BY sort_order ASC, id ASC`**；调整顺序走专用批量接口 `PUT .../tasks/reorder` 单事务重算连续序号。
- **结构化报错契约**：任意校验失败均返回 `400 TASK_GROUP_VALIDATION_FAILED`，`details.issues[]` 逐条附 `item_index`、`field_path`（如 `tasks[4].payload.reference_text`）与英文 `reason_code`（如 `TEXT_TOO_LONG`、`BLANKS_EMPTY`），前端映射双语精准定位提示。
- **科目枚举校验**：`subject` 在解析层按受控清单同源校验——缺失/空串记 `reason_code: 'REQUIRED'`，取值不在清单记 `reason_code: 'INVALID_ENUM'`（均为 `field_path: 'subject'`、`item_index: null`），与其他 issues 一并汇总返回，不单独短路（详见 §5.6）。
- **批量追加去重口径**：
  - `content_dedupe_hash` = `SHA-256(normalize(title) + '\0' + normalize(primary_step_text))`（`normalize` 统一 NFKC、去除首尾空白并折叠连续空白字符；填空题以规范化后的题干 + 答案数组 JSON 序列化计算）；
  - 批量追加时先对本批次输入做**批内自去重**，再查 `vipaa.tasks` 部分索引 `(task_group_id, content_dedupe_hash) WHERE status = 'ACTIVE'` 过滤已有有效题，最终校验 `active_task_count + new_count <= 300`；
  - 单题热更新保存时必须在**同一短事务**内重算并覆盖 `tasks.content_dedupe_hash`，确保后续批量追加去重始终准确。

### 5.3 热更新大改防呆、逻辑删题与归档不变量
1. **字段锁定与大改防呆**：
   - `task_groups.status !== 'DRAFT'` 时，服务端强拒修改 `category`、`sub_category`、`group_type`（返回 `409 GROUP_FIELDS_LOCKED_AFTER_PUBLISH`）；
   - 已发布组单题热更新计算旧正文与新正文的字符级编辑距离占比 `diff_ratio = editDistance / max(oldLen, newLen)`：当 `diff_ratio > 0.5` 且请求未显式传 `confirm_large_diff: true` 时，返回 `409 LARGE_CONTENT_DIFF_CONFIRM_REQUIRED`（附 `diff_ratio`），前端弹二次确认后重提；
   - 保存成功时写入 `compliance_audit_logs`（`event_type = 'TASK_HOT_UPDATED'`，记录变更前原文快照），**绝不修改任何订阅者的 `task_progress`**。
2. **逻辑删单题与最后 1 题保护**：
   - 已发布组删单题在短事务内锁 `task_groups` 行并校验 `active_task_count > 1`（否则返 `409 LAST_ACTIVE_TASK_CANNOT_REMOVE` 引导下架）；置 `tasks.status = 'REMOVED'`、`removed_at = NOW()`、`active_task_count = active_task_count - 1`；
   - 任务库卡片掌握进度实时聚合：`mastered_count` 仅统计 `task_progress.status = 'MASTERED'` 且关联 `tasks.status = 'ACTIVE'` 的题数，分母为 `task_groups.active_task_count`，自动对齐实时有效题数（如 `10 / 10`）；历史 `attempt_records` 仍通过自身 `task_content_snapshot` 在 M4 完整回看并标识 `原题已移除`。
3. **退订与物理删组边界不变量**：
   - `task_groups.subscriber_count` 定义为**累计曾订阅去重人数**（即 `vipaa.subscriptions` 历史总行数，仅首次 `INSERT` 时 `+1`，退订/恢复不减也不重加）；
   - **物理删组严格守卫（杜绝外键冲突与打卡/媒体孤儿）**：仅允许 `status = 'DRAFT'`，或 `status = 'PUBLISHED' AND subscriber_count = 0`（即 **`subscriptions` 历史总行数为 0，含创作者本人**）。创作者内容试测统一走「预览沙盒」（零订阅、零打卡记录）；一旦任何账号（含创作者点击「一键加入我的学习」）曾产生订阅，永久禁止物理删除、仅支持「下架（`TAKEDOWN`）」，从而 100% 守护已产生的 `attempt_records / attempt_media / daily_study_stats` 与「已移出 → 一键恢复」闭环。
   - `takedown_reason = 'ACCOUNT_DELETED'`（M0A 注销触发）的只读归档副本：禁止编辑、禁止追加、禁止生成新订阅码、禁止重上架，但已订阅用户（含曾移出用户点击恢复学习）仍可正常复习与回看。

### 5.4 8 位订阅码生成、防暴破限流与匿名隐私边界
- 字符集固定 32 字符：`23456789ABCDEFGHJKLMNPQRSTUVWXYZ`（显式剔除 `0/O/1/I`），每次随机生成 8 位码并通过 `UNIQUE (code)` 冲突重试（最多 5 次）；
- 单组并发有效码校验 `COUNT(*) WHERE task_group_id = :id AND status = 'ACTIVE' AND (expires_at IS NULL OR expires_at > NOW()) < 20`（过期码在查询与生成前惰性翻转为 `EXPIRED`，避免过期码长期占满 20 个名额）；
- **兑换防暴破限流**：`POST /api/v1/subscriptions/redeem` 强制实施按账号 **每分钟 ≤ 10 次 / 每小时 ≤ 30 次** 速率限制（超限返 `429 RATE_LIMIT_EXCEEDED`），且任意失败响应严禁泄露任务组标题、创建者或是否存在等探测信息；
- 创作者侧所有查询接口（任务组详情、订阅码列表）**严禁 JOIN `user_profiles` / `task_progress` / `attempt_records` 返回其他学习者的任何身份或成绩字段**，物理兑现纯 UGC 匿名统计红线。
- **永久主管理员管理官方入门组**：`vipaa.user_profiles.is_permanent_root_admin = true` 账号（`db-schema/migration_v004_starter_admin.sql` 按 `tauth.users.email = superadmin@topee.top` 幂等锚定；`tauth.users` 不存在时安全跳过）的 `GET /creator/task-groups` 额外返回全部 `is_official_starter = true` 组；`TaskGroupService` 与 `SubscriptionCodeService` 对 `is_official_starter = true` 组的归属校验放行永久主管理员，其余账号越权仍返回 `403 TASK_GROUP_FORBIDDEN`。

### 5.5 示范朗读 TTS 版本 CAS、分段合成与失败兜底
- **版本哈希与 CAS 防乱序覆盖**：`vipaa.task_steps.tts_text_hash`（`CHAR(16)`）按规范化的「朗读正文 + 多音字覆写表（`polyphone_overrides`）」取 SHA-256 前 16 位；若热更新仅改标题/题序导致 `tts_text_hash` 未变则直接复用既有音频、不扣 TTS 配额；私有桶对象路径 `tts/{task_group_id}/{task_id}/{step_id}_{tts_text_hash}.mp3`；`vipaa-worker` 合成回写时强制带 **CAS 条件 `WHERE id = :stepId AND tts_text_hash = :expectedHash`**（若创作者中途再次改文导致哈希已变，静默丢弃过期音频并清理该临时对象，绝不发生旧音频覆盖新音频）；
- **多副本定时补齐防重**：每日北京时间 `00:10` Worker 扫描 `DEFERRED_TOMORROW` 必须经 **`FOR UPDATE SKIP LOCKED`** 原子翻转为 `PENDING` 并先完成创作者配额校验，杜绝多副本重复投递与双倍扣配额；
- **超长正文分段与配额兜底**：若单题正文（最高 2,000 字）超出百炼单次 TTS 字符上限，Worker 按句末标点自动分段合成并顺序拼接为单一音频文件；创作者当日配额默认 `50` 题（`vipaa.system_configs.creator_daily_tts_limit`），单题 `FAILED` 手动重试按北京时间小时键 `tts_retry_hour` 校验 `tts_retry_count < 3`；全站每日成本熔断生效时新触发 TTS 置 `DEFERRED_TOMORROW`，绝不阻塞发布与学习者直接背诵。

> **已落地接线备注（2026-12-28）**：`vipaa-worker` 已按百炼官方 `qwen-audio-tts-client-events` WebSocket 双工事件协议（`run-task` → `task-started` → 分段 `continue-task` → `finish-task` → `task-finished`）实现 `DashScopeTtsSynthesizer`（默认模型 `qwen-audio-3.1-tts-flash`、默认音色 `longanhuan_v3.1`，支持 `DASHSCOPE_TTS_WS_URL` 与 `DASHSCOPE_WORKSPACE_ID`），并在 `workerRuntime.composition.ts` 中通过 `VipaaRuntime` 辅助方法挂载 `ttsGenerationHandler`（Worker 零 `*Mapper` 依赖）。

### 5.6 科目受控清单、存量兼容与筛选契约

1. **受控清单与单一真源（`vipaa-core`）**：
   - `vipaa-core` 导出有序常量 `SUBJECT_CODES`（顺序即前端展示顺序）：`CHINESE`、`ENGLISH`、`MATH`、`HISTORY`、`GEOGRAPHY`、`CHEMISTRY`、`PHYSICS`、`MORALITY_AND_LAW`、`BIOLOGY`、`POLITICS`、`OTHER`，配套纯函数 `isValidSubjectCode(value)`；
   - **落库值即英文 code**（`vipaa.task_groups.subject`），中英文展示文案仅存在于前端 i18n（`subjects.<CODE>`）——满足 [CODING_STANDARDS.md §4.3](../CODING_STANDARDS.md)「`vipaa-core` 与后端零硬编码中文」红线；
   - **两道防线**：backend 路由 `subject` 用 `z.enum(SUBJECT_CODES)` 校验，`TaskGroupService` 入口与 JSON/YAML 解析器同源二次兜底，任何绕过前端的提交同样被拒；
   - 前端不依赖 `vipaa-core`，本地维护同序常量 + i18n label；**漂移守卫**：backend 单测断言 `z.enum` 与 `SUBJECT_CODES` 完全一致，E2E 断言新建表单 11 个胶囊、任务库抽屉 9 项；清单扩充必须前后端同版本发布。
2. **必填、锁定与错误契约**：
   - 创建（表单与 JSON/YAML 导入）`subject` **必填**：缺失/空串 → `400 TASK_GROUP_VALIDATION_FAILED` + `issues[{ item_index: null, field_path: 'subject', reason_code: 'REQUIRED' }]`；清单外取值 → `reason_code: 'INVALID_ENUM'`（与其他 issues 汇总返回）；
   - 组元信息更新（§5.1 `PATCH`）中 `subject` **仅 `DRAFT` 可改**，`PUBLISHED` / `TAKEDOWN` 一律返 `409 SUBJECT_LOCKED_AFTER_PUBLISH`；
   - 清单演进**只增不改**（不得删除或改名既有 code），与 M1 PRD §4.1 一致。
3. **存量兼容与迁移（实施阶段落盘 `db-schema/migration_v005_subject_codes.sql`）**：
   - 幂等三步：① **快照**：将 `(id, subject)` 原值写入 `vipaa.compliance_audit_logs`（`event_type = 'SUBJECT_CODE_NORMALIZED'`、`account_id = creator_account_id`、`payload = { task_group_id, previous_subject }`），保证可追溯与可回滚；② **归一化**：中文别名映射（语文→`CHINESE`、英语→`ENGLISH`、数学→`MATH`、历史→`HISTORY`、地理→`GEOGRAPHY`、化学→`CHEMISTRY`、物理→`PHYSICS`、道法/道德与法治→`MORALITY_AND_LAW`、生物→`BIOLOGY`、政治→`POLITICS`、其他→`OTHER`），`NULL`/空串与其余脏值（`literature`、`chinese`、`Piano` 等）→ `OTHER`；③ **约束**：`subject` 置 `NOT NULL DEFAULT 'OTHER'` 并加 `CHECK (subject IN (<11 codes>))`，用 `DO $$ … IF NOT EXISTS (SELECT 1 FROM pg_constraint …) $$` 保证二次执行幂等；
   - 同步将 `migration_v003_starter_seed.sql` 种子改为写入 code（防止冷启动重放把中文写回），并同步 `e2e-live/fixtures` 与 `vipaa-core/tests` 种子值；
   - **只改展示维度字段**：不触碰 `tasks` / `task_progress` / `attempt_records` / `subscriptions`，学习进度、打卡历史与订阅关系 100% 不受影响（对齐 M1 PRD 向后兼容条款）；
   - **回滚**：依 `compliance_audit_logs.previous_subject` 精确还原原值，先 `DROP CONSTRAINT` / 解除 `NOT NULL` 再回写；迁移前另做库级快照；
   - **门禁**：经 `database-ops` 执行后跑 `npm run db:check-migrations`（严格幂等）与 `npm run db:check-schema-drift`。
4. **前端交互与筛选契约**：
   - 新建表单：科目区域为 11 项可换行胶囊（复用 `components/ui/AppFilterPills`），默认未选中，未选提交本地拦截 + 服务端兜底；
   - 任务库筛选：常驻 `全部 / 语文 / 英语` 三胶囊 + 「更多科目」入口打开底部抽屉（`components/ui/AppSheet`）**单选** 9 项（数学、历史、地理、化学、物理、道法、生物、政治、其他），底部提供「重置为全部」；选中非三项常见科目时筛选区回显当前科目；
   - 匹配口径：**客户端筛选**，按 `subject` code 精确匹配；`OTHER` 桶 = `subject === 'OTHER'`，并对不在清单内的值（未迁移环境兜底）同样归入 `OTHER`；
   - 双语：i18n key `subjects.<CODE>`（`zh-CN` / `en-US`），未命中 key 时回退显示 code。
5. **备选方案（未采用）**：
   - **中文枚举值落库**：零迁移，但 `vipaa-core`/后端须硬编码中文字符串，违反 `CODING_STANDARDS.md §4.3` 零中文红线；
   - **新增 `GET /api/vipaa/v1/meta/subjects` 下发清单**：可消除前后端清单漂移，但增加端点与缓存复杂度，本期按 KISS 不采用。

---

## 6. 风险、监控与回滚方案 (Risks, Observability & Rollback)

| 风险 | 影响 | 概率 | 缓解措施 |
| :--- | :---: | :---: | :--- |
| 微信群多人秒抢单人/限额订阅码造成超卖 | 高 | 中 | 兑换短事务采用单条原子条件 `UPDATE ... WHERE status='ACTIVE' AND used_count < max_uses`；压测验证并发零超卖。 |
| 创作者粘贴超大或畸形 YAML 导致后端事件循环阻塞 | 高 | 低 | 入口硬限粘贴文本 `≤ 512 KB`、单组 `≤ 300` 题；禁用 YAML 危险特性；所有解析经严格 Zod 校验。 |
| 某创作者集中发布 300 题导致次日 `00:10` Worker TTS 队列积压或双副本重复扣配额 | 中 | 中 | `00:10` 定时任务采用 `FOR UPDATE SKIP LOCKED` 原子抢占；Worker 消费平滑限速，受单创作者日 50 题与全站 `¥50/日` 熔断双重封顶，且学习端不依赖 TTS 就绪即可直接背诵。 |
| 创作者短时间连续热更新同一题导致旧 TTS 晚到覆盖新音频，或单题 2,000 字超百炼单次长度上限 | 高 | 中 | Worker 回写强制校验 `tts_text_hash` CAS 条件（不匹配即丢弃过期产物）；单题超百炼单次上限时 Worker 按句末标点自动分段合成拼接。 |
| 过期订阅码未清理导致创作者无法生成新码（卡 20 个上限） | 中 | 低 | 生成前与列表查询时先将 `status = 'ACTIVE' AND expires_at <= NOW()` 惰性置为 `EXPIRED`，确保额度实时释放。 |
| 已发布组热更新正文后 `content_dedupe_hash` 未同步导致去重失效 | 中 | 低 | 强制在同一短事务内更新 `task_steps.payload` 与 `tasks.content_dedupe_hash`，纳入 `TaskGroupService` 必测单测用例。 |
| 前后端科目清单双份维护导致漂移（扩充只改一端） | 中 | 中 | `vipaa-core` 单一真源 + backend 单测断言 `z.enum` 与 `SUBJECT_CODES` 一致 + E2E 断言胶囊 11 项 / 抽屉 9 项；清单扩充纳入同版本发布检查单。 |
| `migration_v005` 归一化误伤（合法中文别名被错映射为 `OTHER`）或 `CHECK`/`NOT NULL` 添加失败阻塞发布 | 高 | 低 | 迁移前快照 `(id, subject)` 至 `compliance_audit_logs`；先在本地/预发库跑 `db:check-migrations` 与 `db:check-schema-drift`；约束添加失败即中止发布并执行回滚脚本。 |
| 新增 `PATCH` 组元信息端点引入越权或绕过字段锁定 | 高 | 低 | Service 层强制 `creator_account_id` 归属校验（官方入门组沿用永久主管理员放行规则）；字段守卫矩阵单测覆盖 `subject`/`category`/`sub_category`/`group_type`/`visibility`。 |
| 未执行迁移的环境上线新前端，导致合法科目被判为「其他」 | 中 | 低 | 发布顺序强制「先迁移后发前端」；前端对不在清单内的值兜底归 `OTHER`，不报错、不阻断学习。 |

- **监控指标（`@topeetop/telemetry-core`）**：任务组发布成功率、JSON/YAML 校验错误分布、批量追加去重命中率、订阅码兑换成功率与并发冲突数、TTS 生成耗时与失败率、`DEFERRED_TOMORROW` 积压数、官方体验组 30 秒首练转化率、科目取值分布（`OTHER` 占比突增告警）与 `SUBJECT_LOCKED_AFTER_PUBLISH` / `INVALID_ENUM` 计数。
- **回滚策略**：新增的 M1 路由与 TTS Worker 消费者均向后兼容 `tdd_00` Schema；若 TTS 上游异常可通过 `vipaa.system_configs` 开关暂停自动 TTS 入队（置 `DEFERRED_TOMORROW`），不影响内容发布、订阅与背诵主流程。科目受控清单与 `PATCH` 组元信息端点均为纯增量（无破坏性 Schema 变更）；异常时回退应用版本，必要时依 `compliance_audit_logs.previous_subject` 还原科目原值并 `DROP CONSTRAINT`。

---

## 7. 测试策略与实施计划 (Testing & Implementation Plan)

### 7.1 测试策略
- **单元测试（`vipaa-core`，Jest + DI `mockDb`）**：
  - JSON/YAML 校验边界测试（50 组上限、300 题上限、2,000 字上限、精准错误路径、恶意 YAML 阻断）；
  - 批量追加批内自去重 + 活性表去重测试；热更新 `>50%` 改动拦截与确认放行、哈希同步与 `task_progress` 零改动验证；
  - 逻辑删单题最后 1 题拦截、物理删组严格限定 `subscriptions` 历史总行数为 0（含创作者本人）验证、批量 `reorder` 与 `(sort_order ASC, id ASC)` 稳定排序验证；
  - 订阅码 8 位字符集（不含 `0/O/1/I`）、20 码上限惰性回收过期码、重复订阅不扣次数、兑换限流、移出后一键恢复保留进度；
  - TTS `50 题/日` 配额超限置 `DEFERRED_TOMORROW`、文本与多音字未变跳过重生成、Worker 过期 `tts_text_hash` CAS 丢弃旧音频、单题每小时 `3` 次重试限流；
  - 科目受控清单：11 个合法 code 通过，缺失/空串/清单外取值分别命中 `REQUIRED` / `INVALID_ENUM` 且 `field_path = 'subject'`；`DRAFT` 改科目成功、`PUBLISHED`/`TAKEDOWN` 改科目返 `409 SUBJECT_LOCKED_AFTER_PUBLISH`；迁移映射纯函数（中文别名 → code、脏值 → `OTHER`）单测。
- **集成与并发测试（`vipaa-backend` + `vipaa-worker`）**：
  - 10 并发同时兑换 `max_uses = 1` 单人码：严格仅 1 次成功、9 次 `409 SUBSCRIPTION_CODE_EXHAUSTED`；
  - IDOR 越权矩阵：非创建者改题/删题/看订阅码/作废码、非订阅者请求私密组题单或 TTS 签名 URL 全部返回 `403`；
  - 科目枚举守卫：`content.routes.ts` 的 `z.enum` 与 `vipaa-core` `SUBJECT_CODES` 完全一致（防漂移）；`PATCH /creator/task-groups/:groupId` 越权矩阵（非创建者 `403`、已发布改科目 `409`、改 `title`/`min_review_rounds` 保留订阅者进度）。
- **前端与 E2E（`vipaa-frontend` + `e2e-live`）**：新建表单 11 个科目胶囊与未选拦截、任务库常驻 3 胶囊 + 「更多科目」抽屉单选与重置、选中科目落库 code 与书架筛选命中；`OTHER` 桶覆盖清单外取值。

### 7.2 分阶段实施计划
1. **Phase 1（`vipaa-core` 领域服务 · 3d）**：实现 `TaskGroupService`（含 JSON/YAML 安全解析与去重）、`SubscriptionCodeService`、`SubscriptionLibraryService`、`TtsGenerationService` 及全套 DI 单测。
2. **Phase 2（`vipaa-backend` 路由与 `vipaa-worker` TTS · 2d）**：接入全部 `/api/v1` REST 路由、Zod 契约与权限守卫；在 `vipaa-worker` 实现 TTS 异步消费与每日 `00:10` `DEFERRED_TOMORROW` 补齐定时任务；落盘 1–2 套官方体验组幂等种子脚本。
3. **Phase 3（前端「创作」与「任务库」页面联调 · 3d）**：基于 `tdd_01` 外壳与 `components/ui/` 实现创作列表、双模式新建/批量追加、单题编辑抽屉（接入 PWA L1 脏表单锁）、预览沙盒、8 位码管理、冷启动推荐卡与任务库书架（含「已移出」折叠区）；通过 `audit:ui` 与全流程回归。
4. **Phase 4（科目受控清单与任务库筛选 · 2d）**：`vipaa-core` 导出 `SUBJECT_CODES` + 校验与 `DRAFT`-only 守卫；落盘 `db-schema/migration_v005_subject_codes.sql`（快照 + 归一化 + `NOT NULL`/`CHECK`）并修正 v003 种子；backend `z.enum` 校验与 `PATCH` 组元信息端点；前端新建胶囊、任务库「3 胶囊 + 更多科目抽屉」与 i18n；补齐单测/E2E 并跑 `db:check-migrations`、`audit:conventions`、`audit:ui`。

---

## 8. 安全设计强制检查清单 (Security Checklist — 对齐 `TDD_STANDARDS.md §3`)

- [x] **1. 防越权 (IDOR)**：创作侧所有写/查接口严格校验 `task_groups.creator_account_id === current_account_id`；学习侧题单与 TTS 播放接口严格校验存在有效订阅或为创建者本人；私密组严禁公开无鉴权访问；创作者侧严格匿名统计，零暴露他人学习明细；新增 `PATCH /creator/task-groups/:groupId` 同样在 Service 层强制归属校验与字段锁定守卫，科目枚举校验不依赖前端（绕过前端同样被拒）。
- [x] **2. OpenAPI 安全**：一期仅开放用户态 `/api/v1/*` JWT 接口，不开放 `/openapi/v1/*`（二期再独立引入哈希 Key、限流与审计）。
- [x] **3. AI 成本熔断**：草稿态禁止自动全量生成 TTS；普通创作者严格实施 `50 题/日` TTS 配额与单题 `3 次/小时` 手动重试限制，并与 `daily_global_ai_costs` 全站日成本熔断（默认 `¥50/日`）联动，超限顺延次日不阻断业务；预览沙盒零付费 ASR/VLM 调用。
- [x] **4. 媒体隐私**：所有示范朗读 TTS 音频存入私有对象存储桶，仅向已授权创作者或有效订阅者按需签发 180 秒短期 GET URL，杜绝私密课程内容公开枚举。
- [x] **5. 日志脱敏**：统一经 `@topeetop/telemetry-core` 输出结构化日志，不打印私有签名 URL 查询串、完整 JSON/YAML 大报文或敏感凭据；关键内容变更（发布、热更新前快照、删题、作废码）仅写入前端不可见的 `vipaa.compliance_audit_logs`。
- [x] **6. 数据一致性**：订阅码兑换采用单短事务原子条件更新杜绝并发超卖并叠加账号限流；建组/单题新增/发码支持 `Idempotency-Key` 防弱网双击，批量导入强制单事务 Multi-Row 批插；TTS 回写以 `tts_text_hash` CAS 杜绝乱序覆盖、`00:10` 补齐以 `SKIP LOCKED` 防双副本重扣；热更新同步重算 `content_dedupe_hash` 且 100% 保留 `task_progress`；物理删组锁行严格校验历史订阅总数为 `0`，守护打卡历史与恢复闭环零孤儿。
