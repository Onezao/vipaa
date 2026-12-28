/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

# Vipaa 工程与编码规范 (Engineering & Coding Standards)

本文档是 Vipaa（智能学习助手 PWA）技术研发的**项目专属工程架构与编码唯一真相源（Single Source of Truth）**。收敛整合了 Monorepo 模块边界、依赖红线、分层模型与 Mapper 绝对隔离、数据库设计与短 ID 规约、REST API 与 Zod 校验、ApiError 错误码治理、媒体预签名上传与端侧预处理、云原生遥测与异步中转、构建混淆与运维部署、以及前端路由与原型对齐规范。

> **跨项目通用底座**：各包内部目录职责（`adapters` / `composition` / `plugins` / `middlewares` / `routes` / `jobs` / `types` / `modules`）、全栈文件与符号命名速查表、以及四层测试金字塔规范已抽离沉淀至零业务耦合的 **[ENGINEERING_PLAYBOOK.md](./ENGINEERING_PLAYBOOK.md)**，新项目可直接复用；Vipaa 本仓在本文档 §1、§2、§9 中明确项目级映射与收敛约束。

> **TL;DR（6 行速览）**
> 1. Monorepo 四包隔离；跨包只用 `@topeetop/*`，禁止相对跨包引用。
> 2. SQL 只写在 `vipaa-core/src/db/*Mapper.ts`；一表一 Mapper；`BaseMapper` + DI；零自建连接池；Controller/Route/Worker 严禁越级调 Mapper。
> 3. 单 Schema `vipaa.`；12 位短 ID (`generateShortUuid`)；复用 `@topeetop/auth-core`；全局固定北京时间 `UTC+8`。
> 4. REST + 两道 Zod；`ApiError` 全英文 + 大写错误码；前端 `vue-i18n` 拦截翻译。
> 5. S3 预签名直传（学习录音/手写图私有桶受控访问）；`telemetry-core` stdout 脱敏；TaskRelay + 静态 Cron 清单异步调度。
> 6. 生产构建混淆 + Zero-Install；全仓统一版权头；`npm run audit:conventions` 静态门禁护航。

---

## 1. Monorepo 模块划分与依赖红线 (Module Positioning & Architecture)

系统基于 npm workspaces Monorepo 架构，实现前端外壳、业务 API 与 AI 批改网关、独立批处理执行器与共享领域核心的物理隔离：

```text
vipaa/
├── vipaa-frontend/             # 前端 PWA 应用 (Vue 3 + Vite + Pinia + Tailwind CSS + TDesign)
│   └── src/{api,layouts,views,components,composables,stores,router,i18n,pwa,types,utils}/
├── vipaa-backend/              # 核心业务 HTTP API 服务与 AI 批改网关 (Fastify Node.js)
│   └── src/{app.ts,config,composition,plugins,middlewares,adapters,routes,controllers,types}/
├── vipaa-worker/               # 独立无状态批处理与异步任务执行器 (TTS 预生成、媒体清理、注销补偿、定时统计)
│   └── src/{index.ts,app.ts,scheduler.ts,config,composition,adapters,jobs,routes,types}/
├── vipaa-core/                 # 领域核心与数据共享库 (@topeetop/vipaa-core)
│   ├── src/db/                 # 统一数据访问层 (一表一 Mapper 唯一真相源)
│   ├── src/types/              # L0 叶子类型 (供 db/ Mapper 直接引用，阻断循环依赖)
│   └── src/modules/            # L1-L5 无环分层领域模块 (shared/、account/、content/、study/、grading/、stats/、workflows/)
├── db-schema/                  # PostgreSQL 结构定义与版本化幂等迁移脚本 (migration_vXXX.sql)
├── deploy/                     # Dockerfile、Cloud Build、静态 Cron 清单与规范审计脚本
├── scripts/                    # 仓库级工程治理脚本 (core:check / docs:check / db:check-migrations)
├── e2e-live/                   # Playwright 端到端活体测试 (setup/smoke/security/journeys)
└── docs/                       # PRD、TDD、设计系统与工程规范
```

> 各包内部子目录的完整职责对照与易混目录区分（如 `plugins/` vs `middlewares/`、`adapters/` vs `composition/`、`core/src/types/` vs `core/src/modules/<domain>/*.types.ts`），见 **[ENGINEERING_PLAYBOOK.md §2](./ENGINEERING_PLAYBOOK.md#2-各应用内部目录规范与职责说明-package-directory-standards)**。

### 1.1 核心应用定位与职责

- **`@topeetop/vipaa-frontend` (`vipaa-frontend/`)**：
  - 纯静态 PWA 前端交互外壳（本地端口 `5174`）。承载学习待办、任务库、创作导入、个人中心、历史记录、专注学习运行器（语音背诵/拍图默写/填空）与管理后台视图。
  - **UI 分层与组件职责**：采用 `tdesign-mobile-vue` / `tdesign-vue-next` 承担底层交互原语，通过 `vipaa-frontend/src/style.css` 唯一 `:root --td-*` Design Token 覆盖层对齐品牌规范，并以 `src/components/ui/` 下统一前缀的 `App*.vue` 基础原语（如 `AppDialog.vue`、`AppHeader.vue`、`AppSheet.vue`、`AppTabBar.vue`）锁定与 `prototype/*.html` 的 1:1 视觉一致。
  - **红线**：严禁包含敏感密钥；严禁直连数据库；**100% Tailwind CSS，所有 `.vue` 文件严格保持零 `<style>` 块与零自定义 CSS 规则**（`src/style.css` 仅允许 `@tailwind` 指令与 `:root --td-*` 变量赋值）；无显式白名单防护严禁使用 `v-html`。
- **`@topeetop/vipaa-backend` (`vipaa-backend/`)**：
  - 主业务 HTTP API 服务与 AI 批改网关（本地端口 `8080`）。负责 Zod 强校验、路由分发、JWT / OpenAPI Key 鉴权、Controller 响应包装以及通过 Adapter 对接外部 AI 模型网关（ASR / VLM）、S3 与 TaskRelay。
  - **红线**：严格执行 `Route -> Controller -> Service/Workflow -> Mapper` 分层架构；**严禁在 Route / Controller / Service 中直接书写 SQL 语句**；严禁在 HTTP 请求线程中同步执行耗时过长的批量 TTS 生成或全站批处理。
- **`@topeetop/vipaa-worker` (`vipaa-worker/`)**：
  - 独立无状态批处理与异步任务执行器（本地端口 `8082`）。由外部调度器（`deploy/vipaa-worker/cron-jobs.sample.json` / 生产 `cron-jobs.json`）与 TaskRelay 通过验签 HTTP 请求驱动，**严禁进程内使用 `node-cron` 或裸定时器**。承担 TTS 示范音频预生成、私有学习媒体过期清理、账号注销异步补偿、定时复习提醒与每日学习/AI 成本汇总。
  - **红线**：严禁对外暴露公网业务 HTTP 接口（仅限 `/health` 与验签 `/internal/jobs/*` 及异步任务回调）；严禁在 Worker 内直接写 SQL 或绕过 Service 调用 Mapper。
- **`@topeetop/vipaa-core` (`vipaa-core/`)**：
  - 系统业务逻辑与数据访问的唯一核心。收敛全部数据库表专属 Mapper（一表一 Mapper）、核心领域 Services（账号生命周期、任务组与订阅、间隔重复复习曲线引擎、AI 配额与熔断、能力注册表 `CapabilityRegistry`、语音背诵拼音对齐与 Diff 引擎、拍图批改处理、学习统计与记录查询）、实体与 Zod 契约。供 `vipaa-backend` 与 `vipaa-worker` 共同依赖。
  - **红线**：严禁依赖 Fastify 或 Vue 等上层框架，严禁启动定时器或直接读 `process.env`；**语言中立铁律**：严禁硬编码中文字符串（Zod 报错、ApiError 诊断消息统一为英文 + 大写错误码）。
- **`db-schema/` (数据库唯一真相源)**：
  - 管理单 Schema `vipaa.` 下的物理表结构与幂等版本化迁移脚本（`migration_vXXX.sql`）。

### 1.2 跨包引用准则与依赖红线

1. **严禁深层相对路径**：跨包导入必须使用 `@topeetop/*` 作用域包名，严禁使用 `../../vipaa-core/...` 等相对路径穿透包边界。
2. **强制统一 `@topeetop/` 作用域包名**：
   - `@topeetop/vipaa-core`：本项目专属领域与数据核心；
   - `@topeetop/shared-core`：数据库服务（`DatabaseService`、连接池与事务管理）、12 位短 ID 生成器（`generateShortUuid`）、`ApiError`；
   - `@topeetop/auth-core`：JWT 鉴权与共享账号体系底座；
   - `@topeetop/security-core`：数据加密、防篡改签名；
   - `@topeetop/sse-core` / `@topeetop/sse-client`：实时推送与状态通知；`@topeetop/delivery-client`：邮件/消息派发；
   - `@topeetop/task-relay-client`：异步任务中转与回调结案；
   - `@topeetop/telemetry-core`：云原生结构化日志与链路追踪；
   - `@topeetop/env-secure-conf`：配置动态解密与 Schema 注入。
3. **禁止循环依赖**：包与包之间、`vipaa-core/src/modules/` 各分层之间严禁形成循环依赖。
4. **单向依赖原则**：底层 Shared 库严禁依赖上层业务应用；`vipaa-core` 严禁依赖 `vipaa-backend`、`vipaa-worker` 或 `vipaa-frontend`。

---

## 2. 后端分层与 Mapper 绝对隔离模型 (Backend Architecture)

严格执行 **`Route (+ Middleware) -> Controller -> Service / Workflow -> Mapper`** 分层架构（外部能力与跨模块核验经 **`Port <- Adapter`** 反转接入）：

### 2.1 Mapper 职责与隔离红线

- **一表一 Mapper**：每张核心表对应一个独立 Mapper 类，**统一且唯一存放在 `vipaa-core/src/db/*Mapper.ts`**（如 `TaskGroupMapper.ts`、`TaskMapper.ts`、`TaskStepMapper.ts`、`TaskProgressMapper.ts`、`AttemptRecordMapper.ts`、`DailyAiQuotaMapper.ts` 等）。
- **SQL 绝对隔离**：**所有 SQL 语句（`SELECT/INSERT/UPDATE/DELETE`）必须且只能编写在 `vipaa-core/src/db/*Mapper.ts` 中**。严禁在 Route、Controller、Service、Workflow 或 Worker Handler 中拼接或执行任何 SQL 片段。
- **写操作归属权**：单表的写入操作必须且只能由对应的表 Mapper 执行。
- **联表只读查询**：允许在 Mapper 中通过 `LEFT JOIN / INNER JOIN` 关联其他表进行只读 DTO 组装，但严禁跨表写入。
- **只读分析 Mapper（例外）**：跨模块只读聚合分析（如学习热力图、每日汇总报表）可由不拥有任何表的只读 Mapper 承载，文件仍必须位于 `vipaa-core/src/db/*Mapper.ts`、继承 `BaseMapper` 并支持注入 `DatabaseService`；该类 Mapper **严禁包含任何写操作**，业务表写操作仍只归其表 Mapper。
- **Mapper 调用边界（仅限 Service / Workflow 调用）**：`*Mapper.ts` 只能被 `vipaa-core` 的 Service / Workflow 层调用，**严禁**在 Controller / Route / Worker Handler / 脚本等非 Service 层绕过 Service 直接实例化或调用 Mapper（单测除外）。

### 2.2 数据库连接池与依赖注入 (DatabaseService & BaseMapper)

- **零自建连接池铁律**：严禁在项目源码中手写 `new Pool(...)`、连接事件监听或重写连接池生命周期逻辑。必须且只能统一委托使用 `@topeetop/shared-core` 的 `DatabaseService`。
- **BaseMapper 继承与构造函数注入 (DI)**：
  - 所有表 Mapper 必须继承 `BaseMapper`，构造函数必须支持注入 `DatabaseService`（`constructor(db?: DatabaseService) { super(db); }`）。
  - **事务分流**：若方法传入可选 `client: PoolClient`，直接通过 `client.query(...)` 执行，确保原子性与行级排他锁（`SELECT ... FOR UPDATE`）；
  - **跨表事务编排**：Service / Workflow 层跨表事务统一通过 `DatabaseService.executeTx(client => ...)` 编排，并在回调内将同一 `client: PoolClient` 透传给相关 Mapper；**严禁在数据库事务回调内调用外部 HTTP / AI 模型（ASR/VLM/TTS）/ S3 / 邮件接口**。
  - **独立查询分流**：优先通过注入的 `this.db.executeQuery` 执行；未注入时平滑回退至全局单例。
- **白盒单测标准**：单元测试必须通过构造函数直接传入 `mockDb: jest.Mocked<DatabaseService>`，严禁使用模块级劫持（Monkey Patching）。
- **Mapper 测试覆盖分级**：
  - **无需机械覆盖**：简单单表 `INSERT` / `findById` 等直白 CRUD 不强制补写 `mockDb` 单测（避免制造虚假覆盖率）；
  - **强制覆盖范围**：凡涉及**动态 `WHERE` 拼接、游标分页（Keyset）、`UNNEST` 批量绑定、多表 `JOIN` 聚合、条件乐观锁 `UPDATE`** 的核心 Mapper 方法，必须在 `vipaa-core/tests/unit/` 验证入参拼装与行映射，并优先在 `vipaa-core/tests/integration/*.int.test.ts` 真实 PostgreSQL 中验证 SQL 语法与约束。

### 2.3 Service 职责

- 负责单领域复杂业务编排、状态机流转（间隔重复复习曲线、防假掌握回退、请假冻结）、能力注册表（`CapabilityRegistry`）调度与拼音 Diff 引擎计算；
- 负责通过 `DatabaseService.executeTx` 控制单域跨表事务（透传同一 `PoolClient`，事务内禁外部 IO）；
- 负责 IDOR 纵深防越权校验与第二道 Zod 入参校验；
- **红线**：严禁依赖 Fastify `request/reply` 等 HTTP 对象，严禁直接书写 SQL，严禁硬编码中文。

### 2.4 Controller 职责

- 仅负责从 `FastifyRequest` 解析上下文（`request.user` / `traceId` / Header）、组装 `ActorContext` 调用 Service / Workflow、以及包装统一响应信封与 HTTP 状态码；
- **红线**：严禁包含复杂业务逻辑、事务控制或直接触碰数据库；**严禁在 Controller 中直接注入或调用 `*Mapper`（含列表/详情只读聚合查询，均须下沉至 `vipaa-core` 的 Domain Service 或 `*QueryService`）**。

### 2.5 跨领域协作：Port 端口反转、Adapter 与 L5 Workflow

- **外部网关与跨模块只读核验（Port + Adapter）**：领域层在 `<domain>.types.ts` 或 `*Port.ts` 定义 `*Port` 接口（配套 `FailClosed*Stub` 防止漏注入放行），由 `vipaa-backend/src/adapters/*.adapter.ts`、`vipaa-worker/src/adapters/*.adapter.ts` 或 `vipaa-core/src/modules/workflows/*Adapter.ts` 实现（如 ASR/VLM 网关、TTS 客户端、S3 媒体签名、TaskRelay 投递）；Adapter 必须保持纯委托、零业务逻辑、不吞异常。
- **跨多领域原子写事务（L5 Workflow）**：凡单事务同时写入多个领域模块（如 AI 批改结案联动配额扣减 + 复习进度推进 + 统计累加，或账号注销联动下架 + 清理 + 审计），统一收敛在 `vipaa-core/src/modules/workflows/*Workflow.ts`，保证 L2–L4 领域模块 DAG 零反向耦合。
- **复杂子域依赖装配（Composition）**：当单域接线依赖超过普通路由规模时，拆出 `vipaa-backend/src/composition/*.composition.ts` 或 `vipaa-worker/src/composition/*.composition.ts` 工厂函数，避免 `app.ts` 膨胀并支持单测局部覆写。详细分层边界见 **[ENGINEERING_PLAYBOOK.md §3](./ENGINEERING_PLAYBOOK.md#3-后端分层职责划分与硬边界-layered-responsibilities--boundaries)**。

---

## 3. 数据库设计与建模规范 (Database Conventions)

### 3.1 单 Schema 显式前缀

- Vipaa 独占 PostgreSQL Schema：**`vipaa.`**。
- 所有 DDL 与 DML 中的表名必须显式携带 `vipaa.` 前缀（如 `vipaa.task_groups`、`vipaa.tasks`、`vipaa.task_progress`、`vipaa.attempt_records`），禁止依赖默认 `search_path`。
- 表名采用小写下划线复数形式（`snake_case`）。

### 3.2 12 位短 ID 规范

- 所有业务表主键强制使用 **`VARCHAR(12)`**，必须且只能由 `@topeetop/shared-core` 的 `generateShortUuid()` 生成。
- **严禁**使用 `SERIAL` / `BIGSERIAL` 自增主键或 36 位标准 UUID。

### 3.3 账号体系复用与防越权 (IDOR Defense)

- **账号底座复用**：账号身份与认证强制复用 `@topeetop/auth-core`（共享账号底座），**严禁**在 `vipaa.` Schema 下自建 `accounts` 表或存储密码哈希。
- **纯单账号 UGC 模型**：业务表通过 `account_id VARCHAR(12)` 关联主体（不维护多孩档案或督学绑定表）。
- **物理 IDOR 防御底线**：永远不信任前端传递的归属者 ID，统一从认证后的 `request.user.id` 获取真实 `accountId`；查询和更新用户私有数据时，SQL 必须物理包含 `account_id` 过滤条件。管理员级接口必须强制校验管理员权限，严禁向普通账号暴露。

### 3.4 时间、JSONB、留痕与并发索引规范

- **全局时区铁律**：所有时间字段统一使用 `TIMESTAMPTZ`（UTC 存储）；业务自然日切分（今日待办、复习到期判定、近 100 天学习热力图、每日 AI 配额重置）与前端时间展示**全局统一固定为北京时间（`UTC+8` / `Asia/Shanghai`）**，**严禁**提供或允许用户切换其他时区。
- **结构化载荷与留痕**：
  - 任务内容载荷（`payload`）、AI 原始批改响应（`ai_raw_result`）使用 `JSONB`，且必须通过 Zod Schema 校验。
  - AI 误判人工覆写必须保留 `manual_override BOOLEAN DEFAULT FALSE` 及覆写操作人/时间，**严禁覆盖或篡改原始 AI 评分与原声/原图证据**。
- **并发锁与事务时长控制**：AI 配额扣减、幂等键去重（`vipaa.grading_idempotency_records`）与复习进度推进持有行锁期间仅执行状态校验与落库，严禁在持锁事务中调用外部 AI 模型（ASR/VLM）或对象存储网络 IO。

### 3.5 版本化幂等迁移同步 (Migration Sync Gate)

- 所有 DDL 变更必须写入 `db-schema/migration_vXXX.sql`（建议后续增量采用 `migration_vNNN_<module>_<topic>.sql`），保证二次执行严格幂等（`CREATE TABLE IF NOT EXISTS` / `ADD COLUMN IF NOT EXISTS` / `CREATE INDEX IF NOT EXISTS`）。
- 修改 `db-schema/` 后、启动本地服务联调或执行集成验证前，**必须先通过 `database-ops` 执行最新迁移并运行 `npm run db:check-migrations` 核验冷启动与幂等性**，严禁代码已引用新列而本地库停留在旧版本。

---

## 4. REST API、入参校验与双语错误码治理 (REST API & Error Handling)

### 4.1 路由前缀、版本与统一响应格式

- **标准路由前缀（与 Dream 架构对齐）**：
  - 主业务 API 标准前缀统一规划为 **`/api/vipaa/v1/...`**（如 `/api/vipaa/v1/recite/check`、`/api/vipaa/v1/vision/dictation/check`、`/api/vipaa/v1/study/queue`）；
  - 外部推送 OpenAPI 统一前缀 **`/openapi/v1/...`**，使用独立 API Key（仅存哈希）鉴权与速率限制。
  - > **收敛状态**：`vipaa-backend` 全部业务路由已统一迁至 `/api/vipaa/v1/...`；`/api/auth/v1/*`、`/api/auth/.well-known/*`、`/health` 与 `vipaa-worker` 内部回调 `/api/v1/internal/*` 保持不变。
- **统一响应格式**：
  - 成功响应（`200 OK` / `201 Created`）：`{ "data": { ... }, "meta": { ... } }`（`meta` 按需返回分页/聚合元信息）；
  - 错误响应（`4xx` / `5xx`）：`{ "error": "<English message>", "code": "<UPPER_SNAKE_CASE>", "timestamp": "<ISO8601>", "fieldErrors"?: [...] }`。

### 4.2 两道防线入参校验契约 (Zod Validation)

1. **第一道防线（前端 UI 本地化校验）**：页面表单在客户端直接基于 `vue-i18n` 完成即时校验与错误标红，拦截无效提交。
2. **第二道防线（后端 Zod Fail-Fast + `vipaa-core` Service 入口二次兜底）**：
   - HTTP 路由通过 `zod` + `fastify-type-provider-zod` 校验 `params / querystring / body`；`vipaa-core` Service 入口使用同一份 `<domain>.types.ts` 导出的 Zod Schema 做二次防御，防止 Worker 或内部调用传入脏数据。
   - 环境变量与 JSON/YAML 任务组导入必须经 Zod 强校验；校验失败返回 `400 Bad Request`、`code: "VALIDATION_ERROR"` 及精确 `fieldErrors` 字段路径与原因，便于创作者与外部 AI Agent 自动修正。

### 4.3 `vipaa-core` 零中文与大写错误码 (ErrorCode Protocol)

遵循**“后端传标准 Code 与英文 Fallback，前端按 Code 翻译双语”**：
- `vipaa-core` 与后端严禁硬编码中文字符串；
- 业务异常统一使用 `@topeetop/shared-core` 的 `new ApiError(message, statusCode, code)` 抛出，`message` 为标准英文，`code` 为语义精准的大写下划线错误码（如 `TASK_GROUP_NOT_FOUND`、`AI_DAILY_QUOTA_EXCEEDED`、`INVALID_SUBSCRIPTION_CODE`、`SILENT_AUDIO_REJECTED`）；
- 前端网络层拦截非 2xx 响应时，优先按 `code` 通过 `vue-i18n` 映射双语提示，未匹配时安全回退至英文 `message`。

### 4.4 权限校验与防越权 (IDOR)

- 权限校验必须在 Service 层闭环。
- 查询、修改、删除任何归属用户的资源（待办队列、打卡记录、原声录音、手写原图、创作任务组、订阅记录、API Key）时，SQL 必须物理强制附加 `account_id` 归属条件。
- OpenAPI 外部推送接口的 API Key 仅存哈希（严禁明文落库），并强制独立速率限制与审计留痕。

---

## 5. 文件上传与多媒体存储规范 (File Upload & Storage)

### 5.1 客户端预签名直传架构 (Presigned URL)

所有示范朗读音频（TTS）、学生背诵原声录音、手写默写/答题照片及头像统一存储于 S3 兼容对象存储（Cloudflare R2 / AWS S3 / 腾讯云 COS，使用 `@aws-sdk/client-s3` + `@aws-sdk/s3-request-presigner`）：
1. **获取预签名 URL**：前端请求预签名上传地址（后端校验身份、配额前置与业务类型），下发短时效 `PUT` 预签名 URL；
2. **客户端直传**：前端预处理完成后直接上传至对象存储，避免大体积媒体流长期阻塞 API 进程；
3. **受控读取**：私有学习媒体（学生录音、手写照片）严禁公开桶匿名访问，统一存私有桶并通过短时效 Presigned `GET` URL（校验证据归属 `account_id` 后签发）受控读取。

### 5.2 媒体格式、端侧预处理与体积刚性约束

- **语音背诵录音**：端侧采用原生 Web Audio API 在 `<5ms` 内完成静音与 `<2s` 前置拦截（严禁引入 WASM/Rust 音频链），命中即本机阻断、不上传不扣配额；支持 `webm`/`m4a`/`ogg`/`mp3`/`wav` 直传，单次最长 5 分钟。
- **拍图默写与填空手写图**：上传前由前端客户端压缩（长边 `<= 1600px`、WebP/JPEG、单张 `<= 4MB`），服务端校验体积与 MIME；后端 VLM 糊图拦截按账号维护每日 `5` 次免扣重拍计数（北京时间 UTC+8 归零）。
- **用户头像**：支持 JPG / PNG / WebP（选图不限原图大小），前端通过 `vue-cropper` 裁切 1:1 并导出压缩图后直传。
- **示范朗读 TTS 音频**：由 `vipaa-worker` 异步预生成并落对象存储 + CDN 缓存，避免每次播放重复计费。

### 5.3 存储路径规范与数据库相对 Key 铁律

- **存储路径格式**：`vipaa/{biz_type}/{yyyy}/{mm}/{dd}/{uuid12}.{ext}`（文件名使用 12 位短 ID，杜绝中文或特殊字符破坏 URL）。
- **数据库只存相对 Key 铁律**：数据库字段（如 `avatar_key`、`media_key`、`tts_audio_key`）**严禁存储带域名的绝对 URL**，只持久化相对 Key；返回前端时按当前环境 CDN / 私有桶签名策略动态生成访问地址。

---

## 6. 云原生遥测、结构化日志与异步任务中转 (Telemetry & Task Relay)

### 6.1 统一云原生遥测系统 (`@topeetop/telemetry-core`)

- **Stdout 结构化日志**：业务代码统一向 `stdout` 输出结构化 JSON，由容器/云运行时原生捕获，零网络阻塞。
- **全链路追踪 (Trace Propagation)**：基于 W3C Trace Context 规范，在 Fastify 钩子中透传/生成 32 位 Hex `x-trace-id` 并绑定至 `telemetryContext`。
- **日志脱敏红线**：输出对象日志前必须深拷贝脱敏，以下敏感字段统一转换为 `***`：`password`、`token`、`secret`、`key`、`api_key`、`authorization`、`cookie`、`credential`、`phone`、`email`；严禁打印完整音频/图片 Base64。

### 6.2 异步任务中转与定时调度 (`@topeetop/task-relay-client` + `cron-scheduler`)

主业务 HTTP 请求线程严禁同步执行耗时批处理，且**全仓库（含 `vipaa-backend` 与 `vipaa-worker`）严禁使用进程内 `node-cron` 或裸定时器**；异步任务与周期调度统一委托给 **TaskRelay + 外部 `cron-scheduler`**：
1. **单次异步与延迟任务（`createTask`）**：TTS 示范音频预生成、账号注销异步补偿、批量导入后处理等，必须携带幂等键（`idempotencyKey`），确保所有 Worker Job 幂等可重试。
2. **全站周期性 Cron（静态清单 + `Asia/Shanghai`）**：周期任务登记在 `deploy/vipaa-worker/cron-jobs.sample.json`（生产环境对应 `cron-jobs.json`），由外部调度器按时 HTTP 触发无状态 `vipaa-worker`（如每日媒体过期清理、复习提醒推送、AI 成本与学习统计聚合）；业务进程不在启动期动态注册 cron。
3. **入站验签与响应码标准**：Worker 内部执行路由必须使用常量时间校验 `x-task-relay-token`；`200 OK` 同步完结，`202 Accepted` 进入异步回调态并须调用 `completeTask` 结案（`SUCCESS` / `EXHAUSTED`），`4xx/5xx` 触发指数退避重试。

---

## 7. 运维、部署与构建安全规范 (DevOps & Build Protection)

### 7.1 本地开发与网络端口规范

本地开发端口固定如下（与 Dream 隔离避免冲突）：
- **`5174`**：`vipaa-frontend`（Vite 开发服务）
- **`8080`**：`vipaa-backend`（Fastify HTTP API 与 AI 批改网关）
- **`8082`**：`vipaa-worker`（独立无状态批处理与任务执行器）
- **资源清理铁律**：本地启动服务验证完成后，**必须立即主动杀死进程并释放端口**（`lsof -ti :PORT | xargs kill -9`），严禁会话退出时仍占用端口。

### 7.2 生产构建安全、配置注入与版权头

- **CI 侧组装，容器内零安装 (Zero-Install)**：生产镜像基于 `node:20-alpine`，容器内**严禁运行 `npm install`**；仅打包 `dist/`、精简生产 `node_modules/` 与静态资源，严禁包含 `docs/`、`tests/`、`.env` 或源码。
- **后端与 Worker 代码混淆**：生产构建必须经过 `esbuild --minify` + `javascript-obfuscator` 混淆，并剥离 SourceMap；严禁打包 `@topeetop/*` 外部依赖。
- **配置集中注入与密文**：业务代码严禁直接访问 `process.env`，必须统一经 `config/env.config.ts`（Zod Fail-Fast 校验 + `@topeetop/env-secure-conf` 解密 `_CIPHER` 密文凭据）注入 `getConfig()`。
- **版权声明头 (Copyright Headers)**：所有自研 `.ts` / `.js` / `.vue` 源码文件首行统一固定版权头：
  `/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */`
- **私有库认证**：CI 构建第一步必须执行 `npx google-artifactregistry-auth`。

---

## 8. 前端工程、功能域路由与原型对齐规范 (Frontend Architecture & Routing Standards)

### 8.1 技术栈与目录分层

- **固定技术栈**：Vue 3（`<script setup lang="ts">`）+ Vite 6 + Pinia + Vue Router 4 + `vue-i18n`（`zh-CN` / `en-US`）+ TDesign + 100% Tailwind CSS（零 `<style>` 块）+ `vite-plugin-pwa`。
- **目标目录分层（完全对齐 `ENGINEERING_PLAYBOOK.md §2.4`）**：
  - 取消非标准 `src/core/` 目录，按职责拆归 `api/`（按域拆分 HTTP 客户端）、`pwa/`（SW 注册、更新协调、安装引导、IndexedDB 离线草稿）、`composables/`（`useStudyTimer.ts`、步骤运行器注册等）、`utils/`（媒体预处理、北京时间工具等纯函数）、`stores/`（Pinia 状态仓库）、`layouts/`、`views/`、`components/ui/`（保留现行 **`App*.vue`** 基础原语命名）、`router/`、`i18n/`、`types/`。
  - > **收敛状态**：原 `vipaa-frontend/src/core/` 已彻底清退，全部模块已按职责拆迁至 `api/`、`pwa/`、`composables/`、`utils/`；`components/ui/` 原语统一保持 `App*.vue` 命名（含 `AppFilterPills.vue`）。

### 8.2 功能域路由与状态隔离

- 路由按功能域清晰分组（`/home`、`/library`、`/create`、`/me`、`/records`、`/study/*`、`/admin/*`、`/auth/*`），配合 Vue Router 全局守卫校验登录态与管理员权限。
- 所有路由页面采用 `() => import(...)` 异步懒加载按需分包；单页面视图代码原则上控制在 300 行以内，复杂交互拆至 `components/<domain>/` 与 `composables/`。
- Pinia 状态与端侧 IndexedDB 离线草稿解耦；不同任务能力的交互步骤经 `StepRunnerRegistry` 插件化注册解耦，API 请求统一经封装客户端处理 `ApiError` 错误码与 Token 并发保活。

### 8.3 原型视觉与交互对齐 (Mandatory)

- 实现或重构 `vipaa-frontend/src/views/**/*.vue` 页面时，**必须参考对应 `prototype/*.html` 的 UI 效果**（页面骨架、顶栏/底栏显隐、卡片层级、筛选胶囊、空态与抽屉交互、按钮紧致高度 B 方案），并与 `DESIGN.md` §2–§8 及 `docs/GLOSSARY.md` 保持一致；严禁脱离已封板原型自行重新发明布局或交互形态。
- 弹窗/抽屉/表单必须复用 `components/ui/` 下的 `App*.vue` 基础原语，收尾必须通过 `npm run audit:ui --workspace=@topeetop/vipaa-frontend`。

---

## 9. 目录命名与四层测试规范 (Directory Naming & Testing Conventions)

Vipaa 严格遵循 **[ENGINEERING_PLAYBOOK.md §4–§6](./ENGINEERING_PLAYBOOK.md#4-全栈命名规范速查表-naming-conventions)** 的全栈命名规约、四层测试金字塔与静态门禁体系，本节记录 Vipaa 仓库的收敛约束与执行命令矩阵：

### 9.1 新增与重构代码收敛铁律

- **禁止在 `src/__tests__/` 新建测试**：所有单测与路由测试统一归口各包 `tests/` 目录（`vipaa-core/tests/unit/`、`vipaa-backend/tests/unit/` 与 `vipaa-backend/tests/routes/`、`vipaa-worker/tests/unit/`、`vipaa-frontend/tests/`）。
- **角色后缀强制统一**：新增文件必须带齐角色后缀——`*.routes.ts`、`*.middleware.ts`、`*.adapter.ts`、`*.plugin.ts`、`*.composition.ts`、`*.job.ts`、`*.config.ts`；新增领域模块目录必须使用英文业务语义名（如 `modules/content/`、`modules/study/`、`modules/grading/`，禁止 `m0/`/`m1/` 等章节编号目录）。
- **测试命名一致**：单元测试与被测源码文件同名加 `.test.ts`，HTTP 注入路由测试使用 `<domain>.routes.test.ts`，真实 PostgreSQL 集成测试归口 `vipaa-core/tests/integration/NN-<topic>.int.test.ts`（日常 `npm test` 自动忽略）。
- **零例外静态门禁**：重构前 `deploy/scripts/audit-conventions.sh` 中的 17 项存量 Ratchet 白名单（Worker `env`、Backend `*Routes.ts`、Frontend `src/core/`）已全部清零，现行 CI 实行 100% 零例外强校验。

### 9.2 Vipaa 四层测试与静态门禁命令矩阵

- **L1 单元 / L2 路由契约测试**：`npm test --workspace=@topeetop/vipaa-core`（同理 `vipaa-backend` / `vipaa-worker` / `vipaa-frontend`），或根目录 `npm test`。
- **L3 真实 PostgreSQL 集成测试**：`npm run test:integration`（依托 `vipaa-core/tests/integration/` 临时库隔离执行）。
- **L4 Playwright 端到端测试**：`npm run test:e2e:live`（真环境活体测试位于 `e2e-live/`，按项目过滤 `test:e2e:live:smoke` / `test:e2e:live:security` / `test:e2e:live:journeys`，类型检查 `test:e2e:live:typecheck`；Playwright 自动拉起并回收 frontend/backend/worker/stub 进程与 `vipaa_e2e_*` 临时库，依赖本地 PostgreSQL `127.0.0.1:5432` 与 Playwright Chromium 缓存；现行前端 Mock E2E 保留在 `vipaa-frontend/e2e/`，在 `vipaa-frontend/` 下运行 `npx playwright test`）。
- **仓库级静态门禁**：
  - 工程规范全量扫描：`npm run audit:conventions`（即 `bash deploy/scripts/audit-conventions.sh`，覆盖 SQL 隔离、`process.env` 隔离、版权头、零自建 `new Pool`、禁跨包相对路径、`core:check`、禁 `src/__tests__/`、禁 Controller 直引 Mapper、强制角色后缀）；
  - 前端样式与原语审计：`npm run audit:ui --workspace=@topeetop/vipaa-frontend`；
  - 规范索引与迁移门禁：`npm run docs:check`、`npm run db:check-migrations`、`npm run db:check-schema-drift`。
