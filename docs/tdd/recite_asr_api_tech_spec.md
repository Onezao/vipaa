/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

# TDD — 语音背诵校验能力（`voice_recite`）技术方案

| 字段 | 说明 |
| :--- | :--- |
| **能力标识 (`capability_key`)** | `voice_recite`（内置能力注册表核心能力之一） |
| **所属模块** | M3：AI 多模态批改、人工通过与配额降级（联动 M1 / M2 / M4） |
| **关联 PRD** | [m3_ai_grading_and_override.md](../prd/m3_ai_grading_and_override.md) · [m2_review_queue_and_study.md](../prd/m2_review_queue_and_study.md) · [m1_content_and_distribution.md](../prd/m1_content_and_distribution.md) · [m4_stats_and_records.md](../prd/m4_stats_and_records.md) |
| **关联架构规范** | [TDD_STANDARDS.md](../TDD_STANDARDS.md) · [CODING_STANDARDS.md](../CODING_STANDARDS.md) · [BUSINESS_RULES.md](../BUSINESS_RULES.md) |
| **文档状态** | 已通过 Red-Team 复审 · 封板待实施 (Approved) |
| **创建与更新日期** | 2026-12-20（初稿） · 2026-12-27（按纯 UGC 封板 PRD、能力注册表、预签名直传与零中文错误码全面对齐重构） |

---

## 1. 背景与上下文 (Context)

Vipaa 面向 10 岁以上学习者提供「古诗文诵读」与「英语诵读」两大语音背诵能力，并作为 **内置能力注册表（Built-in Capability Registry）** 中的 `voice_recite` 能力运行（遵循 [TDD_STANDARDS.md §2.6](../TDD_STANDARDS.md)）。

本技术方案定义从**端侧录音与 Web Audio 静音前置拦截 → 私有对象存储预签名直传 → 后端防脑补 ASR 转写 → 中文拼音级 / 英文单词级对齐判分 → 每日配额与消耗明细落库 → 同事务驱动 M2 复习进度推进 → 人工通过 / 配额降级自查**的完整架构契约与数据模型。

---

## 2. 问题定义与设计原则 (Problem Statement & Motivation)

| 核心痛点 | 具体表现 | 架构应对策略 |
| :--- | :--- | :--- |
| **ASR 过度脑补（漏判）** | 若向大模型 ASR 传入标准原文上下文，模型会把背错的词强行修正为原文（如把“家乡”脑补成“故乡”），造成假通过。 | **红线：严禁向 ASR 传入标准原文上下文**；ASR 仅做纯粹听音转写，全部容错逻辑由 `vipaa-core` 确定性引擎控制。 |
| **古诗文同音字与古音误杀** | ASR 常将古文生僻字转写为现代同音字（如“山肴野蔌”→“山腰野素”），且多音字按现代汉语注音易出错（如“一骑 jì 红尘”）。 | 放弃纯汉字比对，采用**无声调拼音级序列对齐（Diff）** + **内置古诗文多音字词典与任务级多音字覆写表**。 |
| **英语口语缩略与同音词误杀** | 英语朗读中 `I'm` 与 `I am`、`there` 与 `their` 发音等价，机械字符串比对误杀率高。 | 引入**英语单词级对齐引擎**（忽略大小写/标点 + 缩略等价归一化 + 英语同音词发音容错）。 |
| **卡顿重读与地方口音** | 学习者易出现语气词（“呃、嗯”）、卡壳重读，或平翘舌/前后鼻音等地方口音。 | 口语填充词清洗 + **局部滑动窗口去重** + 账号级**模糊音开关**（默认关闭）+ 边界区间（`60%–85%`）可选轻量 LLM 语义复核。 |
| **客户端篡改与音频阻塞风险** | 若允许前端直传标准原文，可伪造原文骗取 100% 进度；若 10MB 音频走 API 内存直传，易阻塞 Fastify 进程且丢证据。 | 后端强制按 `account_id + task_id` 查库取原文；音频经**预签名 URL 直传私有对象存储**，天然落盘留存 90/180 天不可篡改证据。 |

---

## 3. 范围定义 (Scope)

### 3.1 本期交付范围 (`In Scope — Phase 1 MVP`)
- 注册 `voice_recite` 为内置能力（实现统一 `CapabilityHandler` 契约，兼容单步 `steps[0]` 模型）。
- 端侧前置校验：时长 `2 秒 ~ 5 分钟`、体积 `≤ 10 MB`、浏览器原生 **Web Audio API** RMS 静音前置拦截（零 WASM 依赖）。
- 私有对象存储预签名上传（`POST /api/v1/media/presign-upload`）与 90 / 180 天分级生命周期留存。
- 核心批改接口 `POST /api/v1/recite/check`：接入 `qwen-audio-3.0-asr-flash`、古诗文拼音对齐 + 英语单词对齐（含阿拉伯数字归一化与精确计分公式）、按账号每日 `5 分钟` 配额（UTC+8 重置，以百炼响应 `usage.seconds` 为扣减唯一权威值，发起前 `>0s` 允许完成本次提交）、单账号在途并发锁（`max_in_flight = 1`）、全站成本熔断校验、不可篡改打卡记录（含 `media_key` 单次绑定防重放）与消耗明细落库、同事务驱动 M2 进度推进（含防假掌握 `i_new = max(1, i - 1)` 回退标志）。
- 配套防挫败与降级接口：`POST /api/v1/attempts/:attemptId/manual-override`（仅 `20% <= score < 85%` 开放，保留原证据）与 `POST /api/v1/attempts/self-check`（配额耗尽 / 熔断 / 同题当日连续 2 次 `< 20%` 脱困）。
- **预览沙盒边界**：创作者预览沙盒（M1 §4.1.5）仅在前端播放示范音与模拟交互，**不调用真实付费 ASR 接口**（彻底杜绝纯 UGC 模式下借预览草稿免费白嫖 ASR 配额）。

### 3.2 本期范围外 (`Out of Scope — Phase 1`)
- 流式边背边判（逐字实时跳色）与英语专业音素/韵律打分。
- 语文/英语逐句跟读播放器（TTS 拆句歌词高亮 + 按原声时长自动暂停，归属 [TODO.md](../TODO.md) Phase 2A）。
- 管理员人工增减额外语音分钟数余额（归属 Phase 2C，本期数据结构仅预留 `quota_source = 'EXTRA_QUOTA'` 枚举位）。
- 后端 `ffmpeg` 音频转码（由 `qwen-audio-3.0-asr-flash` 原生多格式支持规避）。

---

## 4. 技术选型与成本基线 (Model & Cost Baseline)

| 项目 | 选型与规格 | 说明 |
| :--- | :--- | :--- |
| **ASR 模型** | 阿里云百炼 **`qwen-audio-3.0-asr-flash`** | 同步 HTTP API；优先 **`m4a`（`audio/mp4`）** 以兼容 iOS Safari / PWA（**禁用 `webm`**），亦支持 `ogg / wav / mp3 / aac`，**后端免 `ffmpeg` 转码**；单次最长 5 分钟、官方上限 2GB（业务限制 `≤ 10 MB`）。 |
| **ASR 成本估算** | **`0.00022 元 / 秒`**（约 `0.792 元 / 小时`） | 单次 15–30 秒背诵约 `0.0033–0.0066 元`；单账号每日 5 分钟用满约 `0.066 元/天`（`1.98 元/月`）。 |
| **边界语义复核（可选）** | 轻量文本 LLM（仅 `60% <= score < 85%` 且 `insert` 占比偏高时触发） | 仅做“卡顿自我纠正”复核，不降低真实错背检出率；受超时与开关控制。 |
| **对象存储** | **国内低延迟 S3 兼容私有桶（阿里云 OSS / 腾讯云 COS 国内区**，经 `@aws-sdk/client-s3` + 预签名 URL） | 禁止公开桶匿名读；向百炼 ASR 提供 180 秒短期签名 GET URL 以保证国内回源毫秒~1 秒级稳定拉取。*若未来选用海外桶（如 Cloudflare R2），对 `≤ 2MB` 音频须改走 Base64 Data URI 调百炼、仅以 R2 做异步归档，避免跨境回源超时。* |
| **端侧静音检测** | 浏览器原生 **Web Audio API**（`AnalyserNode` / `AudioBuffer` RMS） | `< 5ms` 零依赖拦截全程静音，**严禁引入 Rust/WASM**（遵循 [TDD_STANDARDS.md §2.2](../TDD_STANDARDS.md)）。 |

> **已落地接线备注（2026-12-28）**：`vipaa-core` 已实现 `DashScopeAsrGateway`（原生 `fetch` 直调百炼 REST，严禁传递原文上下文）与 `createPinyinTokenNormalizer()`（基于 `pinyin-pro` 无声调小写拼音归一化），由 `vipaa-backend/src/composition/backend.composition.ts` 根据 `DASHSCOPE_API_KEY_CIPHER`（`EnvSecureConf.decrypt`）按需装配；占位模板见 `vipaa-backend/.env.example`。

---

## 5. 技术方案设计 (Technical Solution)

### 5.1 能力注册表与整体架构

遵循 [TDD_STANDARDS.md §2.6](../TDD_STANDARDS.md)，`voice_recite` 作为内置能力注册到 `vipaa-core` 的 `CapabilityRegistry`，外层统一的 `GradingOrchestratorService` 负责鉴权、配额、熔断、幂等、媒体绑定、落库与 M2 同事务联动；`VoiceReciteCapabilityHandler` 仅聚焦“音频转写与双语文本对齐判分”。

```mermaid
sequenceDiagram
    autonumber
    participant FE as 前端 PWA (StepRunner)
    participant API as vipaa-backend (Fastify)
    participant S3 as 私有对象存储 (COS/R2)
    participant Core as vipaa-core (Orchestrator + voice_recite)
    participant ASR as 百炼 qwen-audio-3.0-asr-flash
    participant DB as PostgreSQL (vipaa.*)

    FE->>FE: 录音结束 → 本机校验(2s~5min, ≤10MB, Web Audio RMS 非静音)
    FE->>API: POST /api/v1/media/presign-upload (purpose=RECITE_AUDIO, content_type, size_bytes)
    API->>DB: 校验登录态 + 剩余语音配额(>0s) + 全站熔断状态
    API-->>FE: 返回 presigned_put_url + media_key (12位短ID路径)
    FE->>S3: HTTP PUT 音频直传私有桶
    FE->>API: POST /api/v1/recite/check (task_id, media_key, idempotency_key)
    API->>Core: GradingOrchestrator.execute('voice_recite', ctx)
    Core->>DB: 短事务①: 幂等检查 + 单账号在途并发锁(max_in_flight=1) + 校验订阅/配额/熔断 + 校验 media_key 未使用
    Core->>S3: HEAD 核验对象存在与体积 ≤10MB，生成 180s 短期签名 GET URL
    Core->>ASR: DB事务外同步调用 ASR (传签名 URL，严禁传原文上下文)
    ASR-->>Core: 返回纯转写文本 transcript + 权威计费时长 usage.seconds
    Core->>Core: 按小类路由: 数字归一化 + 古诗文拼音/英语单词对齐 + 精确计分 + 可选边界 LLM 复核
    Core->>DB: 短事务②: 写 attempt_records(UNIQUE media_key + 权威时长明细) + 按 usage.seconds 扣配额 + 推进 M2 + 释放并发锁
    Core-->>API: 返回结构化批改结果(全英文枚举 + 双语错误码)
    API-->>FE: HTTP 200 JSON（前端 vue-i18n 渲染高亮 Diff 与回退提示）
```

### 5.2 核心对齐算法管线（`vipaa-core` 纯逻辑，零中文硬编码）

#### A. 后端空人声与静音分支
- 若 ASR 返回空文本或清洗后有效字符/词数为 `0`：判定为 `NO_SPEECH_DETECTED`，状态落库为 `FAILED`，`score = 0`，`manual_override_allowed = false`，引导靠近麦克风重试。

#### B. 古诗文 / 中文诵读（`sub_category = 'CLASSICAL_CHINESE_RECITE'`）
1. **文本清洗与数字归一化**：剔除标点、空白符与常见中文口语填充词（`呃 / 嗯 / 啊 / 那个`）；**强制执行阿拉伯数字转中文大写/汉字归一化**（如将 ASR 常见输出的 `"3千尺"` / `"3000尺"` / `"1000里"` 统一转为 `"三千尺"` / `"千里"`，避免 `pinyin-pro` 跳过数字导致《望庐山瀑布》等含数字名句误杀）。
2. **拼音转换与古音覆写**：按优先级映射拼音——`任务级 polyphone_overrides` > `内置古诗文多音字词典` > 通用拼音库（`pinyin-pro`）；一期默认比对**无声调拼音**（保留内部 `strict_tone` 能力参数默认 `false`，不对外暴露修改）。
3. **账号级模糊音归一**：后端直接读取当前账号「学习设置」中的 `fuzzy_pinyin_enabled`（默认 `false`），开启后归一化：`zh/ch/sh -> z/c/s`、`l -> n`、`ing/eng/ang -> in/en/an`。
4. **卡顿重读局部去重**：在 Diff 前对 ASR 拼音序列执行滑动窗口去重（窗口 `2~5` 音节），将相邻完全重复的短语合并为单次出现，减少无意义 `insert` 扣分。
5. **全局序列对齐（Myers / Needleman-Wunsch Diff）**：逐字标记 `EQUAL` / `REPLACE` / `DELETE` / `INSERT`；若汉字不同但拼音等价，标记 `EQUAL` 并附结构化容错枚举 `tolerance_type: 'HOMOPHONE' | 'FUZZY_PINYIN'` 及 `actual_token`（严禁拼中文文案）。
6. **边界语义复核（可选增强）**：当 `60 <= score < 85` 且 `insert` 占比较高（疑似卡顿自我纠正）且服务端开关开启时，调用轻量文本 LLM 做二次语义复核；复核结果写入 `llm_reviewed: true`，但不覆盖原始 ASR `transcript`。

#### C. 英语诵读（`sub_category = 'ENGLISH_RECITE'`）
1. **词法规范化与数字转词**：全小写转换、剔除标点与口语填充词（`uh / um / er`），将常见阿拉伯数字转为英文词（如 `100 -> one hundred`）。
2. **缩略形式等价归一化**：展开常见英语缩略形式（如 `i'm -> i am`、`don't -> do not`、`can't -> cannot`、`it's -> it is` 等内置映射表），匹配时标记 `tolerance_type: 'CONTRACTION'`。
3. **单词级序列对齐 + 英语同音词容错**：执行词级 Diff，结合内置英语常见同音词表（如 `there/their/they're`、`to/too/two`、`sea/see`、`no/know`、`write/right`）判定等价并标记 `tolerance_type: 'ENGLISH_HOMOPHONE'`。
4. **局部卡顿重读去重**：窗口 `1~4` 个单词，合并相邻完全重复片段。

#### D. 统一精确计分公式（中英共用）
- 设标准原文清洗后总单元数（中文为字数，英文为词数）为 `total`（`total > 0`），Diff 产出 `replace`、`delete`、`insert`：
  - **`score = clamp(0, 100, round((1 - (replace + delete + 0.5 * insert) / total) * 100))`**
- 设计考量：`replace`（背错）与 `delete`（漏背）按 `1.0` 全额扣分；`insert`（去重后仍残留的多读/乱念）按 `0.5` 折算扣分——既防止“一口气把多首诗混念凑满 100%”的漏洞，又不过度误杀偶发多读一两个字的学习者。

### 5.3 判分、人工通过、脱困自查与 M2 事务联动规则

| 条件 | Attempt 状态 | `manual_override_allowed` | `self_check_fallback_suggested` | M2 进度推进与配额行为 |
| :--- | :---: | :---: | :---: | :--- |
| **`score >= 85`** | `PASSED` | `false` | `false` | 按百炼权威 `usage.seconds` 扣减当日语音配额；同事务驱动 M2 推进（长周期第 2 轮及以上当日首败后重练达标时，执行 `i_new = max(1, i - 1)` 并返回 `rollback_hint`） |
| **`20 <= score < 85`** | `FAILED` | **`true`** | `false` | 按权威 `usage.seconds` 扣减当日语音配额；不推进 M2；允许后续调用 `manual-override` |
| **`score < 20`（首回）或 `NO_SPEECH_DETECTED`** | `FAILED` | **`false`** | `false` | 按权威 `usage.seconds` 扣减当日语音配额；不推进 M2；隐藏「人工通过」 |
| **`score < 20`（同账号同题北京时间当日连续第 2 次及以上）** | `FAILED` | **`false`** | **`true`** | 按权威 `usage.seconds` 扣减当日语音配额；仍隐藏「人工通过」，前端据此展示温和引导可切「对照原文自查」 |
| **上游 ASR 超时 / 5xx / 网络异常** | 不落有效打卡 | — | — | **不扣减配额**并释放并发占位；返回 `ASR_UPSTREAM_TIMEOUT`，前端保留 24h IndexedDB 草稿一键重试 |

### 5.4 配额权威计量、并发控制与全站成本熔断

- **权威计费口径（防客户端伪造时长）**：配额扣减与全站成本累加**一律以百炼响应返回的 `usage.seconds`（若接口缺省则由服务端轻量解析音频容器头时长兜底）为唯一权威值**；客户端上传的 `duration_sec` 仅用于预签名阶段前置拦截（`< 2s` 或 `> 300s`），**严禁直接用于配额扣减**。
- **幂等重放优先序（防弱网重试误报 `409`）**：进入 `GradingOrchestrator` 时 **Step 0 必须优先按 `(account_id, idempotency_key)` 查库**——若首次请求已落库而客户端断网未收到响应，重放同 `idempotency_key` 时直接返回原 `200 OK` 结果，跳过 `media_key` 唯一性与配额校验。
- **两阶段无长锁 + 纯 PG 单账号并发锁（`max_in_flight = 1`）**：**严禁跨 20 秒外部 ASR HTTP 调用持有 PostgreSQL 行锁**；调用 ASR 前通过 `vipaa.grading_idempotency_records` 部分唯一索引（`WHERE state = 'IN_FLIGHT'`，TTL 50s，零 Redis，详见 [tdd_00_platform_and_schema.md §6.2](./tdd_00_platform_and_schema.md)）限制同一 `account_id` 最多 `1` 个在途批改请求，防多开并发打穿配额预检并烧毁多份 ASR 费用；ASR 返回后再开启毫秒级短事务落库、扣配额、推 M2 并释放并发锁。
- **统计口径与最后一次录音宽容边界**：按 `account_id` + 北京时间自然日（`quota_date = CURRENT_DATE AT TIME ZONE 'Asia/Shanghai'`）独立计量，每日默认上限 `300 秒`（5 分钟）；只要发起前剩余语音秒数 `> 0`，即允许完成并提交本次完整录音（封顶 5 分钟）；批改产出 `PASSED / FAILED` 后累加扣减，超出当日上限时剩余归零（不欠费至次日），后续请求返回 `AI_VOICE_QUOTA_EXCEEDED` 并无缝引导切换「对照原文自查」。
- **二期额外配额扩展位**：`quota_source` 枚举预留 `DAILY_FREE` / `EXTRA_QUOTA` / `NONE`，一期仅使用 `DAILY_FREE` 与 `NONE`；二期上线管理员发放额外语音分钟数时按 `DAILY_FREE → EXTRA_QUOTA → SELF_CHECKED` 顺序无缝衔接。
- **全站每日成本熔断**：每次调用前读取全站当日累计 AI 成本计数；触达全站熔断阈值时直接返回 `AI_CIRCUIT_BREAKER_OPEN`，即使二期存在个人额外配额也统一降级自查。

---

## 6. REST API 契约规范 (API Contracts)

> 所有路由遵循 [CODING_STANDARDS.md §4](../CODING_STANDARDS.md)：统一前缀 `/api/v1`、Zod 强校验、Bearer JWT 鉴权提取 `account_id`、`vipaa-core` 零中文 + 大写下划线错误码。

### 6.1 端点总览

| Endpoint | Method | 用途 | 幂等性 |
| :--- | :---: | :--- | :---: |
| `/api/v1/media/presign-upload` | `POST` | 校验配额与熔断后签发私有桶直传预签名 PUT URL | 无副作用 |
| `/api/v1/recite/check` | `POST` | 提交已上传音频执行 `voice_recite` 批改并联动 M2 | 按 `idempotency_key` 幂等 |
| `/api/v1/attempts/:attemptId/manual-override` | `POST` | `20%–85%` 未达标记录执行「人工通过」并推进 M2 | 幂等（仅允许一次） |
| `/api/v1/attempts/self-check` | `POST` | 配额耗尽 / 熔断 / 连续 2 次 `<20%` 时提交「对照原文自查」 | 按 `idempotency_key` 幂等 |

### 6.2 `POST /api/v1/media/presign-upload`

**Request Body (JSON)**:
```json
{
  "purpose": "RECITE_AUDIO",
  "task_id": "tsk9k4m2p7q1",
  "content_type": "audio/mp4",
  "size_bytes": 482310,
  "duration_sec": 38
}
```
- 校验规则：`duration_sec` 必须在 `[2, 300]`、`size_bytes <= 10485760`（10 MB）、`content_type` 在白名单（`audio/mp4`, `audio/m4a`, `audio/ogg`, `audio/mpeg`, `audio/wav`，**禁用 `audio/webm`**）；同步校验账号订阅归属、剩余语音配额 `> 0` 与全站熔断状态。

**Response 200 (JSON)**:
```json
{
  "media_key": "recite/20261227/acc8x2m1k9p0/med7q3n5v2b8.m4a",
  "upload_url": "https://<private-bucket>.oss-cn-shanghai.aliyuncs.com/...",
  "expires_in_sec": 300,
  "remaining_voice_sec_before": 135
}
```

### 6.3 `POST /api/v1/recite/check`

**Request Body (JSON)**:
```json
{
  "task_id": "tsk9k4m2p7q1",
  "step_id": "stp1a2b3c4d5",
  "media_key": "recite/20261227/acc8x2m1k9p0/med7q3n5v2b8.m4a",
  "practice_mode": "PLANNED",
  "idempotency_key": "idem_9f2c8b1e4a7d"
}
```
> **关键安全约束**：
> 1. 请求体**不接收** `reference_text`、`polyphone_overrides`、`fuzzy_pinyin`、`strict_tone`、`audio_duration_sec` 或 `preview`；原文、多音字表与账号模糊音设置由后端查库获取，真实计费时长以百炼响应 `usage.seconds` 为准；
> 2. 每个 `media_key` 仅允许绑定并提交至 **1 条** 打卡记录（防拿旧满分录音跨轮次重放作弊）。

**Response 200 (JSON)**:
```json
{
  "attempt_id": "att5m8n2p4q9r1",
  "capability_key": "voice_recite",
  "status": "PASSED",
  "passed": true,
  "score": 95,
  "transcript": "床前明月光，疑是地上霜，举头望明月，低头思古乡。",
  "llm_reviewed": false,
  "manual_override_allowed": false,
  "self_check_fallback_suggested": false,
  "summary": {
    "unit": "CHAR",
    "total": 20,
    "equal": 19,
    "replace": 1,
    "delete": 0,
    "insert": 0
  },
  "details": [
    {
      "expected_token": "床",
      "expected_phonetic": "chuang",
      "actual_token": "床",
      "actual_phonetic": "chuang",
      "status": "EQUAL",
      "tolerance_type": null
    },
    {
      "expected_token": "故",
      "expected_phonetic": "gu",
      "actual_token": "古",
      "actual_phonetic": "gu",
      "status": "EQUAL",
      "tolerance_type": "HOMOPHONE"
    }
  ],
  "quota_consumption": {
    "resource": "VOICE_SECONDS",
    "amount": 38,
    "source": "DAILY_FREE",
    "remaining_daily_sec": 97
  },
  "progress_update": {
    "new_status": "LEARNING",
    "review_round": 2,
    "next_due_date": "2026-12-30",
    "rollback_applied": false,
    "rollback_interval_days": null
  }
}
```

### 6.4 `POST /api/v1/attempts/:attemptId/manual-override`

**Request Body (JSON)**:
```json
{
  "reason_code": "ACCENT_MISJUDGED"
}
```
- `reason_code` 可选枚举：`ACCENT_MISJUDGED` | `BACKGROUND_NOISE` | `RECOGNITION_ERROR` | `null`。
- 前置守卫：校验记录归属当前 `account_id`、当前状态为 `FAILED`、原始 AI `score >= 20` 且 `< 85`、非静音记录。
- 副作用：状态更新为 `MANUAL_PASSED`，写入 `manual_override = true` 与时间/原因，**原始 `ai_score` / `ai_raw_result` / `media_key` 永久不变**；**不扣减配额**；同事务推进 M2 复习进度，并将该原声留存期自动延长至 **180 天**。

### 6.5 `POST /api/v1/attempts/self-check`

**Request Body (JSON)**:
```json
{
  "task_id": "tsk9k4m2p7q1",
  "step_id": "stp1a2b3c4d5",
  "practice_mode": "PLANNED",
  "trigger_reason": "QUOTA_EXHAUSTED",
  "idempotency_key": "idem_3e7a9c2f1b0d"
}
```
- `trigger_reason` 枚举：`QUOTA_EXHAUSTED` | `CIRCUIT_BREAKER_OPEN` | `CONSECUTIVE_LOW_SCORE`（后端二次核验确实满足对应触发条件，防绕过 AI 批改）。
- 副作用：落库 `SELF_CHECKED`（`ai_score = null`、`quota_source = 'NONE'`），同事务推进 M2 进度。

### 6.6 统一英文大写错误码（`ApiError`）

| HTTP Status | Error Code | 触发场景与前端处理 |
| :---: | :--- | :--- |
| `400` | `AUDIO_DURATION_TOO_SHORT` | 音频 `< 2 秒`（不扣配额，提示重录） |
| `400` | `AUDIO_LIMIT_EXCEEDED` | 音频 `> 5 分钟` 或 `> 10 MB`（不扣配额） |
| `400` | `AUDIO_FORMAT_UNSUPPORTED` | MIME 类型不在支持列表（不扣配额） |
| `400` | `MEDIA_KEY_INVALID` | `media_key` 不存在、归属不匹配或未完成上传 |
| `403` | `TASK_SUBSCRIPTION_REQUIRED` | 当前账号未订阅该任务组 |
| `409` | `MEDIA_KEY_ALREADY_USED` | 该 `media_key` 已绑定历史打卡记录，禁止跨轮次重放同一录音 |
| `409` | `CONCURRENT_GRADING_IN_PROGRESS` | 当前账号已有 1 个在途语音批改请求未完成，请稍候 |
| `409` | `MANUAL_OVERRIDE_NOT_ALLOWED` | 准确率 `< 20%`、静音或记录已非 `FAILED` 态 |
| `409` | `SELF_CHECK_NOT_ELIGIBLE` | 未满足配额耗尽 / 熔断 / 连续 2 次 `< 20%` 条件 |
| `429` | `AI_VOICE_QUOTA_EXCEEDED` | 单账号当日语音配额已耗尽（前端无缝切「对照原文自查」） |
| `503` | `AI_CIRCUIT_BREAKER_OPEN` | 触发全站每日成本熔断（前端无缝切「对照原文自查」） |
| `504` | `ASR_UPSTREAM_TIMEOUT` | 上游百炼 ASR 超时或限流重试耗尽（**不扣配额**，保留 24h 草稿一键重试） |

---

## 7. 数据模型与存储设计 (Database Schema — `vipaa.`)

遵循 [CODING_STANDARDS.md §3](../CODING_STANDARDS.md)：显式 `vipaa.` Schema、12 位短 ID (`VARCHAR(12)`)、`TIMESTAMPTZ`（UTC 存储，业务自然日按 `Asia/Shanghai` 计算）、一表一 Mapper。

### 7.1 `vipaa.attempt_records`（打卡批改记录 — 证据只读核心表）
- `id VARCHAR(12) PRIMARY KEY`
- `account_id VARCHAR(12) NOT NULL`（物理归属隔离索引）
- `task_group_id VARCHAR(12) NOT NULL`、`task_id VARCHAR(12) NOT NULL`、`step_id VARCHAR(12) NOT NULL`
- `capability_key VARCHAR(32) NOT NULL`（如 `'voice_recite'`）
- `practice_mode VARCHAR(16) NOT NULL`（`'PLANNED'` / `'FREE'`）
- `status VARCHAR(20) NOT NULL`（`'PASSED'` / `'FAILED'` / `'MANUAL_PASSED'` / `'SELF_CHECKED'`）
- `ai_score SMALLINT NULL`（原始 AI 评分 `0~100`，`SELF_CHECKED` 为 `NULL`，**落库后应用层严禁 UPDATE**）
- `ai_raw_result JSONB NULL`（原始转写 `transcript`、`summary`、结构化 `details[]`、`llm_reviewed`，**永久只读**）
- `task_content_snapshot JSONB NOT NULL`（当时原文/标题快照，保障 M1 删题后 M4 历史回看 `原题已移除` 不死链）
- 媒体关联统一存储于 **`vipaa.attempt_media`**（见 [vision_grading_api_tech_spec.md §7.1](./vision_grading_api_tech_spec.md)，语音写 1 条 `media_type = 'AUDIO'`，拍图写 1~3 条 `media_type = 'IMAGE'`，**`media_key UNIQUE` 全局唯一约束防跨轮次重放**；`PASSED` 无错字留存 `+90 days`，`FAILED / MANUAL_PASSED` 留存 `+180 days`）
- `audio_duration_sec INTEGER NULL`（记录百炼权威计费时长 `usage.seconds`）、`photo_count SMALLINT NULL`、`quota_source VARCHAR(20) NOT NULL`（`'DAILY_FREE'` / `'EXTRA_QUOTA'` / `'NONE'`）
- `manual_override BOOLEAN NOT NULL DEFAULT FALSE`、`manual_override_reason VARCHAR(32) NULL`、`manual_override_at TIMESTAMPTZ NULL`
- `idempotency_key VARCHAR(64) NOT NULL`（唯一约束 `(account_id, idempotency_key)`）
- `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`

### 7.2 `vipaa.daily_ai_quotas`（账号每日 AI 配额表）
- `id VARCHAR(12) PRIMARY KEY`
- `account_id VARCHAR(12) NOT NULL`
- `quota_date DATE NOT NULL`（北京时间自然日 `YYYY-MM-DD`，唯一约束 `(account_id, quota_date)`）
- `voice_used_sec INTEGER NOT NULL DEFAULT 0`
- `photo_used_count INTEGER NOT NULL DEFAULT 0`
- `blurry_free_retry_count INTEGER NOT NULL DEFAULT 0`
- `updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`

### 7.3 媒体过期清理策略
- 由 `vipaa-worker` 每日定时扫描 `vipaa.attempt_media` 中 `expires_at < NOW()` 且 `cleaned_at IS NULL` 的记录，调用 S3 删除对象并将 `cleaned_at` 置位；**严禁删除 `attempt_records` 主行、`ai_score` 与 `ai_raw_result`**。

---

## 8. 风险、监控与回滚方案 (Risks, Observability & Rollback)

### 8.1 关键风险矩阵

| 风险 | 影响 | 概率 | 缓解措施 |
| :--- | :---: | :---: | :--- |
| 百炼 ASR 限流 (429) 或偶发超时 | 高 | 中 | 后端 HTTP 超时 20s + 最多 1 次退避重试；失败返回 `ASR_UPSTREAM_TIMEOUT` 且不扣配额，前端保留 24h IndexedDB 草稿一键续传。 |
| 预签名上传后客户端崩溃产生孤儿音频 | 低 | 中 | 对象存储配置未绑定前缀的 24h 自动生命周期规则（或 Worker 定期清理未入库的临时对象）。 |
| 生僻古诗文多音字词典不全导致误杀 | 中 | 中 | 支持任务级 `polyphone_overrides` 热更新补丁 + `20%–85%` 「人工通过」兜底；定期抽样 `manual_override` 高频词反哺全局词典。 |
| 并发重复提交或长事务锁池 | 高 | 中 | 采用两阶段短事务：ASR 调用前经单账号在途并发锁（`max_in_flight = 1`）与 `idempotency_key` 占位，**严禁跨 ASR 外部 HTTP 持有 DB 行锁**；ASR 返回后再开启毫秒级短事务落库扣配额。 |
| 伪造时长 / 重放旧录音 / 沙盒白嫖 | 高 | 中 | 扣配额仅信百炼响应 `usage.seconds`；`attempt_records.media_key` 强制唯一防跨轮次重放；预览沙盒不调用真实付费 ASR。 |
| 跨境对象存储拉取超时 | 高 | 中 | 语音私有桶优先部署国内阿里云 OSS / 腾讯云 COS 同区，确保百炼毫秒~1s 拉取（若使用海外 R2 则 `≤ 2MB` 改走 Base64 传百炼）。 |
| AI 成本异常飙升 | 高 | 低 | 单账号每日 5 分钟硬上限 + 全站每日成本熔断开关（纯 PG `system_configs` + `daily_global_ai_costs` 秒级生效，默认 `¥50/日` 可调，触发后自动降级自查）。 |

### 8.2 监控与可观测性
- 接入 `@topeetop/telemetry-core` 结构化日志与指标：
  - **延迟与成功率**：`recite_asr_duration_ms`（P50 / P95 / P99）、`recite_asr_error_rate`（按错误码分组）。
  - **业务质量指标**：`manual_override_rate`（分题型监控，>20% 触发词典/算法排查）、`consecutive_low_score_rate`。
  - **成本告警**：全站每日 ASR 总秒数及预估费用达熔断阈值 70% 预警、100% 自动熔断。
- **日志脱敏**：严禁打印百炼 API Key、签名 URL 查询参数、音频 Base64 或明文用户手机号。

### 8.3 回滚与应急降级方案
- **一级应急（无需发版）**：通过系统配置立刻打开全站成本熔断开关，所有语音校验无缝降级为「对照原文自查」，零中断学习流。
- **二级回滚**：边界 LLM 语义复核开关可独立关闭，回退至纯规则拼音/单词对齐；代码发布回滚不影响 `attempt_records` 只读历史表结构（迁移遵循前向兼容原则）。

---

## 9. 测试策略与实施计划 (Testing & Implementation Plan)

### 9.1 测试策略
- **单元测试（`vipaa-core`，DI `mockDb`）**：
  - 古诗文拼音对齐：同音字容错、多音字覆写优先级、**阿拉伯数字转汉字归一化**（《望庐山瀑布》等）、模糊音开关（开/关）、滑窗去重、精确计分公式（含 `0.5 * insert` 权重）；
  - 英语单词对齐：大小写/标点清洗、数字转词、常见缩略等价、英语同音词容错；
  - 状态与配额机：`< 20%` 禁人工通过、连续 2 次 `< 20%` 返回 `self_check_fallback_suggested`、按 `usage.seconds` 扣减、剩余 `10 秒` 允许完成 90 秒提交并归零、超时不扣配额、防假掌握 `i_new = max(1, i - 1)` 联动。
- **集成与回归测试（`vipaa-backend`）**：
  - 越权与防作弊测试：未订阅账号提交他人 `task_id` / `media_key` 必返回 `403`/`400`；同一 `media_key` 二次提交返回 `409 MEDIA_KEY_ALREADY_USED`；单账号并发双请求返回 `409 CONCURRENT_GRADING_IN_PROGRESS`；
  - 幂等测试：相同 `idempotency_key` 重放仅扣减 1 次配额、推进 1 次进度；
  - 真实样本回归集：准备 20 条真实朗读音频（含带数字古诗、英语、卡顿、口音、静音）验证误杀率与漏判率。

### 9.2 分阶段实施计划

| 阶段 | 核心任务 | 交付物 |
| :--- | :--- | :--- |
| **Phase 1 — 模型与表迁移** | 设计 `vipaa.attempt_records`、`vipaa.daily_ai_quotas` 迁移脚本与 Mapper | `db-schema/migration_vXXX.sql` + `AttemptRecordMapper` / `DailyAiQuotaMapper` |
| **Phase 2 — 核心对齐与能力注册** | 在 `vipaa-core` 实现 `CapabilityRegistry`、`VoiceReciteCapabilityHandler`（中英双对齐引擎）与单测 | `vipaa-core` 核心模块 + Jest 单测 100% 通过 |
| **Phase 3 — 媒体直传与网关接口** | 实现预签名上传、百炼 ASR 客户端、`/api/v1/recite/check`、`manual-override`、`self-check` 及熔断 | `vipaa-backend` 路由与集成测试 |
| **Phase 4 — 前端接入与清理任务** | 前端 Web Audio 静音拦截 + 直传 + 24h 草稿续传；`vipaa-worker` 90/180 天媒体清理定时任务 | PWA 端到端联调 + Worker 清理验证 |

---

## 10. 安全设计强制检查清单 (Security Checklist — 对齐 `TDD_STANDARDS.md §3`)

- [x] **1. 防越权 (IDOR)**：预签名上传、`recite/check`、`manual-override`、`self-check` 及录音回放签名 URL 均在 Service 层与 SQL 物理强制绑定 `account_id`，校验任务订阅归属与 `media_key` 归属前缀；后端绝不信任客户端传入的 `reference_text`。
- [x] **2. OpenAPI 安全**：本能力不直接暴露无鉴权 OpenAPI；所有内部调用走 Bearer JWT，未来二期 OpenAPI 仅允许内容推送（独立 Key 哈希与限流）。
- [x] **3. AI 成本熔断**：强制实施单账号每日 `5 分钟` 语音配额（UTC+8 `00:00` 重置，以百炼响应 `usage.seconds` 为唯一扣减权威值）+ 单账号在途并发锁（`max_in_flight = 1`）+ 端侧 `< 2s`/静音前置拦截 + 预览沙盒不调付费 ASR + 全站每日成本熔断开关，超限/熔断无缝降级「对照原文自查」。
- [x] **4. 媒体隐私**：原声录音强制落国内低延迟私有对象存储桶（OSS/COS），上传、回放及传给百炼 ASR 均使用短期预签名 URL，严禁公开桶与匿名枚举，90/180 天自动清理；`media_key` 单次绑定防重放。
- [x] **5. 日志脱敏**：结构化日志接入 `@topeetop/telemetry-core`，严禁打印 API Key、预签名 URL 凭证参数、音频 Base64 及明文手机号。
- [x] **6. 数据一致性**：采用两阶段短事务（严禁跨外部 ASR HTTP 持有 DB 行锁），批改落库、配额扣减与 M2 复习进度推进（含 `manual-override` / `self-check`）在毫秒级短事务内原子提交，并以 `(account_id, idempotency_key)` 保证幂等；原始 AI 评分与原声证据永久只读不可篡改。
