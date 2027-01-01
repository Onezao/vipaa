# Vipaa (智能学习助手 PWA) Project Guidelines (Local)

> **[MANDATORY] 强制合规指令**:
>
> 1. 开工前先查 **[docs/CONTEXT_MAP.md](./docs/CONTEXT_MAP.md)**，按任务类型只读命中章节；**严禁整份加载** `DESIGN.md`、`docs/BUSINESS_RULES.md`、`docs/CODING_STANDARDS.md`、`docs/prd/m*.md`。需要抽取章节时用 `./scripts/doc-section.sh <file> <heading>`，或按 `rg` 命中行用 offset/limit 读取；仅当任务跨域时才扩展相邻章节。
> 2. 完成后必须执行**举证式自检**：逐条核对 §1 红线与 CONTEXT_MAP 指定章节；前端附 `npm run audit:ui --workspace=@topeetop/vipaa-frontend`，后端附 `npm run audit:conventions` + `npm test --workspace=...` / `npm run build --workspace=...` 结果。未自检不得声称完成。

---

## 1. 核心红线与自动路由 (Red Lines & Asset Routing)

- **数据访问红线**：SQL 仅可写在 `vipaa-core/src/db/*Mapper.ts`；一表一 Mapper；Mapper 继承 `BaseMapper` 且支持 `constructor(db?: DatabaseService)`；单测必须 DI `mockDb`，严禁模块级劫持连接。零自建连接池；单 Schema `vipaa.`（SQL 显式前缀）；12 位短 ID (`generateShortUuid`, `VARCHAR(12)`)，严禁 `SERIAL` / 36 位 UUID；`vipaa-core` 零中文，统一英文 `ApiError` + 大写错误码。详见 `docs/CODING_STANDARDS.md` §2–§4。
- **业务与 AI 批改红线**：
  - **账号底座复用**：强制复用 `@topeetop/auth-core`，严禁自建 `accounts` / 密码表；用户资源查询强制带归属隔离过滤（防 IDOR）。
  - **语音背诵听音核对防脑补**：调用 `qwen-audio-3.1-understanding` 时，标准原文**仅可由服务端固定提示词模板**下发（要求逐字还原实际发音），**严禁客户端传入原文**；**只取模型转写文本**判分，模型自带的比对结论 / 分数不得采信；判分必须经「文本清洗 → 拼音级对齐（含多音字覆写）→ Diff」。
  - **AI 误判人工覆写**：AI 批改结果页固定提供「人工通过 / 标记已掌握」入口（仅 `20% <= 准确率 < 85%` 开放，`<20%` 或静音隐藏），落库保留 `manual_override: true` 标记供学习者本人复盘，严禁篡改原始 AI 评分与原声/原图证据。
  - **内容热更新不丢进度**：修正任务文案/错别字时默认保留学生既有复习进度与打卡记录。
  - **AI 配额与熔断**：强制执行单学生每日 AI 批改配额与全站每日成本熔断阈值。详见 `docs/BUSINESS_RULES.md` §1–§4。
  - **全局时区红线**：业务自然日切分（今日待办、复习到期判定、学习热力图、每日 AI 配额重置）与前端时间展示**全局统一固定为北京时间（`UTC+8` / `Asia/Shanghai`）**，**严禁**提供或允许用户修改为其他时区（数据库存储层仍用 `TIMESTAMPTZ` UTC）。
- **样式与国际化红线**：前端 100% Tailwind CSS，严禁手写 CSS、`<style>` 块或独立 `.css` 文件；全站强制中英文双语 i18n（`zh-CN` / `en-US`）。详见 `DESIGN.md` §4 与 §6。
- **实体生命周期 SSOT**：全实体状态机、字段锁定、留痕与留存唯一归口 `docs/prd/m*.md`；跨实体操作由触发方列【跨实体同事务联动清单】，宿主方只加入边指针，禁止复述。核心学习进度与复习状态机见 `docs/BUSINESS_RULES.md` §3。
- **资产与 Skill 物理强绑定（零手动声明，按路径自动分流）**：

| 目标路径 | 执行方式 | 强制规范 / 技能 |
|---|---|---|
| `docs/prd/**.md` | 主会话内联 | 必须声明【已激活 write-prd 规范】；AC 可量化、禁技术/SQL/代码、业务闭环 |
| `prototype/**.html` | `invoke_subagent` 派发 `Prototype-Designer` | 高质感、100% Tailwind、真实 Mock、390×812、`DESIGN.md` + `ui-ux-pro-max`；**严禁依赖 Google 静态资源，外部 CDN 仅允许 `https://cdn.tailwindcss.com` 与 `https://unpkg.com/lucide@latest`**；完成后 Node.js VM 语法校验并交付 |
| `docs/guides/**` | 自动 | `docs/USER_GUIDE_STANDARDS.md` + `writing-documentation-with-diataxis` (`write-guide`)；`.html` 同步 `frontend-design`，单文件零服务器 |
| `docs/tdd/**/*.md` | 自动 | `docs/TDD_STANDARDS.md` + `technical-design-doc-creator`；禁止私自替换选型；文末附自检表 |
| 业务源码 / 迁移脚本（`.ts` / `.vue` / `.sql`，不论改动行数） | 自动（严禁主会话内联直改） | `subagent-driven-development`（先读 `SKILL.md`、实施子代理 + 独立 Reviewer 复核、补/改单测、`npm run audit:conventions` + `npm test` + `npm run build`、架构自检）；仍受 §3 Git 门禁约束 |
| PRD + 原型同一需求 | 两阶段 | **Docs First**：主会话先 PRD 封板，再派发 Prototype；禁止原型发明业务逻辑 |

---

## 2. 架构与本地端口

- **Monorepo**：`vipaa-frontend`（Vue 3 / Pinia / TDesign / Tailwind PWA）、`vipaa-backend`（Fastify HTTP API + AI 批改网关）、`vipaa-worker`（TTS 音频预生成 / 定时复习队列与提醒 / 配额统计批处理）、`vipaa-core`（Mapper / Service / 复习曲线算法 / 拼音对齐引擎）、`db-schema`（`migration_vxxx.sql`）。跨包必须用 `@topeetop/*`，禁止 `../../packages/...`。详见 `docs/CODING_STANDARDS.md` §1。
- **端口**（与 Dream 隔离避免冲突）：`5174` frontend · `8080` backend · `8082` worker。
- **资源释放**：本地验证完成后必须立即 `lsof -ti :PORT | xargs kill -9` 释放端口，严禁在会话退出/收尾时仍占用。

---

## 3. 开发工作流与门禁

- **Docs First**：改核心逻辑/状态机/数据结构前，先更新设计文档与规范，获批后再写代码。
- **Vue 页面门禁**：改 `vipaa-frontend/src/views/**/*.vue` 前必须读 `DESIGN.md` §7/§8、`docs/GLOSSARY.md` 与对应 `prototype/*.html`；弹窗/抽屉/表单必须复用 `components/ui/` 的基础组件；收尾必须通过 `npm run audit:ui --workspace=@topeetop/vipaa-frontend`（含禁用视图内手写 `fixed inset-0`）。
- **DB 迁移同步**：改 `db-schema/` 后、启动本地服务或联调前，必须确认本地库已执行最新 `migration_vxxx.sql`（详见 `docs/CODING_STANDARDS.md` §3.5）。
- **Git 门禁**：重大重构/中大型功能必须提醒用户建 `feat/*` 或 `refactor/*` 分支，禁止直接大规模提交 `main`；使用 Conventional Commits（`feat:` / `fix:` / `refactor:` / `chore:` / `docs:`）；**未经用户确认严禁执行 `git add` / `commit` / `push` / `tag`**。
- **Core 版本联动门禁**：调用通用 `git-master`（或准备提交/打 Tag）前，必须先执行 `npm run core:check`；若 `vipaa-core/src/**/*.ts`、构建配置或 `vipaa-core/package.json` 元数据自上次升版以来有变动，或下游依赖不一致，必须先执行 `npm run core:sync` 递增 `vipaa-core` 版本并同步更新 `vipaa-backend`、`vipaa-worker` 与根 `package-lock.json`。
- **依赖同步**：修改 `package.json` 后必须调用 `dependency-sync`。
- **规范文档同步门禁**：修改 `DESIGN.md`、`docs/BUSINESS_RULES.md`、`docs/ENGINEERING_PLAYBOOK.md`、`docs/CODING_STANDARDS.md`、`docs/TDD_STANDARDS.md`、`docs/GLOSSARY.md`、`docs/USER_GUIDE_STANDARDS.md`、`docs/prd/*.md`、`docs/tdd/*.md` 的章节标题或编号后，必须同步更新 `docs/CONTEXT_MAP.md`，并在收尾前运行 `npm run docs:check`；未通过不得声称完成。
- **构建/测试命令顺序**：必须 `npm run build --workspace=...` / `npm test --workspace=...`，禁止 `npm --workspace=... run build`。

### Token 成本与上下文治理 (Token Budget & Context Governance)

- 开工前冻结 scope / AC / 非目标；中途变更先更新 brief/PRD/TDD 再继续。
- 执行强度：**凡涉及 `.ts` / `.vue` / `.sql` 业务源码与迁移脚本，不论改动行数多少，一律走 `subagent-driven-development`（实施子代理 + 独立 Reviewer 复核），严禁主会话内联直改**；仅纯文档 / 配置的机械改动（≤3 文件、无风险域）可主会话内联并做一次复核。中型 2–3 个任务，每任务最多 1 实施 + 1 复核；高风险/跨域执行完整 `subagent-driven-development`。
- 风险域优先：AI 批改判分与熔断、复习曲线调度、权限/OpenAPI Key、状态机、DB 迁移、缓存边界、跨包契约一律按高风险。
- 未获用户明确授权不得降档；档位与授权记入 SDD 台账。
- **大文件分批写入**：当需要生成或更新体积较大的文件（如长篇 PRD、TDD、大型原型或复杂文档）时，可按逻辑章节分批写入，避免单次输出超限或中断。
- 子代理/输出/台账/会话细则见 [`docs/SDD_GOVERNANCE.md`](./docs/SDD_GOVERNANCE.md)。
- **构建安全**：后端生产构建必须经 `esbuild --minify` + `javascript-obfuscator`；镜像采用 `node:20-alpine` Zero-Install（容器内禁止 `npm install`）；构建第一步 `npx google-artifactregistry-auth`。所有 `.ts/.js/.vue` 顶部固定版权头：`/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */`（详见 `docs/CODING_STANDARDS.md` §7.2）。

---

## 4. 本地 Skills & 快捷指令

- **db / psql** → `database-ops`（从 `tmp/local_env.dev` 取 `DB_URL`）
- **deploy** → `deployment-ops`（本地组装、容器验证、云端部署）
- **auth** → `npm-auth-handler`（刷新 GCP 私有仓库认证）
- **copyright** → `copyright-guard`（版权头审计与补全）
- **prd / write-prd** → `write-prd`（强制管辖 `docs/prd/`）

---

## 5. 全局 Skills 映射

- **design / tdd** → `technical-design-doc-creator`
- **prototype** → `prototype` + `ui-ux-pro-max`（强制管辖 `prototype/`）
- **ui / ux** → `ui-ux-pro-max`（辅助 `DESIGN.md` 配色、排版、交互与可访问性设计）
- **implement** → `subagent-driven-development`（多子代理 TDD、单测与复核；受 §1 源码路由约束）
- **write-guide** → `writing-documentation-with-diataxis`

---

## 6. 权威规范索引

按 **[docs/CONTEXT_MAP.md](./docs/CONTEXT_MAP.md)** 精确取章节，**严禁整份加载**。

| 领域 | 文档 | 用途 |
|---|---|---|
| 术语 | `docs/GLOSSARY.md` | 标准中文词、英文 UI 对照、禁用词 |
| 视觉交互 | `DESIGN.md` | 角色工作台、设计令牌、热力图色彩、Tailwind、PWA、i18n |
| 架构编码 | `docs/CODING_STANDARDS.md` | Monorepo、C/S/M、DI、Schema/短 ID、Zod、ApiError、S3、Telemetry、构建、测试门禁 |
| 工程目录与测试 | `docs/ENGINEERING_PLAYBOOK.md` | 通用 Monorepo 目录、分层边界、全栈命名、四层测试、静态门禁（零业务耦合） |
| TDD 选型 | `docs/TDD_STANDARDS.md` | DB、缓存、PWA、AI 模型网关、异步/定时、i18n、安全设计 |
| 业务规则 | `docs/BUSINESS_RULES.md` | 任务模型、复习曲线引擎、AI 批改与人工覆写、配额熔断与统计边界 |
| 用户手册 | `docs/USER_GUIDE_STANDARDS.md` | 读者视角、零技术词、流程图、单文件 HTML |

> `docs/Prd-v1.md` 为初期立项总览草案；后续拆分落地后，现行业务基准 = `docs/BUSINESS_RULES.md` + `docs/prd/m*.md`。
