# Vipaa 任务→规范精确取用地图 (Context Map)

> **用法**：先按任务类型定位下表，只读“精确章节”，再按需扩展相邻小节。抽取单个章节：`./scripts/doc-section.sh <file> <heading>`。
> **铁律**：本表是路由，不是阅读清单。**严禁整份加载** `DESIGN.md`、`docs/BUSINESS_RULES.md`、`docs/CODING_STANDARDS.md`、`docs/prd/m*.md` 或 `docs/tdd/*.md`；单次只取命中章节。

| 任务类型 | 必读精确章节 | 按需扩展 / 门禁 |
|---|---|---|
| **UI / 前端页面** | `DESIGN.md` §2（Design Tokens）、§3（热力图色彩）、§4（Tailwind/组件）、§6（i18n）、§7（文案）、§8（容器/页面骨架）；`docs/tdd/tdd_01_frontend_pwa_shell.md` §4–§5（前端外壳/PWA 硬保护/草稿/计时/注册表）；`docs/GLOSSARY.md` §1–§4；对应 `prototype/*.html`；对应模块 PRD 的页面/交互章节 | `DESIGN.md` §1（角色工作台）、§5（PWA）；`docs/CODING_STANDARDS.md` §8（前端路由）；复用 `components/ui/*`；`npm run audit:ui --workspace=@topeetop/vipaa-frontend` |
| **后端 API / Service** | `docs/CODING_STANDARDS.md` §2（C/S/M、Mapper、DI、Port/Workflow）、§3（DB/Schema/ID）、§4（REST/Zod/ApiError/IDOR）；对应模块 PRD §4 + §6（AC）；对应 `docs/tdd/*.md` 的接口/DB 小节 | `docs/ENGINEERING_PLAYBOOK.md` §2–§5（目录/边界/命名/测试）；`docs/CODING_STANDARDS.md` §5（媒体存储）、§6（Telemetry/TaskRelay）、§7.1（端口）、§9（测试门禁）；`subagent-driven-development`；`npm run audit:conventions` / `npm test` / `npm run build --workspace=...` |
| **复习曲线 / 批改引擎** | `docs/BUSINESS_RULES.md` §1（业务红线）、§2（任务模型）、§3（复习曲线与状态机）、§4（AI 批改与人工覆写）、§5（配额与风控）；`docs/tdd/tdd_m2_review_queue_and_study.md` §4–§5（今日待办/状态机/防假掌握）；`docs/tdd/recite_asr_api_tech_spec.md`；`docs/tdd/vision_grading_api_tech_spec.md`；对应模块 PRD | `docs/CODING_STANDARDS.md` §2（事务）、§3.2（12 位 ID）；语音转写仅服务端模板可下发原文且只取转写文本判分、保留 `manual_override` 原始证据 |
| **DB / Migration** | `docs/CODING_STANDARDS.md` §3.1–§3.5；`docs/tdd/tdd_00_platform_and_schema.md` §5（全站 15 表总模型）；`db-schema/migration_vxxx.sql`；`docs/BUSINESS_RULES.md` §1 | `docs/CODING_STANDARDS.md` §2.1（一表一 Mapper）；启动服务前确认迁移已执行 |
| **Auth / 账号 / OpenAPI Key** | `docs/prd/m0a_auth_and_account.md` §4、§6；`docs/tdd/tdd_00_platform_and_schema.md` §6.1（auth-core 集成）；`docs/BUSINESS_RULES.md` §1（隔离与权限）、§5（限流与审计）；`docs/CODING_STANDARDS.md` §3.3、§4.4 | `DESIGN.md` §1；`docs/GLOSSARY.md` §1；`docs/prd/m0_pwa_install_and_update.md` §4、§6；复用 `@topeetop/auth-core`；禁止自建 accounts/密码表 |
| **Bug-fix / Debug** | **先读失败测试/堆栈与相关源码**；`docs/CODING_STANDARDS.md` §2、§4、§6；仅当规则不清时查对应 `docs/BUSINESS_RULES.md` / `docs/tdd/*.md` 小节 | `docs/ENGINEERING_PLAYBOOK.md` §5（四层测试规范）；`bug-hunter` / `test-fixer`；必须补/改测试并跑 `npm run audit:conventions` + `npm test --workspace=...`；改源码走 `subagent-driven-development` |
| **Docs / PRD** | `write-prd` 规范；对应 `docs/prd/m*.md` §4（流程）、§5（用户故事）、§6（AC）；`docs/GLOSSARY.md` §1–§4 | 核心学习/AI 规则加 `docs/BUSINESS_RULES.md` §1–§5；已落盘子 PRD：`docs/prd/m0_workspace_and_home.md`、`docs/prd/m0_pwa_install_and_update.md`、`docs/prd/m0a_auth_and_account.md`、`docs/prd/m1_content_and_distribution.md`、`docs/prd/m2_review_queue_and_study.md`、`docs/prd/m3_ai_grading_and_override.md`、`docs/prd/m4_stats_and_records.md`；修改 `docs/prd/` 必须声明【已激活 write-prd 规范】 |
| **Prototype** | `prototype` 技能；`DESIGN.md` §2/§3/§4/§7/§8；对应模块 PRD 的页面章节；现有 `prototype/*.html` 模式 | 必须 `invoke_subagent` 派发 `Prototype-Designer`；100% Tailwind、390×812、Node.js VM 语法校验 |
| **TDD 文档** | `docs/TDD_STANDARDS.md` §1（三层 7 份归档规范）、§2（技术选型与能力注册表）、§3（安全清单）、§4（关联文档）；对应模块 PRD §4 + §6；`docs/CODING_STANDARDS.md` 章节 | `technical-design-doc-creator`；禁止私自替换选型；已落盘 TDD：`docs/tdd/tdd_00_platform_and_schema.md`、`docs/tdd/tdd_01_frontend_pwa_shell.md`、`docs/tdd/tdd_m1_content_and_distribution.md`、`docs/tdd/tdd_m2_review_queue_and_study.md`、`docs/tdd/tdd_m4_stats_and_records.md`、`docs/tdd/recite_asr_api_tech_spec.md`、`docs/tdd/vision_grading_api_tech_spec.md`；文末附本地架构自检表 |
| **用户手册** | `docs/USER_GUIDE_STANDARDS.md` §1–§4；`docs/GLOSSARY.md` §1–§4；对应模块 PRD §4 + §6 | `write-guide`（`writing-documentation-with-diataxis`）；生成 `.html` 时同步 `frontend-design` |
| **目录 / 命名 / 测试规范** | `docs/ENGINEERING_PLAYBOOK.md` §1–§6（通用 Monorepo 目录、分层边界、全栈命名、四层测试、静态门禁）；`docs/CODING_STANDARDS.md` §1、§2、§9（Vipaa 落地约束与命令） | 新项目复用可直接复制 `docs/ENGINEERING_PLAYBOOK.md`；提交前按需执行 `npm run audit:conventions` 与 `npm run docs:check` |
| **任何任务（执行策略）** | `GEMINI.md` §3「Token 成本与上下文治理」 | 按风险档位选择内联 / SDD；子代理 brief/report、台账与会话阈值见 `docs/SDD_GOVERNANCE.md` |

**维护**：章节号以标题文字为准；修改被引用文档的章节标题或编号后，必须同步更新本表，并在收尾前运行 `npm run docs:check`；未通过不得声称完成。禁止在本表复制规范正文。
