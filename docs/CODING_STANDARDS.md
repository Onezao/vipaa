# Vipaa 工程与编码规范 (Coding Standards)

> **铁律**：按 `docs/CONTEXT_MAP.md` 按需抽取章节，严禁整份加载。

## 1. Monorepo 模块划分与依赖红线 (Module Positioning & Architecture)

采用 npm workspaces 单仓四包 + 独立 DB 迁移目录：

- **`@topeetop/vipaa-core` (`vipaa-core/`)**：纯领域与数据核心库。承载 `BaseMapper` / `*Mapper.ts`、领域 Service、间隔重复复习曲线引擎、语音背诵拼音对齐与 Diff 引擎、Zod 契约与 `ApiError`。**严禁出现中文字符串**，严禁依赖 Fastify 或 Vue。
- **`@topeetop/vipaa-backend` (`vipaa-backend/`)**：Fastify HTTP API 服务与 AI 批改网关（本地端口 `8080`）。负责路由、鉴权、参数校验、调用 `vipaa-core` 及外部 AI 模型网关（ASR / VLM）。
- **`@topeetop/vipaa-worker` (`vipaa-worker/`)**：后台异步任务与批处理服务（本地端口 `8082`）。负责 TTS 示范音频预生成、定时复习提醒投递、每日学习汇总与 AI 成本聚合。
- **`@topeetop/vipaa-frontend` (`vipaa-frontend/`)**：Vue 3 + Pinia + TDesign + Tailwind CSS PWA 前端（本地端口 `5174`）。
- **`db-schema/`**：PostgreSQL 物理表结构与版本化幂等迁移脚本（`migration_vXXX.sql`）。

**跨包依赖红线**：跨包导入必须使用 `@topeetop/*` 包名，严禁使用相对路径（如 `../../vipaa-core/...`）穿透包边界。

## 2. 后端分层与 Mapper 绝对隔离模型 (Backend Architecture)

### 2.1 一表一 Mapper 与 DI 铁律

- **SQL 绝对隔离**：所有 SQL 语句只能写在 `vipaa-core/src/db/*Mapper.ts` 中，严禁在 Controller / Route / Service 中直接拼接或执行 SQL。
- **Mapper 调用边界（仅限 Service 调用）**：`*Mapper.ts` 只能被 `Service` 层调用，**严禁**在 Controller / Route / Worker Handler / 脚本等非 Service 层绕过 Service 直接实例化或调用 Mapper（单测除外）。
- **一表一 Mapper**：每张核心表对应独立 Mapper 类，统一继承 `BaseMapper`，且构造函数支持 `constructor(db?: DatabaseService)` 依赖注入。
- **单测隔离**：单元测试必须通过构造函数 DI 注入 `mockDb`，严禁模块级劫持数据库连接池。
- **零自建连接池**：数据库连接统一复用 `@topeetop/shared-core` 提供的 `DatabaseService`。
- **事务边界**：跨表写操作必须在 Service 层通过显式事务句柄协调，并在 Mapper 方法中透传可选事务 client。

## 3. 数据库设计与建模规范 (Database Conventions)

### 3.1 单 Schema 显式前缀

- Vipaa 独占 PostgreSQL Schema：`vipaa.`。
- 所有 DDL 与 DML 中的表名必须显式携带 `vipaa.` 前缀（如 `vipaa.task_groups`、`vipaa.tasks`、`vipaa.review_schedules`），禁止依赖默认 `search_path`。

### 3.2 12 位短 ID 规范

- 所有业务表主键强制使用 `VARCHAR(12)`，由 `@topeetop/shared-core` 的 `generateShortUuid()` 生成。
- **严禁**使用 `SERIAL` / `BIGSERIAL` 自增主键或 36 位标准 UUID。

### 3.3 账号体系复用

- 账号身份与认证强制复用 `@topeetop/auth-core`（共享账号底座），**严禁**在 `vipaa.` Schema 下自建 `accounts` 表或存储密码哈希。
- 业务表通过 `account_id VARCHAR(12)` 关联主体（纯单账号 UGC 模式，不维护多孩档案或督学绑定表）。

### 3.4 时间、JSONB 与留痕规范

- 所有时间字段统一使用 `TIMESTAMPTZ`（UTC 存储，业务自然日切分、配额重置与前端渲染统一固定按北京时间 `UTC+8` / `Asia/Shanghai`，严禁支持用户切换其他时区）。
- 任务内容载荷（`payload`）、AI 原始批改响应（`ai_raw_result`）使用 `JSONB`，且必须通过 Zod Schema 校验。
- 人工覆写必须保留 `manual_override BOOLEAN DEFAULT FALSE` 及覆写操作人/时间，严禁覆盖原始 AI 评分。

### 3.5 版本化幂等迁移同步

- 所有 DDL 变更必须写入 `db-schema/migration_vXXX.sql`，保证可重复执行（`CREATE TABLE IF NOT EXISTS` / `ADD COLUMN IF NOT EXISTS`）。
- 修改 `db-schema/` 后，本地联调或启动服务前必须先确认本地库已执行最新迁移脚本。

## 4. REST API、入参校验与双语错误码治理 (REST API & Error Handling)

### 4.1 路由前缀与版本

- 业务 API 统一前缀 `/api/v1/...`（如 `/api/v1/recite/check`、`/api/v1/vision/dictation/check`、`/api/v1/vision/blanks/check`）。
- OpenAPI 外部推送接口统一前缀 `/openapi/v1/...`，使用独立 API Key 鉴权与速率限制。

### 4.2 Zod 强校验

- 所有外部入参（HTTP Body / Query / Params、JSON/YAML 导入任务组、环境变量）必须使用 `zod` 做严格 Schema 校验。
- 任务组导入校验失败时，返回精确字段路径与错误原因，便于内容生产方与外部 AI Agent 自动修正。

### 4.3 `vipaa-core` 零中文与大写错误码

- `vipaa-core` 与后端抛出的 `ApiError` 必须使用**全英文描述 + 大写下划线错误码**（如 `TASK_GROUP_NOT_FOUND`、`AI_DAILY_QUOTA_EXCEEDED`、`INVALID_SUBSCRIPTION_CODE`）。
- 严禁在 `vipaa-core` 中硬编码中文提示；用户可读文案由前端 `vue-i18n` 按错误码映射。

### 4.4 权限校验与防越权 (IDOR)

- 权限校验必须在 Service 层闭环。
- 查询、修改、删除任何归属用户的资源（待办队列、打卡记录、原声录音、手写原图、创作任务组、API Key）时，SQL 必须物理强制附加 `account_id` 归属条件。

## 5. 文件上传与多媒体存储规范 (File Upload & Storage)

- 示范朗读音频（TTS）、学生背诵原声录音、手写默写/答题照片统一存储于对象存储（S3 / R2 / COS 兼容接口，使用 `@aws-sdk/client-s3` + `@aws-sdk/s3-request-presigner`）。
- 优先使用预签名 URL（Presigned PUT/GET）直传与受控读取，避免大体积媒体流长期阻塞 API 进程；私有学习媒体（录音/手写图）禁止公开桶匿名访问。

## 6. 云原生遥测、结构化日志与异步任务中转 (Telemetry & Task Relay)

- 结构化日志与链路追踪接入 `@topeetop/telemetry-core`。
- **日志脱敏红线**：输出日志前必须对 `password`、`token`、`secret`、`key`、`api_key`、`authorization`、`cookie`、`credential` 等敏感字段深拷贝脱敏。
- 异步长任务（TTS 预生成、定时复习推送、批量导入后处理）通过 `@topeetop/task-relay-client` 派发给 `vipaa-worker` 执行，避免阻塞主请求。

## 7. 运维、部署与构建安全规范 (DevOps & Build Protection)

### 7.1 本地端口与资源释放

- 本地开发端口：`vipaa-frontend` = `5174`、`vipaa-backend` = `8080`、`vipaa-worker` = `8082`。
- 本地联调/验证结束后必须立即释放占用端口（`lsof -ti :PORT | xargs kill -9`）。

### 7.2 版权头、混淆与零安装镜像

- 所有自研 `.ts` / `.js` / `.vue` 文件第一行固定版权头：
  `/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */`
- 后端与 Worker 生产构建必须经过 `esbuild --minify` + `javascript-obfuscator` 混淆，并剥离 SourceMap。
- 容器镜像强制采用 `node:20-alpine` Zero-Install 模式（CI 侧组装产物与生产依赖，容器内严禁运行 `npm install`）；CI 构建第一步执行 `npx google-artifactregistry-auth`。

## 8. 前端工程、双轨制路由与多角色场域隔离规范 (Frontend Architecture & Routing Standards)

- 技术栈固定：Vue 3 (`<script setup lang="ts">`) + Pinia + Vue Router 4 + `vue-i18n` + TDesign + Tailwind CSS + `vite-plugin-pwa`。
- 路由按功能域清晰分组（`/home`、`/library`、`/create`、`/me`、`/records`、`/study/*`、`/admin/*`、`/auth/*`），并配合路由守卫校验登录态与权限。
- 状态管理（Pinia）与端侧离线持久化（IndexedDB）解耦，API 请求统一经封装客户端处理 `ApiError` 错误码与鉴权刷新。
- **原型视觉与交互对齐（Mandatory）**：实现或重构 `vipaa-frontend/src/views/**/*.vue` 页面时，**必须参考对应 `prototype/*.html` 的 UI 效果**（页面骨架、顶栏/底栏显隐、卡片层级、筛选胶囊、空态与抽屉交互、按钮紧致高度 B 方案），并与 `DESIGN.md` §2–§8 及 `docs/GLOSSARY.md` 保持一致；严禁脱离已封板原型自行重新发明布局或交互形态。
