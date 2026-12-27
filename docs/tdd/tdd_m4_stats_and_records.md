/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

# TDD-M4 — 学习热力图、连续打卡、记录回看与去重错题 (`Stats & Records`)

| 字段 | 说明 |
| :--- | :--- |
| **层级与定位** | Layer 2 — 核心业务域 TDD（1:1 映射 M4 PRD，纯只读统计聚合与历史回看域） |
| **覆盖模块 / PRD** | [m4_stats_and_records.md](../prd/m4_stats_and_records.md) |
| **依赖底座 TDD** | [tdd_00_platform_and_schema.md](./tdd_00_platform_and_schema.md)（Schema 与私有媒体服务） · [tdd_01_frontend_pwa_shell.md](./tdd_01_frontend_pwa_shell.md)（二级页外壳与双语/UTC+8 渲染） · [tdd_m2_review_queue_and_study.md](./tdd_m2_review_queue_and_study.md)（有效时长与热力值写入） |
| **关联架构规范** | [TDD_STANDARDS.md](../TDD_STANDARDS.md) · [DESIGN.md §3](../../DESIGN.md) · [CODING_STANDARDS.md](../CODING_STANDARDS.md) |
| **文档状态** | 已通过 Red-Team 复审 · 封板待实施 (Approved) |
| **创建与更新日期** | 2026-12-27（初稿并经 Red-Team 复审修订：修正 `MISTAKES_DEDUPED` 过滤公式避免 `MANUAL_PASSED` 锁死在错题列表、区分 `?days=14` 轻量首页聚合模式、90 天窗口按北京时间零点对齐、锁死 M4 详情抽屉严格只读与 `media_status = 'NONE'` 零行边界） |

---

## 1. 背景与上下文 (Context)

M4 是 Vipaa 的个人学习反馈与复盘中心，全部内容严格隔离于当前登录账号本人可见（纯 UGC 架构下不做家长督学视图，亦绝不向创作者暴露学习者明细）。核心包括两大高频入口：首页摘要卡中的「近 14 天迷你热力条 + 连续打卡天数」，以及隐藏底栏的「学习记录」二级页（顶部概览指标、近 100 天学习热力图、按日/按状态筛选的历史时间轴、90 天按任务去重的「错题回顾」与单条记录详情抽屉）。

本 TDD 完全复用 [tdd_00_platform_and_schema.md](./tdd_00_platform_and_schema.md) 已封板的既有表（**零新增表**，纯只读聚合视图与按需签名服务），重点解决热力图与连续打卡 100% 口径统一、90 天去重错题的高效索引查询、按需媒体签名与过期提示、以及已移除旧题与已移出任务组的防死链兼容。

---

## 2. 问题定义与设计原则 (Problem Statement & Motivation)

| 统计与查询难点 | 不解决的后果 | 本方案设计策略 |
| :--- | :--- | :--- |
| **连续打卡与热力图口径分裂** | 当日早上尚未学习时误把昨天延续的 14 天 Streak 显示为 `0`；或原本无待办却被算作打卡点亮 | Streak 计算与 `daily_study_stats.heatmap_level >= 1` 100% 同源；当日尚未点亮时以 `today - 1` 为锚点回溯延续（不误归零），突破 100 天上限精确计数 |
| **「错题回顾」全表扫 JSONB 性能塌陷** | 90 分达标但含 1 个错字仍属错题，若靠实时解析 `ai_raw_result JSONB` 筛选将拖垮数据库 | 直接复用 `tdd_00` `attempt_records.has_mistakes` 结构化列 + `(account_id, task_id, created_at DESC)` 索引配合 `DISTINCT ON (task_id)`，毫秒级去重 |
| **按北京时间日期筛选失效索引** | SQL 写成 `DATE(created_at AT TIME ZONE 'Asia/Shanghai') = $date` 会使 B-Tree 索引失效退化全表扫 | 服务层将北京时间 `YYYY-MM-DD` 换算为精确 UTC 半开区间 `[startUtc, endUtc)`，100% 命中 `(account_id, created_at DESC)` 索引 |
| **列表页批量签发 S3 URL 造成性能与隐私浪费** | 每页 20 条记录最多含 60 张图，列表加载就签 60 个短期 URL 既慢又暴露未查看的媒体链接 | **列表零签名，详情按需签**：仅在用户点开单条记录详情抽屉时，为未清理且未过期的 `attempt_media` 签发 180 秒短期 GET URL |
| **创作者删题或用户移出任务组产生重练死链** | 点击历史错题「立即重练」跳入已删题或已退订组触发 `404/403` 报错 | 实时关联 `tasks.status` 与 `subscriptions.status`，精确输出 `is_task_removed`（展示 `原题已移除` 禁用重练）与 `is_group_unsubscribed`（温和引导恢复学习） |

---

## 3. 范围定义 (Scope)

### 3.1 本期交付范围 (`In Scope — Phase 1 MVP`)
- **学习概览与热力图聚合 (`StudyStatsService`)**：首页近 14 天迷你热力条 + 今日点亮进度提示；「学习记录」顶部 4 项概览指标（连续打卡天数、累计有效时长、总打卡数、近 30 天平均准确率——排除 `SELF_CHECKED`）与近 100 天 4 档热力图。
- **打卡时间轴与 90 天去重「错题回顾」(`StudyRecordQueryService`)**：每页 `20` 条分页加载，支持热力图日期筛选 + 状态胶囊（`全部` / `未达标或有错字` / `人工通过` / `自查打卡`）；从首页「错题回顾」进入默认激活近 90 天按任务去重待攻克列表（攻克全对达标自动移出，历史「全部」仍可回看）。
- **单条记录详情抽屉与媒体按需签发**：展示原始只读 `ai_score`、`ai_raw_result` 纠错与书写评级、固定 `task_content_snapshot`、底部一行只读消耗明细（`audio_duration_sec / photo_count / quota_source`）、按需 180s 私有媒体 GET URL 及超期自动清理温和提示。

### 3.2 本期范围外 (`Out of Scope — Phase 1`)
- 二期独立错题本专项突击队列（连续多次达标移出规则）。
- 二期打卡战报图片生成分享与多通道定时复习提醒（浏览器 Web Push / 邮件 / Webhook）。
- 二期独立「AI 消耗明细流水页」与管理员发放额外配额流水查询。

---

## 4. 领域服务分层与核心查询机制 (Architecture & Query Design)

### 4.1 领域服务与 `tdd_00` 只读表边界（零新表、零写操作）

| 领域服务 (`vipaa-core`) | 职责边界 | 只读访问的 `tdd_00` 表（经对应 Mapper） |
| :--- | :--- | :--- |
| **`StudyStatsService`** | 近 14/100 天热力图零填充补齐、Streak 连续天数回溯、今日点亮剩余秒数、累计时长/总打卡/近 30 天平均准确率聚合 | `daily_study_stats`、`attempt_records` |
| **`StudyRecordQueryService`** | 历史时间轴分页筛选、近 90 天按任务去重待攻克错题查询、单条详情抽屉组装、媒体过期判定与 180s 按需签名、删题/退订防死链状态判定 | `attempt_records`、`attempt_media`、`tasks`、`task_groups`、`subscriptions` |

### 4.2 关键统计算法精确定义

```mermaid
flowchart LR
    subgraph Streak["连续打卡 Streak 算法 (100% 对齐热力图点亮门槛)"]
        S0["取 today = getBeijingDate()"] --> S1{"today.heatmap_level >= 1?"}
        S1 -- 是 --> A1["锚点 anchor = today"]
        S1 -- 否 --> S2{"(today - 1d).heatmap_level >= 1?"}
        S2 -- 是 --> A2["锚点 anchor = today - 1d<br/>(今日尚待点亮，不误归零)"]
        S2 -- 否 --> Z["current_streak_days = 0"]
        A1 & A2 --> WALK["按 study_date DESC 沿索引连续回溯<br/>逐日递减 1 天统计连续 heatmap_level >= 1 天数<br/>(不截断于 100 天)"]
    end
```

1. **近 100 天热力图补齐与今日提示**：
   - 查询 `vipaa.daily_study_stats` 中 `account_id = :acc AND study_date BETWEEN (today - 99d) AND today`；
   - 缺失日期由服务层按北京时间日历连续补齐为 `{ date, effective_study_sec: 0, attempt_count: 0, all_planned_cleared: false, heatmap_level: 0 }`，确保前端稳定拿到严格 `100` 格（首页摘要卡切片取末尾 `14` 格）；
   - 输出 `today_remaining_sec_to_light = (today.heatmap_level >= 1 ? 0 : max(0, 180 - today.effective_study_sec))`，前端据此在当日已学且未满 3 分钟时展示“再学 X 分钟（或清空今日待办）即可点亮今日热力图”。
2. **近 30 天平均准确率（严格排除自查打卡）**：
   - 时间窗取北京时间 `[today - 29d 00:00:00+08:00, today + 1d 00:00:00+08:00)` 对应的 UTC 半开区间；
   - 聚合条件：`account_id = :acc AND ai_score IS NOT NULL AND status != 'SELF_CHECKED'`；有记录则四舍五入取整型百分比（`0 ~ 100`），无记录返回 `null`（前端渲染 `--`）。
3. **近 90 天按任务去重「错题回顾」（攻克即移出）**：
   - 时间窗严格按北京时间零点换算 UTC 半开区间 `[today - 89d 00:00:00+08:00, today + 1d 00:00:00+08:00)`（与近 30 天准确率口径 100% 统一，杜绝盘中按分钟抖动）；
   - 基于索引 `(account_id, task_id, created_at DESC)`，用 `DISTINCT ON (task_id)` 取每道任务**时间最新的一条记录**（`ORDER BY task_id, created_at DESC, id DESC`）；
   - 外层精确过滤：**`latest.status = 'FAILED' OR (latest.status = 'PASSED' AND latest.has_mistakes = TRUE)`**，再按 `latest.created_at DESC, latest.id DESC` 分页输出（每页 `20` 条）；
   - **攻克即移出闭环**：只要学生对该任务重练取得全对达标（`status = 'PASSED'` 且 `has_mistakes = FALSE`），或因 AI 误判点击「人工通过」（`status = 'MANUAL_PASSED'`，同时 `has_mistakes` 永久保持原始只读不变），或完成自查（`status = 'SELF_CHECKED'`），该最新记录即不再命中外层条件，自动从「错题回顾」移出，同时在「全部」时间轴中历史记录 100% 保留。
4. **单条详情抽屉、只读边界、消耗明细与防死链判定**：
   - **严格只读禁写铁律**：M4 记录详情抽屉**严禁暴露「人工通过（`manual-override`）」等写操作入口**（即使复用 M3 纠错 Diff 展示组件也必须以 `readonly = true` 隐藏覆写按钮，防止历史旧记录反向污染 M2 当前复习进度；服务端 `tdd_00` 亦强制限制 `manual-override` 仅允许针对该任务当日最新失败记录）；
   - 关联 `vipaa.tasks` 与 `vipaa.subscriptions` 计算：
     - `is_task_removed = (task.status !== 'ACTIVE')`（已移除时前端展弱化标签 `原题已移除` 并禁用「立即重练」）；
     - `is_group_unsubscribed = (subscription.status !== 'SUBSCRIBED')`（已移出时前端引导先去任务库恢复学习，避免点击重练撞 `403`）；
   - **媒体留存按需签名**：查询 `vipaa.attempt_media WHERE attempt_id = :id AND account_id = :acc AND binding_status = 'BOUND' ORDER BY sort_order ASC`；若结果集为 **0 行**（如 `SELF_CHECKED`），明确返回 **`media_status = 'NONE'`** 与 `media_urls: []`；若任意行 `cleaned_at IS NOT NULL OR expires_at <= NOW()`，返回 `media_status = 'EXPIRED'` 与空列表（前端展温和清理提示）；仅当存在未过期 `BOUND` 行时返回 `media_status = 'AVAILABLE'` 并按需调用 `MediaService` 签发 180 秒短期 GET URL；
   - **消耗明细结构化字段**：返回 `consumption: { audio_duration_sec, photo_count, quota_source }`，前端 `vue-i18n` 在抽屉底部渲染一行只读小字（如 `本次消耗：语音 1 分 20 秒（当日免费配额）`），遵循 `vipaa-core` 零中文铁律。

---

## 5. REST API 契约设计 (API Contracts)

> 统一 `/api/v1` Bearer JWT 鉴权；全部路径强绑定当前登录账号 `account_id`，严禁接受外部传入 `account_id / student_id` 查询参数（物理防 IDOR）。

| 端点 | 方法 | 职责与核心参数/响应要点 |
| :--- | :---: | :--- |
| `/api/v1/stats/overview` | `GET` | 聚合热力图与概览指标（支持 `?days=14\|100`）：**`days=14`（轻量首页模式）** 跳过全历史 `SUM` 与 30 天 `AVG`，仅返回 `current_streak_days`、`today_effective_study_sec`、`today_remaining_sec_to_light` 与 14 天热力条保护首页 QPS；**`days=100`（学习记录页完整模式）** 额外聚合返回 `total_effective_study_sec`、`total_attempt_count`、`avg_accuracy_30d`（可 `null`）与 100 天热力图 |
| `/api/v1/records` | `GET` | 打卡历史时间轴与错题回顾统一分页查询：`?filter=ALL\|MISTAKES_DEDUPED\|FAILED_OR_MISTAKES\|MANUAL_PASSED\|SELF_CHECKED`、`&date=YYYY-MM-DD`（可选北京时间单日，转 UTC 半开区间）、`&cursor=...`（基于 `(created_at, id)` 游标分页，固定 `limit = 20`）；返回卡片摘要（标题取自 `task_content_snapshot`、所属组名、模式、得分、状态、`has_mistakes`、`is_task_removed`、`is_group_unsubscribed`、`created_at`），**不签发 S3 URL** |
| `/api/v1/records/:attemptId` | `GET` | 单条记录详情抽屉：强校验 `attempt_records.account_id === current_account_id`；返回完整只读 `ai_score`、`ai_passed`、`ai_raw_result`（逐字/逐空 Diff 与书写评级）、`task_content_snapshot`、`manual_override` 信息、`consumption` 消耗明细、`media_status`（`AVAILABLE \| EXPIRED \| NONE`）与按需签发的 180s `media_urls[]` |

### 示例响应契约（`GET /api/v1/records/:attemptId` 摘要结构）

```json
{
  "attempt_id": "att_9x2k7m4p1q",
  "task_id": "tsk_3a8f2c1b9e",
  "task_group_title": "七年级上册古诗文必背",
  "capability_key": "voice_recite",
  "practice_mode": "PLANNED",
  "status": "MANUAL_PASSED",
  "ai_score": 78,
  "ai_passed": false,
  "has_mistakes": true,
  "manual_override": true,
  "manual_override_reason": "ASR_MISRECOGNITION",
  "is_task_removed": false,
  "is_group_unsubscribed": false,
  "consumption": {
    "audio_duration_sec": 80,
    "photo_count": null,
    "quota_source": "DAILY_FREE"
  },
  "media_status": "AVAILABLE",
  "media_urls": [
    { "media_type": "AUDIO", "sort_order": 1, "url": "https://private-bucket/...?X-Amz-Expires=180" }
  ],
  "task_content_snapshot": { "title": "观沧海", "reference_text": "东临碣石，以观沧海..." },
  "ai_raw_result": { "diff": [] },
  "created_at": "2026-12-27T08:15:30.000Z"
}
```

---

## 6. 风险、监控与回滚方案 (Risks, Observability & Rollback)

| 风险 | 影响 | 概率 | 缓解措施 |
| :--- | :---: | :---: | :--- |
| 重度学习者连续打卡超过 100 天，Streak 被 100 天热力图窗口错误截断 | 中 | 中 | Streak 查询与 100 天热力图查询解耦：Streak 沿 `(account_id, study_date DESC)` 索引独立回溯连续 `heatmap_level >= 1` 天数（单次最多拉取 400 行并按需分页续扫），确保百日以上连签 100% 精确。 |
| 历史记录累计达数千条后 `OFFSET` 深分页变慢或插入新记录导致翻页重复 | 中 | 中 | 时间轴强制使用 `(created_at, id)` 游标分页（Keyset Pagination），每页固定 `20` 条，恒定走 `(account_id, created_at DESC)` 索引。 |
| `MISTAKES_DEDUPED` 同时叠加热力图单日筛选造成语义混淆 | 低 | 中 | 明确前端交互契约：选中热力图某一天时，状态胶囊「未达标 / 有错字」切换为按日筛选 `FAILED_OR_MISTAKES`（展示当日全部未达标/有错字记录）；点击「清除日期筛选」或从首页「错题回顾」进入则激活近 90 天按任务去重 `MISTAKES_DEDUPED`。 |
| 某条记录在详情抽屉刚打开超过 180 秒后用户再次点击播放/放大报 S3 签名过期 | 低 | 中 | 前端捕获音频/图片加载 `403` 时静默重新请求 1 次 `GET /api/v1/records/:attemptId` 刷新短期签名（最多重试 1 次），不打断阅读体验。 |

- **监控指标（`@topeetop/telemetry-core`）**：`/stats/overview`、`/records`（分 `ALL` 与 `MISTAKES_DEDUPED`）及 `/records/:attemptId` P95 查询延迟、90 天去重错题攻克移出率、详情抽屉媒体过期提示占比。
- **回滚策略**：本模块为 100% 只读查询服务，无表结构变更与数据副作用，异常时可直接回切后端稳定镜像零风险恢复。

---

## 7. 测试策略与实施计划 (Testing & Implementation Plan)

### 7.1 测试策略
- **单元测试（`vipaa-core`，Jest + DI `mockDb`）**：
  - Streak 边界矩阵：今日已亮（延续 +1）、今日未亮但昨日已亮（保持昨日 Streak 不归零）、昨日也未亮（归零）、连续 120 天不被 100 天窗口截断、跨年跨闰月（`2024-02-29` / `2026-12-31 → 2027-01-01`）精确衔接；
  - 30 天平均准确率排除 `SELF_CHECKED` 验证与无记录返回 `null` 验证；
  - 90 天去重错题矩阵：同一题先错后全对达标（自动移出）、先错后 90 分仍有 1 错字（继续保留）、**先错后人工通过（`status='MANUAL_PASSED', has_mistakes=true` 自动移出且不改 `has_mistakes`）**、超过 90 个北京时间自然日自动退出待攻克但「全部」仍可回看；
  - 详情抽屉：`is_task_removed` / `is_group_unsubscribed` 标志、`SELF_CHECKED` 零媒体精确返 `media_status = 'NONE'`、`cleaned_at` / `expires_at` 过期返 `EXPIRED` 不签 URL、`days=14` 跳过全历史聚合查询、北京时间单日转 UTC 半开区间边界（`2026-12-27` 精确对应 `2026-12-26T16:00:00Z ~ 2026-12-27T16:00:00Z`）。
- **集成与安全测试（`vipaa-backend`）**：
  - IDOR 越权测试：账号 B 访问账号 A 的 `GET /api/v1/records/:attemptId` 必须返回 `404 / 403` 且绝不签发任何 S3 URL；任务组创作者无任何端点可查他人打卡记录。

### 7.2 分阶段实施计划
1. **Phase 1（`vipaa-core` 统计与查询服务 · 2d）**：实现 `StudyStatsService` 与 `StudyRecordQueryService` 及全分支单测（含 `EXPLAIN` 验证去重错题与游标分页索引命中）。
2. **Phase 2（`vipaa-backend` 3 个只读端点 · 1d）**：接入 `/stats/overview`、`/records`、`/records/:attemptId` 路由与 Zod 契约校验及 IDOR 集成测试。
3. **Phase 3（前端「学习记录」二级页与抽屉联调 · 2.5d）**：实现 14 天迷你热力条、100 天热力图（对齐 `DESIGN.md §3` 4 档色值）、筛选胶囊、20 条游标加载时间轴、记录详情抽屉（含一行消耗明细、原声/原图回放、过期提示与 `原题已移除` 兼容）；通过 `audit:ui`。

---

## 8. 安全设计强制检查清单 (Security Checklist — 对齐 `TDD_STANDARDS.md §3`)

- [x] **1. 防越权 (IDOR)**：全部 3 个只读端点严格以 JWT 解析的 `account_id` 为唯一数据隔离条件，严禁透传第三方用户 ID；单条详情强校验 `attempt_records.account_id === current_account_id`，任务组创作者及其他账号零权限查阅。
- [x] **2. OpenAPI 安全**：一期仅开放用户态 `/api/v1/*` JWT 接口，不开放 `/openapi/v1/*`。
- [x] **3. AI 成本熔断**：本模块为纯只读统计与回看域，零 AI 模型调用；详情抽屉展示的只读消耗明细（语音秒数 / 拍图张数 / 配额来源）直接增强学习者对每日配额的透明度。
- [x] **4. 媒体隐私**：列表接口严禁提前签发媒体 URL；仅在详情抽屉核验归属与留存期后按需签发 180 秒私有桶 GET URL，严禁公开桶直链或匿名分享传播。
- [x] **5. 日志脱敏**：统一经 `@topeetop/telemetry-core` 输出结构化指标，严禁在日志中打印预签名 URL 查询参数、原声/原图内容或用户个人隐私明文。
- [x] **6. 数据一致性**：本模块零写操作，直接消费 `tdd_00` / `tdd_m2` 原子落库的不可篡改 `attempt_records`（含 `task_content_snapshot`）与 `daily_study_stats`，保证统计口径、热力图与 Streak 100% 同源一致，且创作者删题或用户退订均不破坏历史回看。
