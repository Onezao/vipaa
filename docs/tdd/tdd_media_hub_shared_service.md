/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

# TDD-MediaHub — 业务无关共享音频资产库与多供应商异步语音合成服务 (`media-hub`)

| 字段 | 说明 |
| :--- | :--- |
| **层级与定位** | 独立跨业务、跨环境共享平台基础设施服务（对标 `task-relay`，独立 `audio.` Schema，逐步取代 `audio-core` 与 `media-smith`） |
| **覆盖 PRD** | [media_hub_shared_service.md](../prd/media_hub_shared_service.md) |
| **关联架构规范** | [TDD_STANDARDS.md](../TDD_STANDARDS.md) · [CODING_STANDARDS.md](../CODING_STANDARDS.md) · [tdd_00_platform_and_schema.md](./tdd_00_platform_and_schema.md) |
| **目标部署环境** | 腾讯云中国香港地域 SCF（`ap-hongkong`，双通国内百炼与海外 Google TTS）+ 广州 PostgreSQL（跨公网 TLS）+ 广州 COS（国内 CDN 对外播放，Worker 写入按需评估加速） |
| **文档状态** | 已通过 Red-Team 复审收敛 · 封板待实施 (Approved) |
| **创建与更新日期** | 2027-01-02（初稿）；2027-01-03（Red-Team 复审收敛 & 大湾区拓扑定型：明确原生 `MP3 24kHz` 零 FFmpeg 选型、剥离 ID3/Xing 纯净帧拼接与全帧时长解析、香港 SCF 连广州 PG 小连接池与 60s 元数据短缓存、广州 COS 播放走国内 CDN 省加速费、`business_ref` 先落库消除 Callback-Before-Ack 竞态、入队预算预占 + `delta` 校正 + Two-Slot 回调密钥、`revision` 不可变版本路径防 CDN 缓存毒化） |

---

## 1. 背景与上下文 (Context)

Topee 生态内多款应用（Vipaa 智能学习助手、TopeeRead 阅读产品及后续业务，覆盖 `dev` / `staging` / `prod` 全环境）均依赖高质量中英文示范朗读音频。当前语音合成逻辑与音频资产分散在各业务仓库与 `media-smith` / `audio-core` 中，导致经典篇目跨业务与跨环境重复合成、多供应商密钥多头维护、以及国内/海外网络割裂问题。

`media-hub` 作为完全业务无关的独立共享服务，采用独立 `audio.` Schema 与公网内容寻址对象存储，统一承载**全局音频资产去重库、按语言/逻辑音色的多供应商路由（中文默认阿里云百炼、英文默认 Google Cloud TTS）、受控异步任务调度（复用 `task-relay`）、带签名的 Webhook 回调与全量 AI 消耗计量回传**。服务规划部署于**腾讯云中国香港 SCF**，利用香港双通网络一次性打通国内百炼平台、海外 Google TTS、公网 CDN 桶与各业务回调地址。

---

## 2. 问题定义与设计原则 (Problem Statement & Motivation)

| 架构挑战 | 不解决的后果 | 本方案设计策略 |
| :--- | :--- | :--- |
| **跨业务跨环境重复合成与多套密钥维护** | Vipaa、TopeeRead 与各测试环境重复合成相同中英文文本，费用与存储冗余 | 抽离独立 `media-hub` 服务与 `audio.` Schema，全局按 `SHA-256(locale + voice_code + normalizeByLocale(text))` 内容寻址共享，业务方零供应商密钥 |
| **单一供应商无法兼顾中英文音质** | 中文古诗文用 Google 僵硬、英文单词用国内引擎吞尾音或口音偏重 | 业务层只传逻辑音色码（`voice_code`），`media-hub` 内部维护 `voice_routes` 路由表（`zh-CN` → 百炼、`en-*` → Google TTS + 实测 SSML 防吞音经验参数），切换供应商复用同一逻辑键不破缓存 |
| **无服务器长耗时限制 vs 命中缓存免配额诉求** | 全同步接口在 SCF 上超时；全异步连 `CACHE_HIT` 也进队列会导致业务侧做复杂配额冲正 | **受理层查重命中 `READY` 同步直返（`≤1s`，`200 CACHE_HIT`）**；**仅未命中**时落单 `QUEUED` 并投递 `task-relay` 异步执行节点合成后回调 `callbackUrl`（`202 Accepted`） |
| **多环境共用资产库可能引发测试污染与生产熔断** | `dev` 压测打爆全站预算把 `prod` 熔断；Mock 假音频落入公用桶污染生产 | `daily_provider_costs` 按 `scope_key` 物理隔离 `GLOBAL_PROD` 与 `APP:<dev/staging>` 预算上限；强制有效音频字节流校验且禁止 Mock 通道写入公用库；实验音色走独立 `*_BETA` 编码 |
| **回调偶发丢失与无回调本地联调** | 生产丢回调导致业务单题永卡生成中；本地 `localhost` 无法接收云端 Webhook | `callback_url` 设为可选；回调带 HMAC-SHA256 签名并退避重试 3 次；配套 `GET /tts/jobs/:jobId` 主动查询 + `180s` 惰性超时租约回收 |

---

## 3. 范围定义 (Scope)

### 3.1 本期交付范围 (`In Scope — Phase 1 MVP`)
- **独立 `audio.` 数据模型与迁移**：5 张核心表（`client_apps`、`voice_routes`、`global_audio_assets`、`media_jobs`、`daily_provider_costs`），全部 12 位短 ID、一表一 Mapper（DI `mockDb`）、零业务耦合。
- **双模式标准化 REST API (`/api/media-hub/v1/...`)**：逻辑音色查询、只读批量查重匹配（单次 `≤ 300` 条）、合成提交（命中 `200` 直返 / 未命中 `202` 异步入队）、任务状态主动查询（含 180s 超时自愈）。
- **多供应商路由与合成执行层**：
  - `DashScopeProvider`（阿里云百炼 `qwen-audio-3.1-tts-flash` WebSocket 双工协议、超长按句分段拼接、返回 `input_tokens / output_tokens / input_char_count`）；
  - `GoogleTtsProvider`（Google Cloud TTS `v1beta1`，自动 XML 转义与实测 SSML 语速/停顿防吞音模板）；
  - **统一原生音频格式与帧级处理**：统一采用 **`MP3`（24kHz 单声道，`audio/mpeg`）**（百炼与 Google TTS 均原生直出、零 FFmpeg、全端 100% 兼容、单首 20 秒古诗仅 ~100KB）；长文分段拼接前剥离每段首尾 `ID3v2 / ID3v1 / Xing / Info` 非音频头仅拼纯 MPEG 音频帧，并以全帧遍历累加精确计算 `audio_duration_sec`；公网不可变版本路径 `audio/shared/{content_hash}_v{revision}.mp3`。
- **异步调度与安全回调闭环**：复用 `@topeetop/task-relay-client` 异步派发；HMAC-SHA256 签名 Webhook 回调（最多 3 次指数退避重试），完整回传 `audio_duration_sec`、`input_char_count`、`input_tokens`、`output_tokens`、`provider`、`is_cache_hit` 供业务侧精确核算 AI 消耗。
- **香港 SCF 容器化部署与 Vipaa 演进适配器契约**：给出香港 SCF 运行时配置规范与 Vipaa `M0B` 未来平滑切流至 `media-hub` 的薄适配层接口契约。

### 3.2 本期范围外 (`Out of Scope — Phase 1`)
- `media-smith` 的 FFmpeg 媒体加工任务（`AUDIO_CONVERT`、`VIDEO_TO_MP3`、`EXTRACT_SUBTITLES`、`IMAGE_CONVERT`）及彻底下线 `media-smith`（归属 `[二期]`，二期独立计算池隔离）。
- TopeeRead 整篇阅读逐句时间戳 `timepoints` 与外部自定义 SSML 透传（归属 `[二期]`）。
- 主供应商故障自动降级备用供应商、多用户并发订阅广播（`MERGED_IN_FLIGHT`）、180 天零引用自动冷清理调度、前端质检管理台（均归属 `[二期]`）。
- 私有加密桶 / 短期签名 URL 播放模式、终端用户级业务配额与课程权限管理。

---

## 4. 总体系统架构与部署拓扑 (Architecture & Deployment Topology)

### 4.1 香港 SCF 双通部署拓扑

```mermaid
flowchart TB
    subgraph Callers["多业务 · 多环境调用方（零供应商密钥）"]
        VP["Vipaa (dev / staging / prod)"]
        TR["TopeeRead (dev / prod)"]
        OT["其他业务 / 本地开发 (无 callbackUrl 轮询)"]
    end

    subgraph HK["腾讯云中国香港地域 (ap-hongkong · 双通国内与海外)"]
        GW["media-hub Gateway<br/>(SCF Web Function / Custom Container · Fastify)<br/>鉴权 / 音色目录 / 批量匹配 / 受理命中直返 / 任务查询"]
        WK["media-hub Worker<br/>(SCF Custom Container · 超时 ≥ 240s)<br/>多供应商路由合成 / 音频校验 / 公网上传 / 签名回调"]
    end

    RELAY["共享 task-relay 调度中心<br/>(多环境共用异步任务队列)"]

    subgraph Storage["广州地域共享持久化与公网交付（大湾区 ~8–15ms RTT）"]
        PG[("广州 PostgreSQL (audio.* Schema)<br/>跨公网 TLS · 独立最小权限账号<br/>小连接池 max:2~3 · 零 Redis")]
        OSS["广州 COS 存储桶 + 国内 CDN<br/>audio/shared/{content_hash}_v{revision}.mp3<br/>(对外播放走国内 CDN · 禁用目录列表)"]
    end

    subgraph Providers["多 TTS 供应商"]
        DS["阿里云百炼平台<br/>qwen-audio-3.1-tts-flash (zh-CN 主路由)"]
        GG["Google Cloud TTS v1beta1<br/>Neural2 / WaveNet (en-* 主路由)"]
    end

    VP & TR & OT -->|"HTTPS + X-App-Key"| GW
    GW --> PG
    GW -->|"未命中: 投递异步作业"| RELAY
    RELAY -->|"PSK 鉴权回调"| WK
    WK --> PG
    WK -->|"zh-CN"| DS
    WK -->|"en-*"| GG
    WK -->|"上传有效 MP3"| OSS
    WK -. "HMAC-SHA256 签名 Webhook<br/>(附时长/字符/Token计量)" .-> VP & TR
```

### 4.2 核心包与分层设计（对齐 [CODING_STANDARDS.md §1–§2](../CODING_STANDARDS.md)）
- 建议作为独立仓库 `media-hub`（结构同 `task-relay`），内部严格遵循 Controller → Service → Mapper 三层架构：
  - **Routes / Controllers**：Fastify + `fastify-type-provider-zod` 强校验、应用凭证中间件（`AppAuthGuard`）、TaskRelay PSK 校验中间件（`InternalTaskGuard`）。
  - **Domain Services**：
    - `AppAuthAndBudgetService`：校验 `X-App-Key` 哈希（配合 `client_apps` 进程内 60s 短缓存降跨境 SQL 往返）、按 `GLOBAL_PROD` 与 `APP:<non-prod>` 隔离执行入队预算预占与熔断校验。
    - `VoiceRoutingService`：按 `(locale, voice_code)` 查 `audio.voice_routes`（进程内 60s 短缓存）返回启用目录与主供应商配置。
    - `AudioNormalizationService`：按语言差异化规范化文本并计算 64 位 `content_hash`（纯函数，零外部依赖）。
    - `MediaHubTtsService`：核心编排服务——处理批量只读匹配、受理层命中直返、未命中原子预算预占 + 入队与投递失败补偿、`180s` 惰性超时回收、异步执行编排、Worker 精确 `delta` 费用校正与幂等终态落盘。
    - `WebhookDispatcherService`：使用 `callback_secret_current` 生成 HMAC-SHA256 签名头并向白名单 `callback_url` 执行最多 3 次指数退避投递（如 `1s / 4s / 12s`），支持 Two-Slot 密钥平滑轮换。
  - **Provider Adapters（策略注册表 `Map<ProviderCode, TtsProviderAdapter>`）**：
    - `DashScopeTtsAdapter`：复用已验证的 `qwen-audio-tts-client-events` WebSocket 双工协议（`mp3 / 24000Hz`），超长按句末标点分段并经纯净 MPEG 帧拼接器合并；返回 `{ audioBuffer, inputTokens, outputTokens, charCount, estimatedCostFen }`。
    - `GoogleTtsAdapter`：封装 `@google-cloud/text-to-speech` `v1beta1`（`audioEncoding: 'MP3'`）、XML 实体转义与经验 SSML 构造器；返回 `{ audioBuffer, charCount, estimatedCostFen }`（`inputTokens` / `outputTokens` 为 `undefined`，省略回传）。
  - **Mappers（`src/db/*Mapper.ts`）**：一表一 Mapper，继承 `BaseMapper`，构造函数支持 DI `db?: DatabaseService`，SQL 显式 `audio.` 前缀，严禁跨外部 HTTP 持有 DB 事务或行锁。

### 4.3 香港 SCF ↔ 广州 PG / 广州 COS 跨公网网络与连接池护栏
- **延迟基线**：香港 SCF 到广州 PG/COS 物理距离 ~130 km，公网 RTT 常态 `8 ~ 15 ms`（晚高峰 `15 ~ 25 ms`）；配合进程内短缓存后，受理命中直返热响应 P50 `40 ~ 80 ms`、300 题批量查重 `30 ~ 70 ms`，远低于 `≤ 1s` 目标。
- **跨公网 PG 安全与连接池约束**：
  - 独立最小权限数据库账号（如 `media_hub_app`），**仅授予 `audio.` Schema 权限（零权访问 `vipaa.` / `tauth.`）**，强制 `sslmode=require`（若香港 SCF 绑定 NAT 固定出口 IP，同步收紧 PG 公网白名单）；
  - 单 SCF 实例强制小连接池：`max = 2 ~ 3`、`keepAlive = true`、`idleTimeoutMillis = 15000`（主动在公网 NAT 静默断连前回收空闲连接）、`connectionTimeoutMillis = 5000`，并在腾讯云 SCF 侧配置函数最大并发实例数上限防止打爆广州 PG 连接数；
  - `client_apps` 与 `voice_routes` 做 `30 ~ 60s` 进程内只读短缓存，把每次受理的跨公网 SQL 压缩至 `1 ~ 2` 次往返；一期限流依托 API 网关/SCF 并发配额 + 预算预占熔断（不在无状态 SCF 进程内存中实现伪分布式 RPM 限流）。
- **广州 COS 存储与加速成本策略**：
  - **对外公网播放链接**：一律走**国内 CDN 域名回源广州 COS**（国内学生/创作者首包 `20 ~ 50 ms` 且免高昂国际加速流量费），**严禁**将 COS 全球加速域名直接暴露给终端播放；
  - **Worker 上传写入侧**：Phase 0 先实测香港 SCF 直连广州 COS 普通公网域名上传 100KB MP3 的耗时与成功率（预期 `30 ~ 80 ms` 且零加速费）；仅当实测丢包超标时，才仅对 Worker 写入端点启用 COS 全球加速域名。

---

## 5. 独立 `audio.` 数据库总模型 (Database Schema SSOT)

> 所有表显式使用 `audio.` Schema 前缀，与 `vipaa.` / `tread.` 完全物理隔离；主键统一 12 位短 ID（`VARCHAR(12)`，`generateShortUuid()`）；时间统一 `TIMESTAMPTZ`（UTC），统计日 `stat_date` 统一 `DATE`（北京时间 `Asia/Shanghai`）。

### 5.1 实体关系图 (ER Diagram)

```mermaid
erDiagram
    client_apps ||--o{ media_jobs : "submits"
    voice_routes ||--o{ global_audio_assets : "routes_for"
    global_audio_assets ||--o{ media_jobs : "referenced_by"
```

### 5.2 五张核心表与一表一 Mapper 映射清单

| # | 表名（`audio.`） | 对应 Mapper | 核心字段、约束与索引 |
| :-: | :--- | :--- | :--- |
| **1** | `audio.client_apps` | `ClientAppMapper` | `id VARCHAR(12) PK`、`app_code VARCHAR(48) UNIQUE NOT NULL`（如 `vipaa-prod`、`vipaa-dev`、`topeeread-prod`）、`env VARCHAR(16) NOT NULL`（`DEV`/`STAGING`/`PROD`）、`key_hash CHAR(64) UNIQUE NOT NULL`（仅存 API Key 的 SHA-256 哈希，严禁明文）、`callback_secret_current_ref VARCHAR(128) NOT NULL`、`callback_secret_previous_ref VARCHAR(128) NULL`（Two-Slot 密钥引用，平滑轮换期间业务侧同时验签新旧密钥，杜绝在途回调验签失败）、`allowed_callback_hosts JSONB NOT NULL DEFAULT '[]'`（防 SSRF 白名单主机数组）、`daily_budget_fen INT NOT NULL`（`DEV`/`STAGING` 独立小额封顶，如 `500` 即 `¥5/日`）、`status VARCHAR(16) NOT NULL DEFAULT 'ACTIVE'`（`ACTIVE`/`DISABLED`）、`created_at`、`updated_at` |
| **2** | `audio.voice_routes` | `VoiceRouteMapper` | `voice_code VARCHAR(48) PK`（逻辑音色码，如 `ZH_FEMALE_STANDARD`、`EN_FEMALE_STANDARD`）、`locale VARCHAR(16) NOT NULL`（`zh-CN`/`en-US`）、`is_default BOOLEAN NOT NULL DEFAULT FALSE`、`enabled BOOLEAN NOT NULL DEFAULT TRUE`、`is_experimental BOOLEAN NOT NULL DEFAULT FALSE`（测试实验音色标记，禁止污染稳定逻辑音色池）、`primary_provider VARCHAR(24) NOT NULL`（`DASHSCOPE`/`GOOGLE`）、`provider_model VARCHAR(64) NOT NULL`、`provider_voice VARCHAR(64) NOT NULL`、`fallback_provider VARCHAR(24) NULL`（预留二期）、`provider_config JSONB NOT NULL DEFAULT '{}'`、`created_at`、`updated_at`；部分唯一索引 `(locale) WHERE is_default = TRUE AND enabled = TRUE` |
| **3** | `audio.global_audio_assets` | `GlobalAudioAssetMapper` | `id VARCHAR(12) PK`、`content_hash CHAR(64) UNIQUE NOT NULL`、`revision SMALLINT NOT NULL DEFAULT 1`（运维质检重建时递增，避免覆写同名 CDN Key 导致边缘与浏览器强缓存粘滞）、`locale VARCHAR(16) NOT NULL`、`voice_code VARCHAR(48) NOT NULL`、`normalized_text TEXT NOT NULL`、`char_count INT NOT NULL`、`status VARCHAR(16) NOT NULL`（`GENERATING`/`READY`/`FAILED`/`ARCHIVED`）、`provider VARCHAR(24) NULL`（实际生成该资产的供应商）、`storage_key VARCHAR(255) NULL`（固定不可变路径 `audio/shared/{content_hash}_v{revision}.mp3`）、`public_url VARCHAR(512) NULL`（永久公网国内 CDN URL，`Cache-Control: public, max-age=31536000, immutable`）、`audio_duration_sec NUMERIC(8,2) NULL`（秒，纯 JS 全 MPEG 帧遍历累加精确计算，缺失为 `NULL`）、`last_error_code VARCHAR(64) NULL`、`last_accessed_at TIMESTAMPTZ NULL`（预留二期冷清理）、`created_at`、`updated_at`；索引 `UNIQUE (content_hash)`、`(status, last_accessed_at)` |
| **4** | `audio.media_jobs` | `MediaJobMapper` | `id VARCHAR(12) PK`、`asset_id VARCHAR(12) NULL REFERENCES audio.global_audio_assets(id) ON DELETE RESTRICT`、`content_hash CHAR(64) NOT NULL`、`app_code VARCHAR(48) NOT NULL`、`env VARCHAR(16) NOT NULL`、`business_ref VARCHAR(128) NULL`（推荐调用方预先生成并先落库的唯一业务关联键，用于消除 Callback-Before-Ack 竞态；同应用内支持按 `(app_code, business_ref)` 幂等查询）、`callback_url VARCHAR(512) NULL`（可选，生产传回调、本地不传）、`callback_status VARCHAR(16) NOT NULL DEFAULT 'SKIPPED'`（`SKIPPED`/`PENDING`/`DELIVERED`/`FAILED`）、`callback_attempts SMALLINT NOT NULL DEFAULT 0`、`trigger_mode VARCHAR(24) NOT NULL`（`BATCH_MATCH`/`SYNC_SUBMIT`/`ASYNC_WORKER`）、`status VARCHAR(16) NOT NULL`（`CACHE_HIT`/`QUEUED`/`SYNTHESIZING`/`SUCCEEDED`/`FAILED`）、`locale VARCHAR(16) NOT NULL`、`voice_code VARCHAR(48) NOT NULL`、`provider VARCHAR(24) NULL`、`input_char_count INT NOT NULL`、`audio_duration_sec NUMERIC(8,2) NULL`、`input_tokens INT NULL`、`output_tokens INT NULL`、`reserved_cost_fen INT NOT NULL DEFAULT 0`（受理入队时保守预占费用，防突发并发击穿日预算）、`estimated_cost_fen INT NOT NULL DEFAULT 0`（真实结算费用，Worker 完成后按 `actual - reserved` 做差额校正，失败/二次命中回退预占）、`error_code VARCHAR(64) NULL`、`stat_date DATE NOT NULL`（北京时间自然日）、`started_at TIMESTAMPTZ NOT NULL`、`expires_at TIMESTAMPTZ NOT NULL`（`QUEUED`/`SYNTHESIZING` 默认 `+180s`）、`completed_at TIMESTAMPTZ NULL`、`duration_ms INT NULL`、`created_at`；索引 `(stat_date, app_code, status)`、`(content_hash, created_at DESC)`、`(status, expires_at)`、部分索引 `(app_code, business_ref) WHERE business_ref IS NOT NULL` |
| **5** | `audio.daily_provider_costs` | `DailyProviderCostMapper` | `cost_date DATE NOT NULL`（北京时间）、`scope_key VARCHAR(64) NOT NULL`（生产总池记 `GLOBAL_PROD`，各非生产应用记 `APP:<app_code>`，物理隔离防 `dev` 熔断 `prod`）、`provider VARCHAR(24) NOT NULL`（`DASHSCOPE`/`GOOGLE`/`CACHE`）、`request_count INT NOT NULL DEFAULT 0`、`cache_hit_count INT NOT NULL DEFAULT 0`、`input_char_count INT NOT NULL DEFAULT 0`、`input_tokens BIGINT NOT NULL DEFAULT 0`、`output_tokens BIGINT NOT NULL DEFAULT 0`、`estimated_cost_fen INT NOT NULL DEFAULT 0`、`auto_tripped_at TIMESTAMPTZ NULL`、`updated_at TIMESTAMPTZ NOT NULL`；`PRIMARY KEY (cost_date, scope_key, provider)` |

### 5.3 迁移策略
- 独立 `db-schema/migration_v001_audio_schema.sql` 幂等初始化 `CREATE SCHEMA IF NOT EXISTS audio;` 及上述 5 张表、索引与初始 `voice_routes` 种子配置（`ZH_FEMALE_STANDARD` → 百炼、`EN_FEMALE_STANDARD` → Google TTS）；
- 严禁在 `audio.` Schema 中创建任何外键指向业务 Schema（如 `vipaa.`），保持 100% 业务无关。

---

## 6. 核心机制与 API 契约设计 (Detailed Design & API Contracts)

### 6.1 统一鉴权与对外 REST API 总览

所有外部业务调用统一挂载 `/api/media-hub/v1/...`，通过请求头 `X-App-Key: <app_secret_key>` 经 SHA-256 查 `audio.client_apps`（进程内 60s 短缓存）鉴权（严格校验 `status = 'ACTIVE'`，并发限流依托 API 网关/SCF 并发配额 + 预算预占熔断）；内部任务入口挂载 `/api/media-hub/v1/internal/...`，经 `task-relay` PSK 鉴权。

| 端点 | 方法 | 核心职责与响应码 |
| :--- | :---: | :--- |
| `/api/media-hub/v1/voices` | `GET` | Query: `locale=zh-CN\|en-US`。返回启用且非实验（`enabled = true AND is_experimental = false`）的逻辑音色列表（进程内 60s 短缓存，不透出厂商密钥）。 |
| `/api/media-hub/v1/tts/match-batch` | `POST` | 只读批量查重（单次 `1 ~ 300` 条）。单次 `WHERE content_hash = ANY($1) AND status = 'READY'` 查库，零成本返回已就绪永久公网 `audio_url` 与 `audio_duration_sec`；未命中返 `matched: false`，**严禁**入队合成。 |
| `/api/media-hub/v1/tts/jobs` | `POST` | 提交音频合成请求（推荐调用方预先生成并先落库唯一 `business_ref` 防回调竞态）。受理层先按语言规范化算指纹查 `global_audio_assets`：<br>• 命中 `READY` → **`200 OK`** 直接同步返回 `status: 'CACHE_HIT'` + 永久公网 `audio_url` + `usage`（真实消耗为 `0`），不进队列；<br>• 未命中 → 短事务内对 `daily_provider_costs` 执行**原子条件预算预占**（`WHERE estimated_cost_fen + $reserved <= $budget`，`DEV`/`STAGING` 与 `GLOBAL_PROD` 物理隔离）并落盘 `QUEUED`（`expires_at = NOW() + 180s`），释放 DB 锁后投递 `task-relay` → **`202 Accepted`** 返回 `job_id` 与 `business_ref`（投递失败立即补偿置 `FAILED` 并全额回退预占费用，返回 `503`）。 |
| `/api/media-hub/v1/tts/jobs/:jobId` | `GET` | 仅允许同一 `app_code` 查询本应用提交的任务实时状态（防跨应用越权读流水）；若发现 `status IN ('QUEUED', 'SYNTHESIZING') AND expires_at < NOW()`，惰性执行短事务翻转为 `FAILED (TTS_JOB_TIMEOUT)` 并回退预占费用后返回终态。 |
| `/api/media-hub/v1/internal/tasks/tts` | `POST` | `task-relay` 内部调度入口（PSK 鉴权）。执行二次查重（命中则全额回退 `reserved_cost_fen` 按 `CACHE_HIT` 回调）→ 多供应商路由合成 → 剥离 ID3/Xing 纯净 MP3 帧拼接 + 全帧精确算时长 + 魔数有效校验 → 上传广州 COS `audio/shared/{content_hash}_v{revision}.mp3` → 短事务终态落盘并按 `(actual - reserved)` 做费用差额校正（失败全额回退）→ HMAC-SHA256 签名 Webhook 回调；任何已落库终态（含 `FAILED`）均向 `task-relay` 返回 HTTP **`200`** 终止队列静默重试。 |

### 6.2 核心 JSON 请求 / 响应与 Webhook 回调契约

#### 1. 提交合成请求 `POST /api/media-hub/v1/tts/jobs`
```json
// Request
{
  "text": "床前明月光，疑是地上霜。举头望明月，低头思故乡。",
  "locale": "zh-CN",
  "voice_code": "ZH_FEMALE_STANDARD",
  "business_ref": "vipaa:step:abc123def456",
  "callback_url": "https://api.vipaa.topee.top/api/vipaa/v1/internal/callbacks/media-hub"
}

// Response 200 OK（受理层命中公用池 READY 资产，秒级直返免配额冲正）
{
  "job_id": "job123456789",
  "status": "CACHE_HIT",
  "asset_id": "ast987654321",
  "content_hash": "e3b0c442...",
  "audio_url": "https://img.topee.top/audio/shared/e3b0c442..._v1.mp3",
  "usage": {
    "provider": "DASHSCOPE",
    "is_cache_hit": true,
    "audio_duration_sec": 6.4,
    "input_char_count": 24,
    "input_tokens": 0,
    "output_tokens": 0
  }
}

// Response 202 Accepted（未命中公用池，已投递异步队列）
{
  "job_id": "job223456789",
  "business_ref": "vipaa:step:abc123def456",
  "status": "QUEUED",
  "content_hash": "9f86d081...",
  "expires_at": "2027-01-02T15:48:00.000Z"
}
```

#### 2. Webhook 回调契约 `POST <callback_url>`
- **鉴权请求头**：
  - `X-MediaHub-Event`: `tts.job.completed` | `tts.job.failed`
  - `X-MediaHub-Job-Id`: `<job_id>`
  - `X-MediaHub-Timestamp`: Unix 秒级时间戳（业务方校验与当前时间差 `≤ 300s` 防重放）
  - `X-MediaHub-Signature`: `v1=<hex(HMAC-SHA256(callback_secret_current, "${timestamp}.${rawBody}"))>`（业务侧验签兼容 `current` 与 `previous` 两把密钥以支持无感轮换）
- **成功回调 Body（按模型实际能力透出计量项，缺失项省略）**：
```json
{
  "job_id": "job223456789",
  "business_ref": "vipaa:step:abc123def456",
  "status": "SUCCEEDED",
  "asset_id": "ast555666777",
  "content_hash": "9f86d081...",
  "audio_url": "https://img.topee.top/audio/shared/9f86d081..._v1.mp3",
  "usage": {
    "provider": "DASHSCOPE",
    "is_cache_hit": false,
    "audio_duration_sec": 8.25,
    "input_char_count": 32,
    "input_tokens": 45,
    "output_tokens": 198
  },
  "completed_at": "2027-01-02T15:45:12.400Z"
}
```
> **计量口径说明**：Google TTS 不返回 Token 计数，因此英文 Google 合成回调的 `usage` 包含 `provider: "GOOGLE"`、`is_cache_hit: false`、`audio_duration_sec`（若可解析）与 `input_char_count`，**省略** `input_tokens` 与 `output_tokens`；队列二次命中 `CACHE_HIT` 回调时 `is_cache_hit: true` 且真实消耗项归 `0`（或省略 Token 项），杜绝业务方误将零成本缓存命中计入当日 AI 成本。

- **失败回调 Body**：
```json
{
  "job_id": "job223456789",
  "business_ref": "vipaa:step:abc123def456",
  "status": "FAILED",
  "content_hash": "9f86d081...",
  "error_code": "PROVIDER_SYNTHESIS_FAILED",
  "completed_at": "2027-01-02T15:45:30.100Z"
}
```

### 6.3 按语言规范化、英文 Google SSML 与防污染护栏

1. **按语言规范化（`normalizeByLocale(text, locale)`）**：
   - `zh-CN`：`NFKC` → `trim()` → 折叠连续空白为单空格，**保留中文标点与原字**；
   - `en-*`：`trim()` → `toLowerCase()` → 折叠连续空白为单空格 → 仅剥离句末连续 `.`、`,` 与尾部空格（**保留 `?`、`!` 语调符号**）；
   - `content_hash = SHA-256("${locale}\0${voiceCode}\0${normalizedText}")`（64 位小写 Hex，**不含 `provider` 名称**，确保未来切换供应商继续复用旧缓存）。
2. **英文 Google TTS 经验 SSML 模板（传承自 TopeeRead 实测参数）**：
   - 先对原始文本执行 XML 5 字符转义（`& < > " '`）；
   - 按 `trimmed.includes(' ')` 区分句子与单词：
     - 句子：`rate = 85%`、`breakTime = 80ms`；
     - 单词（末尾自动补句号 `.`）：`ch/tch/dge/sh` 结尾 → `85% / 150ms`；`p/t/k/d/g/b` 结尾 → `90% / 120ms`；其他单词 → `90% / 80ms`；
   - 统一包裹 `<speak><break time="20ms"/><prosody rate="${rate}">${content}</prosody><break time="${breakTime}"/></speak>` 调用 `TextToSpeechClient.synthesizeSpeech`（`audioEncoding: 'MP3'`）。
3. **纯 JS MP3 帧级拼接、精确时长与跨环境防污染硬锁**：
   - **纯 JS 帧级拼接（零 FFmpeg）**：分段合成产出多个 MP3 Buffer 时，必须解析并剥离每段首尾的 `ID3v2 / ID3v1` 标签与 `Xing / Info` VBR 帧头，仅拼接纯净 MPEG 音频帧，彻底消除 iOS Safari 播放进度条停留在第一段或提前截断的缺陷；
   - **全帧精确时长**：`audio_duration_sec` 必须通过遍历拼接后全部有效 MPEG 帧累加 `samplesPerFrame / sampleRate` 精确计算（约 60 行纯 JS 无依赖），严禁按“首帧比特率 × 总字节数”在 VBR MP3 上粗算；无法识别有效 MPEG 帧时直接判定为无效音频拒绝落盘；
   - **防 Mock 污染强守卫**：严禁生产/共享部署实例开启任何 `MOCK_TTS` 环境变量（启动强守卫：检测到 Mock 开关连接共享库/公网桶直接拒绝启动）；
   - **不可变版本路径与并发守卫**：`UPSERT` 严格带 `DO UPDATE SET status = 'GENERATING', revision = CASE WHEN audio.global_audio_assets.status = 'ARCHIVED' THEN audio.global_audio_assets.revision + 1 ELSE audio.global_audio_assets.revision END, updated_at = NOW() WHERE audio.global_audio_assets.status IN ('FAILED', 'ARCHIVED')`（绝不覆写 `READY` 资产；重建时递增 `revision` 产出全新 `audio/shared/{content_hash}_v{revision}.mp3` 瞬间穿透 CDN 与浏览器强缓存）；终态作业更新带 `WHERE id = $1 AND status IN ('QUEUED', 'SYNTHESIZING')` 防重复回调双计成本。

### 6.4 Vipaa 既有 `M0B` 平滑演进契约（对接蓝图 · 防回调竞态）
- `media-hub` 上线后，Vipaa 现有 `vipaa-core/src/modules/tts/SharedTtsService.ts` 仅需切换为调用 `media-hub` HTTP 契约（由 `vipaa-backend` 注入 `MediaHubClient`）：
  1. 导入/发布批量匹配 → 调用 `POST /api/media-hub/v1/tts/match-batch`，命中直接保存永久公网 `audio_url`；
  2. **手动选音色触发（先落库 `business_ref` 再发请求，根治 Callback-Before-Ack 竞态）**：Vipaa 先生成唯一 `business_ref`（如 `vipaa:step:<stepId>:<shortId>`）并在本地短事务中预写为步骤在途引用，再调用 `POST /api/media-hub/v1/tts/jobs`（附 `business_ref` 与 Vipaa 回调端点）：
     - 若返回 `200 CACHE_HIT`：免扣 Vipaa 创作者 50 次配额、直接绑定公网 `audio_url` 秒级就绪；
     - 若返回 `202 QUEUED`：扣减 1 次配额并保持 `GENERATING`；无论 Webhook 回调是在 `202` 响应之前还是之后到达，Vipaa 回调端点均优先按 `business_ref` 幂等落盘公网 `audio_url`，并按回调 `usage` 累加 Vipaa 侧的 `daily_global_ai_costs`；
  3. 前端 `GroupTasksView.vue` 点击音频图标直接同步播放公网国内 CDN `audio_url`（省去 180s 签名往返，彻底根治 iOS Safari 异步播放拦截）。

---

## 7. 风险、监控与回滚方案 (Risks, Observability & Rollback)

| 风险 | 影响 | 概率 | 缓解措施 |
| :--- | :---: | :---: | :--- |
| 香港 SCF 跨公网连广州 PG 突发扩容打爆连接数或空连接被 NAT 掐断 | 高 | 中 | 单 SCF 实例严格 `pg.Pool({ max: 2~3, keepAlive: true, idleTimeoutMillis: 15000 })` + SCF 最大并发上限；`client_apps`/`voice_routes` 进程内 60s 短缓存压低跨境 SQL 往返；使用仅授 `audio.` 权限的独立 DB 账号 + 强制 `sslmode=require`。 |
| 突发并发在 Worker 未回调前击穿 `DEV`/`PROD` 日预算，或回调早于 `202` 响应到达导致丢单 | 高 | 中 | 受理入队同短事务原子预占 `reserved_cost_fen`（`WHERE estimated + reserved <= budget`），Worker 完成做 `delta` 校正、失败/二次命中回退；业务方先落库 `business_ref` 再发请求，回调按 `business_ref` 幂等合并终态。 |
| 香港 SCF 函数单次执行超时低于业务 `180s` 或跨境回调抖动 | 高 | 低 | SCF Worker 超时统一配 `240s ~ 300s`；Webhook 指数退避重试 3 次 + 业务侧 `GET /tts/jobs/:jobId` + `expires_at (+180s)` 惰性超时自愈。 |
| 恶意或配置错误提交内网 `callback_url` 引发 SSRF | 高 | 低 | 强制校验 `callback_url` 协议为 `https:` 且主机名精确命中 `client_apps.allowed_callback_hosts` 白名单，禁止解析到私有网段 IP（`10.0.0.0/8`、`127.0.0.0/8`、`169.254.0.0/16`、`172.16.0.0/12`、`192.168.0.0/16`）。 |
| 瑕疵音频重建后因 CDN / 浏览器强缓存导致旧音频粘滞，或长文 MP3 拼接在 iOS 提前截断 | 高 | 中 | 资产重建递增 `revision` 产出全新不可变路径 `audio/shared/{content_hash}_v{revision}.mp3` 瞬间穿透缓存；分段合成剥离 ID3/Xing 仅拼纯净 MPEG 帧并全帧遍历精确算时长。 |

- **监控指标（`@topeetop/telemetry-core` Stdout JSON）**：各 `app_code` 与各 `provider` 的日调用量、缓存命中率（`CACHE_HIT / total`）、P95 合成耗时、合成失败率（按错误码分组）、Webhook 回调 1 次成功率与最终失败率、`GLOBAL_PROD` 与各非生产环境当日预估费用占比。
- **回滚策略**：
  - 路由回滚：修改 `audio.voice_routes.primary_provider` 即可秒级将某语言切回旧供应商（历史缓存不受影响）；
  - 业务回滚：Vipaa 接入切换由环境变量开关控制，异常时秒级切回 Vipaa 内置直连模式；
  - 容器回滚：香港 SCF 保留上一稳定镜像版本一键回退；`audio.` Schema 迁移坚持纯前向增量。

---

## 8. 测试策略与实施计划 (Testing & Implementation Plan)

### 8.1 测试策略
- **单元测试（Jest + DI `mockDb`，覆盖率 `> 85%`）**：
  - 规范化纯函数：中文保留标点、英文小写 + 去句末 `.`/`,` 但保留 `?`/`!`、不同语言/音色不撞 Hash；
  - 英文 Google SSML 构造器：XML 特殊字符转义、句子 `85%/80ms`、单词自动加句号及摩擦音/爆破音/普通单词三档参数全覆盖；
  - 编排与状态守卫：受理命中 `200 CACHE_HIT` 零费用直返、未命中原子预算预占 + `202` 入队、投递失败补偿回退预占、`180s` 惰性超时回退预占、Worker 完成 `delta` 费用校正、`UPSERT` 不覆盖 `READY` 且 `ARCHIVED` 重建递增 `revision` 产出新 `_v{revision}.mp3` 路径、终态 `WHERE status IN (...)` 幂等防双计成本；
  - 纯 JS MP3 帧处理：剥离多段 `ID3v2 / ID3v1 / Xing / Info` 拼接纯净 MPEG 帧、全帧遍历精确计算 VBR/CBR `audio_duration_sec`、拦截空/伪造非 MPEG 字节流；
  - 隔离与安全：`DEV` 突发并发预占不突破自身预算且绝不熔断 `PROD`、非法/私网 `callback_url` SSRF 拦截、HMAC-SHA256 Two-Slot 密钥平滑验签、`business_ref` 先落库抗 Callback-Before-Ack 竞态。
- **集成测试**：完整模拟 `POST /tts/jobs` → TaskRelay 调 `/internal/tasks/tts` → 回调早于 `202` 响应到达的竞态验证 + 回调验签与 `usage` 字段校验（百炼含 Token、Google 省略 Token、`CACHE_HIT` 真实消耗为 0）。
- **香港 SCF 实网冒烟**：上线前在香港 SCF 实测连广州 PG RTT（验证 `8~25ms` 基线）、直连广州 COS 普通公网上传 100KB MP3（评估是否无需开写入加速）、中文古诗（百炼）+ 英文单词/句子（Google TTS）端到端合成、国内 CDN 播放与国内回调耗时。

### 8.2 分阶段实施计划
1. **Phase 0（香港 SCF ↔ 广州 PG/COS 连通性与音色验证 · 1d）**：验证香港 SCF 跨公网 TLS 连广州 PG 延迟（确认独立 `audio.` 最小权限账号）、香港 SCF 直连广州 COS 普通公网上传耗时、直连阿里云百炼 WebSocket 与 Google Cloud TTS `v1beta1` 成功率，以及首期中英文逻辑音色底层映射与 MP3 帧结构校验。
2. **Phase 1（独立仓库脚手架与 `audio.` 5 表迁移 · 2d）**：初始化 `media-hub` 仓库（Fastify + Zod + `@topeetop/shared-core` + `@topeetop/telemetry-core`），落盘 `migration_v001_audio_schema.sql` 与 5 个 DI Mapper 及单测。
3. **Phase 2（多供应商路由、编排与签名回调 · 3d）**：实现 `AudioNormalizationService`、`DashScopeTtsAdapter`、`GoogleTtsAdapter`（含经验 SSML）、`MediaHubTtsService`、`WebhookDispatcherService` 及全套 API 路由与单测/集成测试。
4. **Phase 3（香港 SCF 部署与 Vipaa 接入切换 · 2d）**：构建 `node:20-alpine` Zero-Install 镜像部署香港 SCF，完成实网冒烟；在 Vipaa 侧新增 `MediaHubClient` 与回调接收端点实现平滑切流。
5. **Phase 4（`[二期]` 取代 `media-smith`）**：迁入 TopeeRead 整篇 `timepoints` 与 FFmpeg 媒体加工（独立计算池）、主备供应商自动降级，并正式下线 `media-smith`。

---

## 9. 安全设计强制检查清单 (Security Checklist — 对齐 `TDD_STANDARDS.md §3`)

- [x] **1. 防越权 (IDOR)**：所有对外端点强校验 `X-App-Key` 映射到唯一 `app_code`；`GET /tts/jobs/:jobId` 强制附加 `AND app_code = $currentAppCode` 过滤；跨公网连接广州 PG 使用仅授 `audio.` Schema 权限的独立最小权限账号（零权访问 `vipaa.` / `tauth.`）并强制 `sslmode=require`；接入应用零权限删除 `global_audio_assets`。
- [x] **2. OpenAPI / 服务间安全**：`audio.client_apps` 仅存储 API Key 的 SHA-256 哈希（严禁明文入库），配套网关并发限流与 `media_jobs` 全量调用审计；内部任务端点经 `task-relay` PSK 校验；Webhook 回调采用 HMAC-SHA256 Two-Slot 平滑轮换签名 + 300 秒时间戳防重放 + 主机名白名单防 SSRF。
- [x] **3. AI 成本熔断**：`daily_provider_costs` 按北京时间自然日对 `GLOBAL_PROD` 与各非生产 `APP:<app_code>` 物理隔离，受理入队即原子预占 `reserved_cost_fen` 杜绝突发并发击穿预算，Worker 完成精确 `delta` 校正（失败回退）；全站熔断时仍放行零成本 `CACHE_HIT` 复用。
- [x] **4. 媒体隐私与合规边界**：明确本服务仅承载非敏感公开可复用的示范朗读音频（严禁接入未成年人原声录音与手写隐私照片）；对象存储采用 64 位不可预测不可变路径（`audio/shared/{content_hash}_v{revision}.mp3`），对外播放走国内 CDN 回源广州 COS 并关闭存储桶目录列表；严禁 Mock 或无效非 MPEG 音频写入公用池。
- [x] **5. 日志脱敏**：统一接入 `@topeetop/telemetry-core` 与深拷贝脱敏，严禁明文打印 `X-App-Key`、百炼 Key、GCP Service Account JSON、Webhook 签名密钥或原始二进制音频 Base64。
- [x] **6. 数据一致性**：跨公网写操作均采用毫秒级短事务 + 小连接池（`max: 2~3`、`idleTimeoutMillis: 15000`），严禁跨百炼/Google TTS/Webhook HTTP 调用持 DB 锁；`global_audio_assets` 通过 `UNIQUE (content_hash)` + `WHERE status IN ('FAILED', 'ARCHIVED')` 守卫防覆写 `READY` 且重建递增 `revision`；`media_jobs` 终态带 `WHERE status IN ('QUEUED', 'SYNTHESIZING')` 幂等防双计费用；业务先落库 `business_ref` 根治 Callback-Before-Ack 竞态；`expires_at (+180s)` 惰性超时杜绝僵死挂起。
