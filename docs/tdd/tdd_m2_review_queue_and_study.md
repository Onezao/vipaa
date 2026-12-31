/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

# TDD-M2 — 今日待办队列、间隔重复复习引擎与学习调度 (`Review Queue & Study`)

| 字段 | 说明 |
| :--- | :--- |
| **层级与定位** | Layer 2 — 核心业务域 TDD（1:1 映射 M2 PRD，承接 L3 批改结果推进复习状态机） |
| **覆盖模块 / PRD** | [m2_review_queue_and_study.md](../prd/m2_review_queue_and_study.md) · [BUSINESS_RULES.md §3](../BUSINESS_RULES.md) |
| **依赖底座 TDD** | [tdd_00_platform_and_schema.md](./tdd_00_platform_and_schema.md)（Schema 与 `GradingOrchestratorService`） · [tdd_01_frontend_pwa_shell.md](./tdd_01_frontend_pwa_shell.md)（计时器与 24h 离线草稿） |
| **关联架构规范** | [TDD_STANDARDS.md](../TDD_STANDARDS.md) · [CODING_STANDARDS.md](../CODING_STANDARDS.md) · [recite_asr_api_tech_spec.md](./recite_asr_api_tech_spec.md) · [vision_grading_api_tech_spec.md](./vision_grading_api_tech_spec.md) |
| **文档状态** | 已通过 Red-Team 复审 · 封板待实施 (Approved) |
| **创建与更新日期** | 2026-12-27（初稿并经 Red-Team 复审修订：修正自由练习超额后「加练一组」抹平公式、`restart-review` 拦截 `ONE_TIME` 越界、补齐 `task_progress` 行锁与到期守卫、写死待办严禁过滤下架组与 `LATERAL LIMIT = remNew`、统一次日 `≤180s` 心跳补报与 `422` 丢弃规则） |

---

## 1. 背景与上下文 (Context)

M2 是 Vipaa 的学习调度引擎，负责把学习者已订阅的全部任务组按北京时间（`Asia/Shanghai / UTC+8`）每日 `00:00` 切日，聚合生成可控负荷的「今日待办」队列，驱动 `1 / 3 / 10 / 30 / 60` 天间隔重复状态机与长周期防假掌握回退，并承接任务库单篇自由练习与有效学习时长心跳累加。

本 TDD 建立在 [tdd_00_platform_and_schema.md](./tdd_00_platform_and_schema.md) 的 15 张表（**不新增表**）与 [tdd_01_frontend_pwa_shell.md](./tdd_01_frontend_pwa_shell.md) 的端侧计时/草稿外壳之上，为 L3 能力编排器（`GradingOrchestratorService`）提供同事务可调用的 `TaskProgressService.advance()` 与 `recordFailure()` 确定性推进接口。

---

## 2. 问题定义与设计原则 (Problem Statement & Motivation)

| 调度与算法难点 | 不解决的后果 | 本方案设计策略 |
| :--- | :--- | :--- |
| **订阅/追加新题时的写放大** | 1,000 人订阅 300 题任务组若预插 30 万行 `task_progress` 会拖垮写入 | **懒创建（Lazy Progress）**：有效订阅组内未建行的活跃题逻辑等价于 `UNSTARTED`，仅在首次作答或移至队尾时按需写入 `task_progress` |
| **断学多日后逾期积压与排序反转** | 误按 `next_due_date ASC` 会先推 30 天前最陌生的题造成首日连续挫败；或展示 50 题劝退 | 严格按 **`next_due_date DESC`（逾期天数从短到长优先救活）**，并按每日负荷上限截断，底部温和展示 `overflow_review_count` |
| **盘中调低上限或移至队尾破坏队列** | 调低每日上限出现 `5 / 4` 分母倒挂；或把队头题「移至今日队尾」却被挤进明日溢出区 | **动态分母 = `已完成 + 剩余队列`** 永不倒挂；移至队尾采用 **先按纯优先级截断今日窗口、再把当日队尾项排至窗口末尾** 的两步法，绝不挤出今日 |
| **长周期看一眼原文即背过的假掌握** | 30 天节点首次背不出、看一眼原文 1 分钟后背过就跳去 60 天/已掌握，记忆实际已断层 | 记录 `first_failed_date`，对第 `2~5` 轮长周期当日首败后重背达标执行 `i_new = max(1, i - 1)` 回退；同时精确豁免对首次失败直接点击「人工通过」的 AI 误判场景 |
| **热力图“无待办误打卡”与刷时长** | 当日原本无任何待办被误判为清零点亮；或心跳重发/后台挂机刷满 3 分钟 | `all_planned_cleared` 仅在 `planned_completed_count >= 1` 且剩余队列清零时**当日单调锁存 `TRUE`**；心跳按近 20 批滑动窗幂等去重且单批封顶 `90s` |

---

## 3. 范围定义 (Scope)

### 3.1 本期交付范围 (`In Scope — Phase 1 MVP`)
- **今日待办队列引擎 (`StudyQueueService`)**：北京时间 `00:00` 自然日切分、置顶组（最多 2 组）优先、到期复习按逾期从短到长排序、新学跨组轮询抽取、负荷上限自定义（新学 `1~30`、复习 `5~100`，默认 `2+5`）、动态分母防倒挂、「移至今日队尾」、队列清零与持久化当日「加练一组（`+5`）」。
- **间隔重复与防假掌握引擎 (`TaskProgressService`)**：`一次性` 与 `多次记忆类`（`1/3/10/30/60` 天 + 最少复习次数 `K ∈ [1..5]`）确定性推进、长周期当日首败 `i_new = max(1, i - 1)` 回退（区分 AI 误判人工覆写）、自由练习三态无冲突分流与已掌握主动「重新加入复习」。
- **有效学习时长心跳服务端 (`StudyHeartbeatService`)**：接收 `tdd_01` 端侧 30s / 离页补报增量包，按 `recent_heartbeat_batches` 滑动窗去重、单批上限校验、按北京时间归日累加 `effective_study_sec` 并实时刷新 `heatmap_level`（`0~3`）。

### 3.2 本期范围外 (`Out of Scope — Phase 1`)
- 二期请假冻结模式（`PAUSED` 状态切换、30 天上限与恢复后到期日顺延，一期表结构与枚举已预留但接口不开放）。
- 二期多步骤任务（`steps.length > 1` 的步间流转与考试错题自动回流 `1/3/10` 曲线，一期固定 `current_step_order = 1`）。
- 近 100 天热力图展示、连续打卡计算与近 90 天去重错题查询（归口 `tdd_m4_stats_and_records.md`）。

---

## 4. 核心架构与状态机设计 (Architecture & State Machine)

### 4.1 领域服务与 `tdd_00` 表边界（零新表）

| 领域服务 (`vipaa-core`) | 职责边界 | 涉及 `tdd_00` 表（经对应 Mapper） |
| :--- | :--- | :--- |
| **`StudyQueueService`** | 生成「首页」今日待办、动态分母、溢出提示、移至今日队尾、加练一组、学习负荷设置 | `user_profiles`、`subscriptions`、`task_groups`、`tasks`、`task_progress`、`daily_study_stats` |
| **`TaskProgressService`** | 供 `GradingOrchestratorService` 在短事务②内调用的确定性状态机推进、失败标记与重启复习 | `task_progress`、`task_groups`、`tasks`、`attempt_records`、`daily_study_stats`、`compliance_audit_logs` |
| **`StudyHeartbeatService`** | 有效学习时长增量心跳校验、近 20 批幂等去重与 `heatmap_level` 重算 | `daily_study_stats` |

### 4.2 间隔重复与防假掌握精确数学模型

定义间隔序列（1-indexed 轮次 `r ∈ [1..5]`）：`INTERVALS = [1, 3, 10, 30, 60]`（天），`today = getBeijingDate()`，`K = task_groups.min_review_rounds`（`1~5`，默认 `5`）。

| 当前状态 | 触发事件 | 精确转移与落库结果 | 返回给结果页提示标识 |
| :--- | :--- | :--- | :--- |
| **无记录 / `UNSTARTED`** | `一次性` 任务达标 | `status = 'MASTERED'`、`completed_review_rounds = 1`、`next_due_date = NULL` | `ONE_TIME_MASTERED` |
| **无记录 / `UNSTARTED`** | `多次记忆类` 首次新学达标 | `status = 'LEARNING'`、`completed_review_rounds = 0`（等待第 `1` 轮复习）、`next_due_date = today + 1d`、`first_failed_date = NULL` | `FIRST_LEARN_DONE`（次日复习） |
| **`LEARNING`（到期 `next_due_date <= today`）** | AI 未达标（`< 85%`） | 短事务内对 `task_progress` 加 `FOR UPDATE` 行锁；不推进轮次与到期日；**严格仅当 `status = 'LEARNING' AND next_due_date <= today`** 且当日尚未标记时写 `first_failed_date = today` | `NOT_PASSED_RETRY` |
| **`LEARNING`（到期，当前第 `i = completed_review_rounds + 1` 轮）** | 达标且满足正常推进（`i == 1` 或无当日真实失败） | 短事务内 `FOR UPDATE` 行锁；若 `i >= K`：`status = 'MASTERED'`、`completed_review_rounds = K`、`next_due_date = NULL`；<br/>若 `i < K`：`completed_review_rounds = i`、`next_due_date = today + INTERVALS[i]`（即第 `i+1` 轮间隔天）；清空 `first_failed_date` | `MASTERED` 或 `ADVANCED_NEXT_ROUND` |
| **`LEARNING`（到期，`i >= 2` 且存在当日真实未覆写失败）** | 当日重练达标（**防假掌握**） | 短事务内 `FOR UPDATE` 行锁；**`i_new = max(1, i - 1)`**：`status = 'LEARNING'`（绝不跳 `MASTERED`）、`completed_review_rounds = i_new - 1`、`next_due_date = today + INTERVALS[i_new - 1]`（例：原第 4 轮 30 天首败重背 → `i_new = 3` → `today + 10d`，下次仍为第 3 轮）、清空 `first_failed_date` | `CONSOLIDATED_ROLLBACK`（附 `next_interval_days`） |
| **`LEARNING`（未到期 `next_due_date > today`）** | 自由练习（达标或未达标） | **保持 `status`、`completed_review_rounds`、`next_due_date`、`first_failed_date` 全部不变**（仅记录本次打卡与时长） | `FREE_PRACTICE_RECORDED` |
| **`MASTERED`** | 自由练习（达标或未达标） | **保持 `MASTERED` 不变**；仅当 **`task_groups.category = 'SPACED_REPETITION'`** 且本次未达标时，响应附 `can_restart_review: true`（`ONE_TIME` 恒为 `false`） | `MASTERED_FREE_PRACTICE` |
| **`MASTERED`** | 用户主动点击「重新加入复习」 | 校验 `task_groups.category = 'SPACED_REPETITION'`（`ONE_TIME` 返 `409 ONE_TIME_TASK_CANNOT_RESTART_REVIEW`）并 `FOR UPDATE` 锁行；置 `status = 'LEARNING'`、`completed_review_rounds = 0`、`next_due_date = today + 1d`、`first_failed_date = NULL` + 写审计日志 | `REVIEW_RESTARTED` |

> **AI 误判「人工通过」豁免规则**：当用户在第 `i >= 2` 轮首次 AI 批改返回 `< 85%`（已置 `first_failed_date = today`）后，直接对该条记录点击「人工通过（`manual-override`）」，若系统检索 `attempt_records` 确认**当日在此条之前不存在其他未被覆写的 `FAILED` 记录**，说明本次系 AI 误判而非真实遗忘，**不触发防假掌握回退**，按正常第 `i` 轮推进；若当日此前已存在真实未覆写失败后再次重练，则仍严格触发防假掌握回退。

### 4.3 队列生成、移至队尾与加练一组流程

```mermaid
flowchart TD
    REQ["GET /api/v1/study/today-queue"] --> DATE["取 today = getBeijingDate()"]
    DATE --> LOAD["读取 user_profiles(负荷上限)<br/>+ daily_study_stats(今日已完成/加练槽位)<br/>+ 有效 SUBSCRIBED 任务组"]
    LOAD --> CAP["计算今日剩余额度:<br/>remReview = max(0, reviewLimit + extraReview - doneReview)<br/>remNew = max(0, newLimit + extraNew - doneNew)"]

    CAP --> S1["分区① 到期复习抽取 (next_due_date <= today)<br/>1) 按 is_pinned DESC, pinned_at ASC,<br/>   next_due_date DESC(逾期从短到长),<br/>   sub.created_at ASC, sort_order ASC, id ASC 截断 remReview<br/>2) 窗口内重排: 未移队尾优先 → 当日移队尾(deferred_at ASC)"]

    CAP --> S2["分区② 今日新学抽取 (无记录或 UNSTARTED)<br/>1) 置顶组优先轮询 → 其余组按订阅顺序轮询抽取 remNew<br/>2) 窗口内重排: 未移队尾优先 → 当日移队尾(deferred_at ASC)"]

    S1 & S2 --> DENOM["计算动态分母:<br/>completed = planned_completed_count<br/>total = completed + len(S1) + len(S2)<br/>overflowReviews = max(0, totalDue - len(S1))"]
    DENOM --> RESP["返回今日待办列表 + 进度(completed/total) +<br/>can_extra_batch + 溢出温和提示"]
```

---

## 5. 核心机制与 API 契约 (Detailed Design & API Contracts)

### 5.1 REST API 端点总览（统一 `/api/v1` Bearer JWT 鉴权）

| 端点 | 方法 | 职责与核心规则 |
| :--- | :---: | :--- |
| `/api/v1/study/today-queue` | `GET` | 返回「首页」今日待办队列（`review_items[]`、`new_items[]`）、动态进度（`completed_count` / `total_count`）、`overflow_review_count`、`can_extra_batch`、`all_planned_cleared`、今日有效时长及首项快捷定位 |
| `/api/v1/study/tasks/:taskId` | `GET` | 「沉浸学习页」读取单题学习上下文：返回 camelCase 字段 `taskId / taskGroupId / taskGroupTitle / taskTitle / category / capabilityKey / stepId / stepOrder / promptText`（与 `today-queue` 实际响应风格一致）；访问控制与批改链路同源——仅任务组创建者本人或 `subscriptions.status = 'SUBSCRIBED'` 的学习者可读，否则 `403 FORBIDDEN`；`tasks.status ≠ 'ACTIVE'` 返回 `404 TASK_NOT_FOUND`；**严禁按 `task_groups.status` 过滤**（下架/归档组对老订阅者继续可学）；`promptText` 按 `payload.prompt → payload.reference_text → task.title` 派生，**只返回派生结果、不下发 `payload` 本体**（`vision_blanks` 的 `blanks / expected_answers` 等标准答案永不出现在学习者可见响应中）；一期取 `step_order` 最小的唯一步骤 |
| `/api/v1/study/tasks/:taskId/defer-tail` | `POST` | 「移至今日队尾」：懒 `UPSERT` `task_progress` 写入 `deferred_to_tail_date = today`、`deferred_at = NOW()`；仅调整今日分区内位置，绝不改变 `next_due_date`、绝不推迟到明日、绝不减少今日分母 |
| `/api/v1/study/queue/extra-batch` | `POST` | 「加练一组（`+5`）」：短事务锁 `daily_study_stats` 行，校验当前剩余队列为空且全库仍有未展示到期复习或未学新题；按「优先补剩余到期复习、不足再补新学」计算 `addReview + addNew <= 5`，按**超额抹平公式**更新槽位：`extra_review_slots = max(extra_review_slots, doneReview - reviewLimit) + addReview`（`extra_new_slots` 同理），确保即使自由练习曾超额完成仍精确追加 `addReview + addNew` 项（次日 00:00 自动归零） |
| `/api/v1/study/tasks/:taskId/restart-review` | `POST` | 对 `MASTERED` 任务在自由练习未达标后主动「重新加入复习」：校验归属订阅、当前为 `MASTERED` 且 **`task_groups.category = 'SPACED_REPETITION'`**（`ONE_TIME` 返回 `409 ONE_TIME_TASK_CANNOT_RESTART_REVIEW`），加 `FOR UPDATE` 行锁置 `LEARNING` + `next_due_date = today + 1d` 并写审计 |
| `/api/v1/study/heartbeat` | `POST` | 有效学习时长增量心跳（接收 `{ batch_id, study_date, delta_sec }`）：校验 `1 <= delta_sec <= 90`；`study_date` 允许 `today` 或次日全天内补报 `yesterday`（但 `yesterday` 事后补报单日总增量硬限 `≤ 180s`；更早日期返 `422 HEARTBEAT_STUDY_DATE_EXPIRED` 由前端主动丢弃）；按 `recent_heartbeat_batches`（近 20 批）幂等去重后原子累加 `effective_study_sec` 并重算 `heatmap_level` |
| `/api/v1/me/study-settings` | `PATCH` | 修改每日负荷上限（`daily_new_limit ∈ [1..30]`、`daily_review_limit ∈ [5..100]`）与模糊音开关；保存后写审计日志，下次拉取今日待办即刻按新上限重算未领取队列（不倒扣已完成） |

### 5.2 关键业务不变量与边界守卫
1. **计划项推进与自由练习计数协同**：
   - 当学习者从「任务库」发起自由练习（`practice_mode = 'FREE'`），若目标任务**恰好处于 `UNSTARTED` 或 `next_due_date <= today`**，达标后同样推进复习进度并同步使 `daily_study_stats.planned_completed_count` 与对应分区计数（`planned_new_completed_count` / `planned_review_completed_count`）`+1`，确保首页今日待办与任务库进度 100% 同步；
   - 若目标任务处于 `LEARNING` 且未到期（`next_due_date > today`），或已 `MASTERED`，自由练习仅写 `attempt_records`、`attempt_count + 1` 与有效时长，**不计入今日计划完成数、不修改 `next_due_date`**。
2. **`all_planned_cleared` 单调锁存与热力图 4 档实时计算**：
   - 每次在短事务②推进计划任务后，校验 `planned_completed_count >= 1` 且当日剩余队列长度 `=== 0`：一旦满足即锁存 `all_planned_cleared = TRUE`（当日后续新订阅任务组或点击「加练一组」均不回撤已点亮状态）；若当日原本无待办（`planned_completed_count === 0`），`all_planned_cleared` 恒为 `FALSE`；
   - `heatmap_level` 按统一确定性公式实时写入 `daily_study_stats`：
     - `effective_study_sec > 900`（`> 15` 分钟）→ `3`（深绿）
     - `effective_study_sec >= 360`（`6 ~ 15` 分钟）→ `2`（中绿）
     - `effective_study_sec >= 180`（`3 ~ 5` 分钟）**或** `all_planned_cleared === TRUE` → `1`（浅绿）
     - 其余 → `0`（未点亮）。
3. **心跳防刷、跨日补报与前端丢弃闭环**：
   - 单次心跳硬限 `1 <= delta_sec <= 90`（对齐前端 30s 周期 + 切后台残留）；当日单账号累计有效时长增设防御软上限（`<= 14,400` 秒即 4 小时/日，超限静默截断不报错），防脚本伪造心跳刷热力图；
   - **跨日补报唯一口径**：允许在次日全天内接受 `study_date = yesterday` 的合法离页补报，但 `yesterday` 事后补报单日总增量硬限 `≤ 180s`（最多补回 2 个未确认离页包，杜绝事后灌水复活断签）；早于昨日的陈旧包（`study_date < yesterday`）返回 `422 HEARTBEAT_STUDY_DATE_EXPIRED`，前端收到 `400 / 422` 不可重试错误时立即丢弃对应 `localStorage` 暂存包，杜绝死循环重试。
4. **队列查询两条 SQL 铁律（保护下架老学员与置顶优先级）**：
   - **严禁过滤 `task_groups.status = 'PUBLISHED'`**：`today-queue`、自由练习推进与重启复习**仅过滤 `subscriptions.status = 'SUBSCRIBED'` 与 `tasks.status = 'ACTIVE'`**，确保创作者主动下架（`TAKEDOWN`）或注销转只读归档（`ACCOUNT_DELETED`）的任务组对老订阅者继续正常推送与复习；
   - **新学轮询动态 `LATERAL LIMIT = remNew`**：每组提取未学活跃题的 `LATERAL LIMIT` 必须动态设为 `remNew`（而非固定小常数），确保置顶组（最多 2 组）完全优先抽满后再对非置顶组按订阅序轮询，同时配合 `(account_id, task_id)` 唯一索引规避全表扫描。
5. **移至队尾的自然过期与边界**：
   - `deferred_to_tail_date` 存北京时间 `DATE`；队列查询仅当 `deferred_to_tail_date = today` 时生效，跨日零点自动失效（零定时清理任务）；
   - 当某道题被移至队尾后若当天完成推进，同步清空 `deferred_to_tail_date = NULL`、`deferred_at = NULL`。
6. **学习页单题上下文读取边界（`GET /study/tasks/:taskId`）**：
   - 访问控制与 `loadGradingStepContext` 完全同源：创建者本人或 `SUBSCRIBED` 学习者；未订阅、已退订与跨账号请求一律 `403 FORBIDDEN`，除任务是否存在外不泄露任何内容；
   - **严禁过滤 `task_groups.status = 'PUBLISHED'`**（与队列查询同一铁律）；但 `tasks.status ≠ 'ACTIVE'`（创作者热删单题）必须 `404`，防止学习者通过直链练习已移除单题；
   - **答案不外泄**：响应仅含派生后的 `promptText`，禁止下发 `payload` 本体；`vision_blanks` 的 `blanks / expected_answers` 等标准答案字段永不出现在学习者可见响应中。

---

## 6. 风险、监控与回滚方案 (Risks, Observability & Rollback)

| 风险 | 影响 | 概率 | 缓解措施 |
| :--- | :---: | :---: | :--- |
| 排序写成 `next_due_date ASC` 导致断学回归用户被陈年积压劝退 | 高 | 中 | 明确 SQL 索引与排序键为 `next_due_date DESC`（逾期天数升序），单测强制覆盖「昨日逾期排在 10 天前逾期之前」。 |
| 并发两次点击「加练一组」瞬间叠加 +10 题 | 中 | 低 | `extra-batch` 端点在短事务内锁 `daily_study_stats` 行并校验当前 `remaining_queue === 0`（第二次并发请求见剩余队列 `> 0` 直接幂等返回当前队列）。 |
| 多组订阅（如 20 组 × 300 题 = 6,000 题）拉取今日待办查询变慢或误过滤下架组 | 中 | 中 | `task_progress` 建 `(account_id, status, next_due_date)` 复合索引；新学轮询每组采用动态 `LATERAL LIMIT = remNew`；强制写死 SQL 仅过滤 `subscriptions.status = 'SUBSCRIBED'` 与 `tasks.status = 'ACTIVE'`、严禁过滤 `task_groups.status = 'PUBLISHED'`。 |
| 创作者热删单题导致学习者已进行的 `task_progress` 残留 | 低 | 中 | 今日待办与掌握统计查询强制 `JOIN vipaa.tasks` 并过滤 `tasks.status = 'ACTIVE'`，已移除单题自动不再推送。 |
| 跨午夜 `23:59` 发起批改、`00:01` 返回落库导致日期归属错乱 | 中 | 低 | 统一以**短事务②落库时刻的 `getBeijingDate()`** 为准计算 `next_due_date`、`study_date` 与配额归日，保证单笔提交内所有表日期 100% 一致。 |

- **监控指标（`@topeetop/telemetry-core`）**：`today-queue` P95 查询延迟、每日待办清零率、「加练一组」使用率、「移至今日队尾」触发率、防假掌握回退触发占比、心跳幂等命中率与异常截断数。
- **回滚策略**：M2 逻辑完全封装于 `vipaa-core` 与 `vipaa-backend`，不破坏 `tdd_00` 表结构，异常时可一键回切前一稳定后端镜像；热力图与进度均可由底层 `attempt_records` 审计追溯。

---

## 7. 测试策略与实施计划 (Testing & Implementation Plan)

### 7.1 测试策略
- **单元测试（`vipaa-core`，Jest + DI `mockDb`，100% 分支覆盖核心引擎）**：
  - 间隔重复全路径矩阵：`一次性` 一次掌握；`多次记忆类` `K = 1, 3, 5` 全轮次 `1/3/10/30/60` 精确日期校验；
  - 防假掌握专项：第 1 轮首败重背正常推进、第 2/3/4/5 轮首败重背按 `i_new = max(1, i - 1)` 回退且绝不跳 `MASTERED`；对首败直接点「人工通过」豁免回退 vs 首败未覆写后二次重练点「人工通过」仍触发回退；
  - 队列引擎专项：最多 2 组置顶优先（含 `daily_new_limit = 30` 置顶组不被截断）、下架/注销归档组老订阅者照常推送、逾期从短到长（`next_due_date DESC`）、多组新学轮询均衡、调低上限分母不倒挂、移至队尾不挤入明日溢出区、跨日队尾自动过期、**自由练习超额后点「加练一组」仍精确追加 5 题**与并发防重；
  - 自由练习与守卫专项：三态分流（未学/到期推进、未到期不变到期日且不写 `first_failed_date`、已掌握不变态且仅 `SPACED_REPETITION` 可重启、`ONE_TIME` 重启返 `409`）；
  - 心跳引擎专项：滑动窗重复 `batch_id` 仅累加 1 次、单批 `>90s` 拦截、次日补报 `yesterday` 总增量 `≤180s` 封顶、更早日期返 `422`、原本无待办 `all_planned_cleared` 恒为 `FALSE`、清零后新订阅单调锁存 `TRUE`、4 档 `heatmap_level` 边界（`179s / 180s / 360s / 901s`）。
- **集成测试（`vipaa-backend`）**：全链路联调 `today-queue → submit attempt → advance → today-queue → extra-batch`，验证短事务②内批改、进度、热力图原子一致。

### 7.2 分阶段实施计划
1. **Phase 1（核心状态机与队列引擎 · 2.5d）**：在 `vipaa-core` 实现 `TaskProgressService`、`StudyQueueService`（含 `LATERAL` 高效轮询查询）与 `StudyHeartbeatService`，完成高覆盖率单测。
2. **Phase 2（API 路由与 L3 编排器挂接 · 1.5d）**：在 `vipaa-backend` 暴露 M2 全部 7 个 REST 端点（含 `GET /study/tasks/:taskId` 单题上下文），与 `GradingOrchestratorService` 短事务②完成原子对接。
3. **Phase 3（「首页」待办与学习设置前端联调 · 2.5d）**：基于 `tdd_01` 外壳实现首页摘要卡、今日待办分区卡片、移至队尾、加练一组祝贺卡、学习设置页与 30s 心跳补报联调；通过 `audit:ui`。

---

## 8. 安全设计强制检查清单 (Security Checklist — 对齐 `TDD_STANDARDS.md §3`)

- [x] **1. 防越权 (IDOR)**：队列查询、单题上下文读取、移至队尾、加练一组、重启复习、心跳与学习设置全部强制绑定 JWT `account_id` 过滤，并校验目标 `task_id` 归属当前账号的有效订阅组，杜绝跨账号推进或窥探他人进度。
- [x] **2. OpenAPI 安全**：一期不开放外部 OpenAPI；全部接口经 `/api/v1` Bearer JWT 鉴权与 Zod 入参校验。
- [x] **3. AI 成本熔断**：「加练一组」仅释放待办队列配额，实际 AI 批改仍受 `tdd_00` 单账号每日配额（语音 5 分钟 / 拍图 12 张）与全站每日成本熔断（`¥50/日`）双重硬约束，超限无缝降级「对照原文自查」。
- [x] **4. 媒体隐私**：M2 调度与进度表零存储媒体文件或明文签名 URL，学习页按需走 `tdd_00` / `tdd_m1` 鉴权签发短期 GET URL。
- [x] **5. 日志脱敏**：统一经 `@topeetop/telemetry-core` 输出结构化遥测，不包含手机号明文、Token 或个人隐私正文；负荷设置变更与重启复习审计记录写入前端不可见的 `vipaa.compliance_audit_logs`。
- [x] **6. 数据一致性**：进度推进、防假掌握判定与 `daily_study_stats` 更新在 `GradingOrchestratorService` 短事务②内对 `task_progress` 加 `FOR UPDATE` 行锁与打卡落库原子提交；`extra-batch` 锁行防并发双加并抹平自由练习超额量；心跳通过 `recent_heartbeat_batches` 滑动窗实现幂等累加与次日 `≤180s` 有界补报，全局统一 `Asia/Shanghai` 自然日口径。
