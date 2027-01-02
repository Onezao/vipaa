/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

# Vipaa 待办与需求排期清单 (TODO & Phase 2 Backlog)

> **定位**：汇总一期收尾高优先级待办（P0）与二期功能总览看板（Phase 2A–2D）；详细业务规则、状态机与验收标准以各模块 `docs/prd/m*.md` 为唯一归口（SSOT），本文件不重复抄写长篇规格。

---

## P0 — 一期收尾高优先级待办（联调与上线前必做）

- [ ] **语音转写改用音频理解模型（听音核对）**（关联：[docs/AI_MODELS.md §2.1](./AI_MODELS.md) · [recite_asr_api_tech_spec.md §5.2 E / §5.4 / §9.2 Phase 5](./tdd/recite_asr_api_tech_spec.md) · [m3 §4.1 / AC-M3-02](./prd/m3_ai_grading_and_override.md)）
  - 代码已落地（2027-01-01）：`qwen-audio-3.1-understanding` + 服务端听音核对提示词（含标准原文，仅服务端注入）；只取 `transcription` 判分；配额权威时长改为服务端解析音频容器；模糊音开关接入判分；前端按魔数归一上传 MIME；结果页展示「实际听到」与错字拼音、口音差异提示；`e2e-live` stub / 样本 / 安全用例已改造并通过（45 项全量两轮）。
  - 已完成单价核对与本地配置（2027-01-01：输入 `6` 元 / 百万 tokens、输出 `2.7` 元 / 百万 tokens）；待办：真实录音样本上线前最终抽检；纯 ASR 回退开关 `VOICE_RECITE_TRANSCRIBE_MODE=PLAIN_ASR` 演练。

- [ ] **共享平台服务对接配置（TaskRelay / Cron / Delivery）**（关联：[deploy/platform/README.md](../deploy/platform/README.md) · [cron-jobs.sample.json](../deploy/vipaa-worker/cron-jobs.sample.json) · [internalAuth.ts](../vipaa-worker/src/plugins/internalAuth.ts)）
  - 已备好配置模板：[task-relay-queues.sample.json](../deploy/platform/task-relay-queues.sample.json)、[task-relay-tenants.sample.json](../deploy/platform/task-relay-tenants.sample.json)、[cron-jobs.sample.json](../deploy/vipaa-worker/cron-jobs.sample.json) 与对接清单；待线上填入真实域名与 `*_CIPHER` 密文。
- [ ] **外部 AI 与对象存储适配器装配**（关联：[docs/AI_MODELS.md](./AI_MODELS.md) · [vipaa-worker/src/adapters/dashscopeTts.adapter.ts](../vipaa-worker/src/adapters/dashscopeTts.adapter.ts)）
  - 代码已装配完成（百炼音频理解 `qwen-audio-3.1-understanding` + 听音核对提示词 + 拼音对齐、纯 ASR 回退 `fun-asr-flash-2026-06-15`、VLM `qwen3.8-flash`、WS TTS `qwen-audio-3.1-tts-flash`，音频按魔数识别容器）。
  - 待上线注入真实凭据：`DASHSCOPE_API_KEY_CIPHER` 与国内私有 OSS/COS 凭据（`S3_BUCKET` / `S3_REGION` / `S3_ENDPOINT` / `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY_CIPHER`）。
- [x] **开箱种子数据与前端剩余二级页面 / 真实 API 联调**
  - 已新增 `db-schema/migration_v003_starter_seed.sql`（2 套 10+ 适龄开箱任务组）。
  - 已补齐创作者二级页（`GroupTasksView` / `GroupCodesView` / `GroupPreviewView`）、任务库详情页（`LibraryDetailView`）、我的设置子页（`ProfileSettingsView` / `StudySettingsView` / `SecuritySettingsView`）、学习记录详情抽屉，并接入 Pinia 真实 API Store 层；已移除未使用的 `tdesign-vue-next` 并同步锁文件。
- [x] **前端学习闭环接线（首页今日待办 + 沉浸学习页会话）**（关联：[m0 §4](./prd/m0_workspace_and_home.md) · [m2 §4 / §9](./prd/m2_review_queue_and_study.md) · [m3 §4](./prd/m3_ai_grading_and_override.md) · [tdd_m2 §5.1](./tdd/tdd_m2_review_queue_and_study.md) · [tdd_01 §5.4–§5.6](./tdd/tdd_01_frontend_pwa_shell.md)）
  - 已实现：`HomeView` 接 `GET /study/today-queue` 与 `GET /stats/overview?days=14`（进度 / 有效时长 / 连续天数 / 14 天热力条 / 待复习与今日新学分区 / 开始下一项 / 加练一组 / 订阅码兑换）；新增后端只读 `GET /api/vipaa/v1/study/tasks/:taskId`（创建者或有效订阅可读，热删任务 404，不返回答案字段）；`/study/:taskId` 会话容器（`StudySessionView.vue`）接管受控化 `StudyView.vue`，完成语音与拍图批改（预签名直传 → 提交批改 → 结果/进度提示/下次复习日期/书写评级 → 人工通过 → 再练 / 下一项 / 移至队尾）与 30s 有效时长心跳补报；任务库详情「开始学习」跳该组今日待办首项；修正 `VisionGradingRunner` 糊图高亮 1-based/0-based 索引错位；`vipaa-core` 升至 `0.1.10`。
  - 已补充 `e2e-live` 3 条 UI 级语音 / 拍图闭环用例（`journeys/j9-study-ui.spec.ts`：语音 100% 达标 + 下一项回首页、50 分 → 人工通过、拍图 100% + 糊图 422 高亮重拍）与新接口 401 / 403 / 404 安全用例（`security/01-authn`、`security/02-idor`）。
  - 未接（PRD 一期缺口，后续补）：离线草稿与恢复条；配额耗尽 / 熔断降级自查与同一题当日连续 2 次 `< 20%` 自查；剩余配额展示（需新增只读配额接口）；任务库篇目清单与单篇自由练习（[m1 §4.4](./prd/m1_content_and_distribution.md) 第 2 条 / [m2 §4.3](./prd/m2_review_queue_and_study.md)）；首页体验卡「一键加入并开练」；记录页「立即重练」；任务卡菜单「移至队尾」；示范音频 TTS 读 URL；录音 5 分钟自动停止与 10MB 提交前阻断（AC-M3-01）；「重新加入复习」；登录态持久化；Firefox `audio/webm` 录音（对象存储白名单未含）。
- [ ] **基于生成音频时长计算单题预计耗时 & 背诵录音 1.5 倍自动停止**（关联：[m0b](./prd/m0b_shared_tts_audio.md) · [m1 §9.2](./prd/m1_content_and_distribution.md) · [m3 §4.1 / AC-M3-01](./prd/m3_ai_grading_and_override.md)）
  - 单题的预计耗时（`estimated_duration_sec`）根据已生成/绑定的示范朗读音频秒数计算（无音频或无法解析时长时回退既有估算逻辑）。
  - 学习者背诵录音时，达到该预计秒数的 **1.5 倍**即自动停止录音并提示可提交（与现有单次 5 分钟硬上限取较小值）。
- [ ] **生产构建验证与分支合并**
  - 已补齐 Zero-Install Dockerfile（backend/worker/frontend）与 `scripts/build-prod-obfuscated.mjs`，并验证 `esbuild --minify` + `javascript-obfuscator` 双包打包混淆通过（零 SourceMap）。
  - 待用户确认后合并当前特性分支回 `main`（并按需执行 `npm run core:sync`）。
- [x] **L3 / L4 自动化测试补齐**（关联：[ENGINEERING_PLAYBOOK.md §5](./ENGINEERING_PLAYBOOK.md) · [CODING_STANDARDS.md §9](./CODING_STANDARDS.md)）
  - **L3 真实 PostgreSQL 集成测试**：已补齐 `vipaa-core/jest.integration.config.js`、`vipaa-core/tests/integration/helpers/{pgTestHarness,seedFactory}.ts` 及 5 个按序执行的 `NN-*.int.test.ts`（53 用例，覆盖迁移、Mapper SQL、事务并发与 IDOR 隔离）；回归暴露并修复 PostgreSQL DATE 列被解析为 JS `Date` 的缺陷（`BaseMapper.ts` 统一返回 `YYYY-MM-DD` 字符串）。
  - **L4 真环境 Playwright E2E 测试**：已补齐 `e2e-live/{setup,fixtures,helpers,smoke,security,journeys}`、`playwright.config.ts` 与根 `test:e2e:live*` 脚本（43 用例：setup 3 + smoke 7 / security 19 / journeys 14，覆盖登录、越权、AI 红线、创作、订阅、语音背诵闭环、拍照识别、TTS 合成与统计记录，并含 UI 级学习闭环：首页今日待办 → 学习页录音/拍图 → 结果/人工通过 → 下一项回首页）；Playwright 自动拉起并回收 frontend/backend/worker/stub 进程与 `vipaa_e2e_*` 临时库，登录走真实 `@topeetop/auth-core`，ASR/VLM/TTS/S3 上游为本地确定性 stub。

---

## Phase 2A — 学习体验与留存刚需（低治理成本）

- [ ] **语文 / 英语逐句跟读播放器**（关联：[Prd-v1.md §12.1](./Prd-v1.md) · [m3 §7](./prd/m3_ai_grading_and_override.md)）
  - 基于 TTS 生成的音频自动按句拆分，像音乐歌词播放器一样同步高亮当前句子。
  - 开启「跟读模式」后，每播完一句**自动暂停与该句原声时长一致的间隔**供用户跟读，随后自动播放下一句（预留单句点击重播与留白倍率 `1.0x / 1.2x`）。
  - *TDD 提示*：优先按标点拆句调用 TTS 合成并记录精确句时长（或使用句级时间戳 TTS），避免事后靠静音检测硬切。
- [ ] **请假与冻结模式**（关联：[m2 §4.5 / AC-M2-12](./prd/m2_review_queue_and_study.md) · [m4 §4.1](./prd/m4_stats_and_records.md)）
  - 支持全局或单任务组冻结（单次最长 30 天），冻结期置 `PAUSED`、不推送待办、不累计逾期、连续打卡不断签；恢复时按实际冻结天数顺延到期日。
- [ ] **打卡战报卡片分享**（关联：[m4 §4.3](./prd/m4_stats_and_records.md)）
  - 今日待办清零后生成可保存分享的简洁战报图片（含昵称、时长、题数、平均准确率、连续天数，不含隐私原声/原图）。
- [ ] **多通道复习提醒**（关联：[m4 §4.3](./prd/m4_stats_and_records.md) · [m0_pwa §7](./prd/m0_pwa_install_and_update.md)）
  - 按个人账号配置每日固定时间提醒（浏览器 Web Push / 邮件 / 外部协作工具 Webhook）。

---

## Phase 2B — 内容供给提效

- [ ] **OpenAPI 开放平台**（关联：[Prd-v1.md §4.1.6](./Prd-v1.md) · [m1 §4.5](./prd/m1_content_and_distribution.md)）
  - 创作者自助创建 / 禁用 / 重置 API Key，通过标准开放接口批量导入与热更新任务组；每个 Key 独立速率限制与调用审计留痕。

---

## Phase 2C — 公开生态与平台治理（Admin Console）

- [ ] **管理员管理与白名单创作者审核**（关联：[m0a §4.7 / §12](./prd/m0a_auth_and_account.md)）
  - 独立【管理员管理】二级页（永久主管理员增设、改名、撤销与恢复普通管理员）及白名单创作者资格审核。
- [ ] **订阅大厅（公开任务组发现）**（关联：[m0_home §12](./prd/m0_workspace_and_home.md) · [m1 §4.5](./prd/m1_content_and_distribution.md)）
  - 在「任务库」顶部扩展 `我的任务库 | 订阅大厅` 分栏（不动底栏 4 Tab），支持按科目/小类/标签浏览白名单公开任务组、一键订阅与违规举报。
- [ ] **内容风控与可视化配额 / 熔断配置**（关联：[m1 §4.5](./prd/m1_content_and_distribution.md) · [m3 §7](./prd/m3_ai_grading_and_override.md)）
  - 违规举报核实与违规下架（创作者不可自行重上架）；可视化配置单账号每日 AI 配额、糊图免扣上限、创作者 TTS 配额与全站成本熔断阈值。
- [ ] **管理员发放额外 AI 配额（语音分钟数 / 拍图张数）+ 流水**（关联：[m3 §4.5.4 / AC-M3-13](./prd/m3_ai_grading_and_override.md) · [m0a §4.6](./prd/m0a_auth_and_account.md)）
  - 管理员按手机号/昵称检索用户直接增减「额外语音分钟数」与「额外拍图张数」（不引入积分换算；单次防呆上限语音 `≤ 60 分钟`、拍图 `≤ 200 张`，必填原因并全留流水）；免费配额优先消耗、额外配额默认长期有效、全站熔断高于额外配额；用户端与后台均可查看变动与抵扣流水。

---

## Phase 2D — 多步骤模板、考试闭环与题型增强

- [ ] **多步骤任务预置模板（学课文：预习 → 逐句跟读 → 背诵）**（关联：[Prd-v1.md §12.1](./Prd-v1.md) · [BUSINESS_RULES.md §2.2](./BUSINESS_RULES.md) · [TDD_STANDARDS.md §2.6](./TDD_STANDARDS.md)）
  - 同一任务组整组共用同一套步骤模板（不做自由拖拽流程画布，降低 UGC 创作门槛）；内置 `text_preview`（阅读/听读预习）+ `tts_shadowing`（逐句跟读）+ `voice_recite`（语音背诵）三步串行解锁流。
- [ ] **考试任务闭环（考试 → 自动阅卷 → 错题接入复习曲线重做）**（关联：[Prd-v1.md §12.1](./Prd-v1.md) · [BUSINESS_RULES.md §2.2](./BUSINESS_RULES.md) · [TDD_STANDARDS.md §2.6](./TDD_STANDARDS.md)）
  - 一次性考试任务模板：`Step 1（作答/拍图上传）` → `Step 2（自动阅卷，产出逐题得分与错题清单 wrongItems[]）` → 系统将错题自动衍生为学习者专属重做任务，直接接入 **M2 间隔重复复习曲线（默认 `1 / 3 / 10` 天 3 轮消灭）**。
- [ ] **独立错题本专项突击队列**（关联：[m2 §7](./prd/m2_review_queue_and_study.md) · [m3 §12](./prd/m3_ai_grading_and_override.md) · [m4 §7](./prd/m4_stats_and_records.md)）
  - 在一期「错题回顾（按任务去重、攻克即移出）」基础上，支持高频错题自动收录与连续达标移出队列。
- [ ] **在线客观题与开放主观题 AI 阅卷**（关联：[m1 §4.1 / §7](./prd/m1_content_and_distribution.md) · [m3 §7](./prd/m3_ai_grading_and_override.md)）
  - 新增在线选择/判断交互与 `练习题-主观题` 开放作答评阅。
