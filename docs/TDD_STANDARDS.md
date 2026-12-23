# Vipaa 技术设计文档规范与选型基线 (TDD Standards)

> **铁律**：编写 `docs/tdd/**/*.md` 时必须遵守本规范并调用 `technical-design-doc-creator`；**严禁私自替换官方技术选型基线**；文末必须附本地架构自检表。

## 1. 归档规范与设计原则

- 按业务模块拆分归档于 `docs/tdd/m<编号>_<模块名>.md`，与 `docs/prd/m<编号>_<模块名>.md` 一一对应。
- 严格遵循 KISS 与 Docs First 原则：核心状态机、DB 表结构、AI 批改流水线与跨包契约必须先过 TDD 评审，再进入编码阶段。

## 2. 全栈官方技术选型基线（严禁私自替换）

| 层级 | 官方选型 | 说明 |
|---|---|---|
| 运行时与语言 | Node.js 20 LTS + TypeScript 5.7 (`strict: true`) | 严禁 `any` |
| 前端框架 | Vue 3 + Vite 6 + Pinia + Vue Router 4 + `vue-i18n` | PWA (`vite-plugin-pwa`)，全站中英文双语 |
| 前端样式与组件 | Tailwind CSS 3 + `tdesign-mobile-vue` / `tdesign-vue-next` | 100% Tailwind，零自定义 CSS |
| 后端框架 | Fastify + `fastify-type-provider-zod` + Zod | 统一 `/api/v1` 与 `/openapi/v1` |
| 数据库 | PostgreSQL（单 Schema `vipaa.`）+ `pg` | 通过 `@topeetop/shared-core` `DatabaseService` |
| 账号与安全底座 | `@topeetop/auth-core` + `@topeetop/security-core` + `@topeetop/env-secure-conf` | 严禁自建密码表与明文密钥 |
| 异步与实时 | `@topeetop/task-relay-client` + `@topeetop/sse-core` + `@topeetop/delivery-client` | 后台批处理由 `vipaa-worker` 承接 |
| 对象存储 | S3 兼容对象存储（COS / R2，`@aws-sdk/client-s3`）+ CDN | 存放 TTS 音频、原声录音、手写照片 |
| 构建与测试 | `tsup` / `esbuild` + `javascript-obfuscator` / Jest (`ts-jest`) | 生产容器 `node:20-alpine` Zero-Install |

### 2.1 AI 多模态批改与 TTS 选型基线

- **语音背诵 ASR**：阿里云百炼 **`qwen-audio-3.0-asr-flash`**（原生支持 `webm`/`m4a`/`ogg`/`mp3`/`wav`，前端直传无需 `ffmpeg` 转码，单次最长 5 分钟）。**严禁传入标准原文上下文**，识别后在 `vipaa-core` 执行文本清洗 + 拼音级对齐 Diff。
- **拍图默写与填空批改 VLM**：阿里云百炼 **`Qwen-VL-Max` / `Qwen2.5-VL`**（备选 `Gemini 2.5 Flash`），放弃传统 OCR 以保留手写笔画与卷面排版视觉信息；对外拆分为 `/api/v1/vision/dictation/check` 与 `/api/v1/vision/blanks/check`，对内共享 VLM 引擎。
- **示范朗读 TTS**：通过 `vipaa-worker` 异步调用 TTS 接口预生成示范音频并落对象存储 + CDN 缓存，避免每次播放重复计费。

### 2.2 PWA 端侧离线缓存与媒体预处理基线

- 使用 `IndexedDB` 实时保存未完成答题进度与待上传的录音/图片 Blob，弱网或切后台自动恢复。
- **端侧静音前置拦截（KISS 零 WASM）**：语音背诵采用浏览器原生 **Web Audio API**（录音时经 `AnalyserNode` 采样实时音量波形并累计有效能量帧，或提交前经 `AudioContext.decodeAudioData` 计算 `AudioBuffer` RMS 振幅均值）在 `<5ms` 内判定全程静音/无有效人声；**严禁为简单静音检测引入 Rust/WASM 编译链与额外包体**。命中 `< 2s` 或静音直接本机阻断，不上传、不扣配额。
- 图片上传前在客户端压缩（长边 ≤ 1600px、WebP/JPEG、≤ 4MB）；后端 VLM 糊图拦截按账号维护每日 `5` 次免扣重拍计数（北京时间 UTC+8 归零），超限后计入当日拍图配额。
- 学习有效时长基于 `Page Visibility API` 采集，后台静默或无操作超时自动暂停计时。

### 2.3 异步任务与定时调度基线

- 耗时任务（TTS 生成、订阅码批量生成、每日复习队列预计算、多通道复习提醒、AI 成本聚合）统一经 `@topeetop/task-relay-client` 投递至 `vipaa-worker` 执行，要求所有 Handler 幂等可重试。

### 2.4 通知与触达基线

- 复习提醒支持 PWA Web Push，并预留邮件与外部 Webhook（飞书/企业微信等）通道抽象，复用 `@topeetop/delivery-client` 与 `@topeetop/sse-core`。

### 2.5 配置与密钥管理基线

- 所有第三方 AI API Key（百炼/Gemini/TTS）、对象存储凭据、数据库连接串统一由 `@topeetop/env-secure-conf` / GCP Secret Manager 注入，严禁硬编码或写入仓库。

### 2.6 任务步骤与内置能力注册表基线（Built-in Capability Registry）

- **禁止过度设计**：**严禁**引入第三方动态插件加载、运行时代码沙盒、微前端或通用拖拽式 BPMN 工作流引擎；亦**禁止**在业务调度层用大段 `if/else` 硬编码不同任务类型的评阅与界面逻辑。
- **策略插件注册模式**：采用编译期静态注册的 **内置能力注册表（`Map<CapabilityKey, Handler>`）**：
  - **后端（`vipaa-core`）**：每个原子能力实现统一 `CapabilityHandler` 契约（`key`、`quotaType`、`validatePayload(payload)`、`evaluate(input, stepPayload) => StandardGradingResult`，含 `score / passed / diff / wrongItems[]`）。
  - **前端（`vipaa-frontend`）**：`StepRunnerRegistry` 将 `capability_key` 映射为独立 Vue 交互组件，统一接收 `step / draft / quota` 并抛出 `@submit / @complete / @save-draft`；外壳、有效时长、24h 离线草稿、人工通过与配额降级统一由外层承接。
- **一期与二期演进**：一期 DB Schema 与接口契约预留 `task_steps[]`（默认单步 `steps.length === 1`）与 `capability_key`，一期仅注册 `voice_recite`、`vision_dictation`、`vision_blanks`；二期新增 `text_preview`、`tts_shadowing`、`exam_paper` / `vision_exam_grade`（产出 `wrongItems[]` 自动回流 M2 `1/3/10` 间隔重复曲线）时，做到零侵入扩展。

## 3. 安全设计强制检查清单 (Security Checklist)

每份 TDD 文末必须逐项勾选验证：
1. **防越权 (IDOR)**：所有用户资源读写是否强制绑定 `account_id` / `student_id` 过滤？
2. **OpenAPI 安全**：API Key 是否仅存哈希（不存明文）、是否具备独立速率限制与操作审计日志？
3. **AI 成本熔断**：是否设计单学生每日配额与全站每日成本熔断开关，防止恶意刷接口？
4. **媒体隐私**：学生录音与手写照片是否使用私有桶 + 短期签名 URL，禁止公开枚举？
5. **日志脱敏**：是否确保不打印明文密钥、Token、完整音频/图片 Base64？
6. **数据一致性**：内容热更新、订阅兑换、复习进度推进是否明确事务与幂等键？

## 4. 编写 TDD 必读关联文档地图

- 产品与业务基准：`docs/BUSINESS_RULES.md` + 对应模块 `docs/prd/m*.md`
- 工程与编码约束：`docs/CODING_STANDARDS.md`
- 视觉交互与 PWA 约束：`DESIGN.md`
- 术语对齐：`docs/GLOSSARY.md`
