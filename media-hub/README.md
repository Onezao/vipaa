/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

# `@topeetop/media-hub` — 共享音频资产库与多供应商异步语音合成服务

`media-hub` 是 Topee 生态内**完全业务无关、多业务与多环境共用**的共享音频基础设施服务（对标 `task-relay`），服务于 Vipaa、TopeeRead 及后续全部应用的开发、预发与生产环境。

- **需求规格 PRD**：[media_hub_shared_service.md](../docs/prd/media_hub_shared_service.md)
- **技术设计 TDD**：[tdd_media_hub_shared_service.md](../docs/tdd/tdd_media_hub_shared_service.md)
- **部署配置目录**：[deploy/media-hub/](../deploy/media-hub/)（`Dockerfile`、`.dockerignore`、`scf_bootstrap`、`cloudbuild-scf.yaml`）

---

## 1. 核心特性与大湾区部署拓扑

```text
多业务调用方 (Vipaa / TopeeRead · dev / staging / prod)
   │  HTTPS + X-App-Key
   ▼
腾讯云香港 SCF (ap-hongkong · media-hub Gateway & Worker)
   ├── 广州 PostgreSQL (audio.* Schema · 跨公网 TLS · 独立最小权限账号 · 小连接池 max<=5)
   ├── 共享 task-relay (未命中异步投递 + PSK 内部回调)
   ├── 阿里云百炼 qwen-audio-3.1-tts-flash (zh-CN 主路由 · 分段纯净 MP3 拼接)
   ├── Google Cloud TTS v1beta1 (en-* 主路由 · 实测防吞音 SSML 经验语速/停顿)
   └── 广州 COS 存储桶 (audio/shared/{content_hash}_v{revision}.mp3 · 国内 CDN 对外播放)
```

- **原生 `MP3`（24kHz 单声道）零 FFmpeg**：百炼与 Google TTS 均原生直出 MP3；纯 JS MPEG 帧解析器剥离每段首尾 `ID3v2` / `ID3v1` / `Xing` / `Info` / `VBRI` 元数据，仅拼接纯净音频帧并全帧累加精确计算 `audio_duration_sec`（拦截空/伪造音频防污染）。
- **按语言差异化规范化 + 逻辑音色解耦**：
  - `zh-CN`：`NFKC` + 去首尾空白 + 折叠连续空白（**保留中文标点与用字**）；
  - `en-*`：去首尾空白 + 转小写 + 折叠连续空白 + 仅去除句末连续 `.`/`,`（**保留 `?`/`!` 语调符**）；
  - 内容指纹 `SHA-256("${locale}\0${voice_code}\0${normalized}")` 不含供应商名，切换主供应商时旧缓存继续有效，仅新文本按新路由合成。
- **命中直返 + 未命中全异步**：受理层命中 `READY` 资产直接在 `≤ 1s` 内同步返回 HTTP `200 CACHE_HIT`（费用为 `0`），未命中在短事务内原子预占预算后投递 `task-relay` 返回 HTTP `202 QUEUED`，合成完成后以 HMAC-SHA256 签名回调 `callback_url` 并透出 AI 消耗计量（`audio_duration_sec`、`input_char_count`、`input_tokens`、`output_tokens`、`provider`、`is_cache_hit`）。
- **跨环境物理隔离防污染**：`GLOBAL_PROD` 与非生产 `APP:<app_code>` 预算独立核算，`dev`/`staging` 压测绝不连带熔断 `prod`；启动强守卫禁止任何 `MOCK_TTS` 开关运行于共享实例。

---

## 2. 目录结构

```text
media-hub/
├── db-schema/
│   └── migration_v001_audio_schema.sql   # 独立 audio. Schema 5 表幂等迁移与默认音色种子
├── src/
│   ├── adapters/                         # 百炼 WS、Google TTS REST JWT、COS S3、TaskRelay 适配器
│   ├── composition/                      # DI 组合根与跨公网 PG 小连接池配置
│   ├── config/                           # Zod 环境变量校验与禁 Mock 启动守卫
│   ├── controllers/                      # HTTP 控制器（零 Mapper 依赖）
│   ├── db/                               # BaseMapper 与 5 张表一表一 Mapper
│   ├── middlewares/                      # X-App-Key 鉴权与 TaskRelay PSK 恒定时间鉴权
│   ├── routes/                           # 对外 /api/media-hub/v1 与内部 /internal 路由
│   ├── services/                         # 鉴权预算、音色路由、Webhook 投递、核心编排服务
│   ├── types/                            # 全量强类型定义（严格模式零 any）
│   ├── utils/                            # 规范化、SSML、纯 JS MP3 帧解析、HMAC 签名、北京时间
│   ├── app.ts                            # Fastify 应用装配与敏感日志脱敏
│   ├── server.ts                         # HTTP 服务启动入口（含优雅停机）
│   └── index.ts                          # 库导出入口
├── tests/
│   ├── unit/                             # 单元测试（DI mockDb，100% 离线可跑）
│   └── routes/                           # Fastify inject() 端到端路由集成测试
├── .env.example                          # 环境变量模板
├── package.json / tsconfig.json / tsup.config.ts / jest.config.js
└── README.md

../deploy/media-hub/                      # 生产部署资产（统一归口至根 deploy/）
├── Dockerfile                            # Zero-Install node:20-alpine（零 FFmpeg）
├── .dockerignore
├── scf_bootstrap                         # 腾讯云香港 SCF Web Function 启动脚本 (PORT=9000)
└── cloudbuild-scf.yaml                   # Google Cloud Build -> COS Zip -> 香港 SCF 发布流水线
```

---

## 3. 数据库初始化（广州 PostgreSQL · `audio.` Schema）

### 3.1 独立最小权限账号（推荐）
在广州 PostgreSQL 中为 `media-hub` 创建独立账号，**仅授予 `audio.` Schema 权限**（零权访问 `vipaa.` / `tauth.`），并强制 TLS 建连：

```sql
CREATE ROLE media_hub_app WITH LOGIN PASSWORD 'REPLACE_WITH_32_CHAR_STRONG_PASSWORD';
CREATE SCHEMA IF NOT EXISTS audio AUTHORIZATION media_hub_app;
GRANT USAGE, CREATE ON SCHEMA audio TO media_hub_app;
```

### 3.2 执行幂等表结构迁移
执行 [`db-schema/migration_v001_audio_schema.sql`](./db-schema/migration_v001_audio_schema.sql)，自动幂等创建 5 张表并写入默认路由种子（`ZH_FEMALE_STANDARD` → 百炼、`EN_FEMALE_STANDARD` → Google TTS）：

| 表名 | 职责 |
| :--- | :--- |
| `audio.client_apps` | 接入应用凭证（仅存 API Key SHA-256 哈希）、Two-Slot 回调密钥引用、SSRF 回调域名白名单、非生产日预算上限 |
| `audio.voice_routes` | 逻辑音色 `voice_code` 到主供应商、模型、底层音色的路由映射（含 `is_experimental` 隔离） |
| `audio.global_audio_assets` | 全局共享 MP3 资产库（64 位 `content_hash UNIQUE`、不可变 `revision` 版本号、公网 CDN URL、精确时长） |
| `audio.media_jobs` | 跨应用任务流水（`business_ref`、回调投递状态、AI 消耗计量、预占费用 `reserved_cost_fen`、`180s` 超时租约） |
| `audio.daily_provider_costs` | 按北京时间自然日与 `scope_key`（`GLOBAL_PROD` / `APP:<app_code>`）隔离的预算预占与计量账本 |

### 3.3 注册首个接入应用示例
仅向 `audio.client_apps` 写入 `X-App-Key` 明文的 **SHA-256 小写 Hex**（严禁明文入库）：

```sql
INSERT INTO audio.client_apps (
  id, app_code, env, key_hash,
  callback_secret_current_ref, allowed_callback_hosts, daily_budget_fen, status
) VALUES (
  'appvipaa0001',
  'vipaa-prod',
  'PROD',
  '<sha256_hex_of_app_key>',
  'vipaa_prod_v1',
  '["api.vipaa.topee.top"]'::jsonb,
  5000,
  'ACTIVE'
) ON CONFLICT (app_code) DO NOTHING;
```

---

## 4. 环境变量清单（详见 [`.env.example`](./.env.example)）

| 分组 | 变量名 | 默认值 / 示例 | 说明 |
| :--- | :--- | :--- | :--- |
| **运行与安全** | `PORT` / `HOST` | `8083` / `0.0.0.0` | 本地端口 `8083`；香港 SCF 由 `scf_bootstrap` 强制设为 `9000` |
| | `METADATA_CACHE_TTL_SEC` | `60` | `client_apps` / `voice_routes` 进程内只读短缓存，压缩跨境 SQL |
| | `MOCK_TTS` | `false`（禁开启） | 任意真值（`true`/`1`）直接触发 `MOCK_TTS_FORBIDDEN_ON_SHARED_HUB` 拒启 |
| **广州 PG** | `DATABASE_URL` | `postgresql://...` | 自动剥离查询串中的 `sslmode` / `uselibpqcompat`，由 `DB_SSL_MODE` 统一控制 |
| | `DB_SSL_MODE` | `require` | `require` / `verify-full` / `disable`（跨公网强制开启 TLS） |
| | `DB_POOL_MAX` | `3`（硬上限 `5`） | 香港 SCF 单实例小连接池，配合 SCF 最大并发保护广州 PG |
| | `DB_IDLE_TIMEOUT_MS` | `15000` | 主动在公网 NAT 静默断连前回收空闲 TCP 连接（叠加 `keepAlive: true`） |
| **广州 COS / CDN** | `S3_REGION` / `S3_BUCKET` / `S3_ENDPOINT` | `ap-guangzhou` / `https://cos.ap-guangzhou.myqcloud.com` | 广州 COS 写入配置（先实测直连普通公网域名，按需再评写入加速） |
| | `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` | 密钥 | COS 上传凭据（严禁打印日志） |
| | `PUBLIC_CDN_BASE_URL` | `https://img.topee.top` | 对外公网播放固定走国内 CDN 域名（严禁暴露高价全球加速域名给终端） |
| **多供应商** | `DASHSCOPE_API_KEY` / `DASHSCOPE_TTS_WS_URL` | 密钥 / `wss://dashscope.aliyuncs.com/...` | `zh-CN` 主路由：阿里云百炼 WebSocket 双工合成 |
| | `GCP_SERVICE_ACCOUNT_JSON` / `GOOGLE_TTS_API_KEY` | 服务账号 JSON 或 API Key | `en-*` 主路由：Google Cloud TTS `v1beta1`（纯 Node RS256 OAuth2 缓存） |
| **TaskRelay** | `TASK_RELAY_ENDPOINT` / `TASK_RELAY_PSK` / `TASK_RELAY_QUEUE_NAME` | `media-hub-tts` | 共享 `task-relay` 队列配置与内部回调 PSK（恒定时间验签） |
| | `WORKER_CALLBACK_URL` | `https://media-hub-hk.topee.top` | TaskRelay 投递目标根地址（服务拼接 `/api/media-hub/v1/internal/tasks/tts`） |
| **Webhook 与预算** | `WEBHOOK_SECRETS_JSON` | `{"vipaa_prod_v1":"..."}` | `callback_secret_*_ref` 到 HMAC-SHA256 密钥映射（支持 Two-Slot 轮换） |
| | `GLOBAL_PROD_DAILY_BUDGET_FEN` | `5000` | 生产池北京时间日总预算上限（分），与非生产 `APP:<app_code>` 物理隔离 |
| | `TTS_JOB_TIMEOUT_SEC` | `180` | `QUEUED` / `SYNTHESIZING` 惰性超时租约（香港 SCF 函数超时须设为 `240s ~ 300s`） |

---

## 5. HTTP API 与 Webhook 契约速览

| 端点 | 方法 | 鉴权 | 说明 |
| :--- | :---: | :--- | :--- |
| `/health` | `GET` | 无 | 服务存活与广州 PG 连通探针 |
| `/api/media-hub/v1/voices?locale=zh-CN\|en-US` | `GET` | `X-App-Key` | 查询启用且非实验的逻辑音色目录 |
| `/api/media-hub/v1/tts/match-batch` | `POST` | `X-App-Key` | 只读批量查重（`1..300` 条），零成本返回已有公网 `audio_url` 与 `audio_duration_sec` |
| `/api/media-hub/v1/tts/jobs` | `POST` | `X-App-Key` | 命中返回 `200 CACHE_HIT`（零消耗直返）；未命中原子预占预算并返回 `202 QUEUED`（推荐先落库唯一 `business_ref` 防回调竞态） |
| `/api/media-hub/v1/tts/jobs/:jobId` | `GET` | `X-App-Key` | 仅限同 `app_code` 查询实时状态（含 `180s` 惰性超时自愈与预占回退） |
| `/api/media-hub/v1/internal/tasks/tts` | `POST` | `X-Task-Relay-Psk` | TaskRelay 异步消费入口；所有已落库终态（含 `FAILED`）恒返 HTTP `200` 终止队列静默重试 |

### Webhook 回调请求头与 `usage` 计量说明
- **鉴权头**：`X-MediaHub-Event`（`tts.job.completed` / `tts.job.failed`）、`X-MediaHub-Job-Id`、`X-MediaHub-Timestamp`（Unix 秒，建议业务方校验 `≤ 300s` 防重放）、`X-MediaHub-Signature`（`v1=HMAC-SHA256(secret, "${timestamp}.${rawBody}")`，兼容新旧双密钥轮换）。
- **防 SSRF 强制约束**：`callback_url` 必须为 `https:`、主机名精确命中 `allowed_callback_hosts` 白名单、投递前二次校验 DNS 解析结果不含私网/回环/元数据 IP，且强制 `redirect: 'error'` 阻断 3xx 跳转。
- **AI 消耗计量 `usage`**：
  - `provider`、`is_cache_hit`、`input_char_count`（必返）；
  - `audio_duration_sec`（MP3 精确秒数，无法解析时省略）；
  - `input_tokens` / `output_tokens`（百炼如实返回；Google TTS 无 Token 计数时自动省略；`CACHE_HIT` 时 `is_cache_hit: true` 且真实消耗归 `0`，杜绝业务侧双计成本）。

---

## 6. 本地开发、测试与验证

> 本地调试时可通过上层仓库 `node_modules` 直接运行，无需重复安装依赖；严禁提交 `.env` 文件。

```bash
cd media-hub
cp .env.example .env

# 1. TypeScript 严格类型检查
npm run typecheck

# 2. 运行全部单元测试与 Fastify 路由集成测试（14 suites / 115 tests）
npm test

# 3. 构建 ESM 产物（dist/index.js + dist/server.js + .d.ts）
npm run build

# 4. 本地开发热重载启动（默认监听 :8083）
npm run dev

# 5. 启动编译产物
npm start
```

---

## 7. 生产部署（腾讯云香港 SCF · `deploy/media-hub/`）

部署配置文件统一收口于仓库根目录 [`deploy/media-hub/`](../deploy/media-hub/)：
- [`deploy/media-hub/cloudbuild-scf.yaml`](../deploy/media-hub/cloudbuild-scf.yaml)：Google Cloud Build 全自动流水线（`google-artifactregistry-auth` → `typecheck` + `test` → `esbuild --minify` + `javascript-obfuscator` 产出零 SourceMap 的 `dist/server.cjs` → Zero-Install 打包 `scf_bootstrap` + 生产 `node_modules` → 上传 COS Zip 仓库 → 更新香港 SCF 函数代码）。
- [`deploy/media-hub/scf_bootstrap`](../deploy/media-hub/scf_bootstrap)：香港 SCF Web Function 启动入口（覆盖 `PORT=9000`、`MOCK_TTS=false`，执行 `node dist/server.cjs`）。
- [`deploy/media-hub/Dockerfile`](../deploy/media-hub/Dockerfile) & [`deploy/media-hub/.dockerignore`](../deploy/media-hub/.dockerignore)：`node:20-alpine` 零安装本地容器仿真镜像（零 FFmpeg）。

### 从仓库根目录执行发布命令

```bash
gcloud builds submit --config deploy/media-hub/cloudbuild-scf.yaml . \
  --substitutions=\
_COS_DEPLOY_BUCKET="YOUR_HK_SCF_DEPLOY_COS_BUCKET",\
_COS_REGION="ap-hongkong",\
_COS_ENDPOINT="https://cos.ap-hongkong.myqcloud.com",\
_COS_SECRET_ID="YOUR_COS_SECRET_ID",\
_SCF_FUNCTION_NAME="media-hub-hk",\
_SCF_REGION="ap-hongkong",\
_SECRET_VERSION="projects/YOUR_GCP_PROJECT_NUMBER/secrets/YOUR_COS_SECRET_KEY/versions/latest"
```

### 香港 SCF 控制台上线前核对清单（Phase 0 冒烟）
1. **函数超时与并发**：SCF 函数超时设为 **`240s ~ 300s`**（覆盖 `180s` 业务租约 + 3 次 Webhook 退避重试）；配置合理的最大并发实例数上限，使 `最大实例数 × DB_POOL_MAX` 远低于广州 PG `max_connections`。
2. **双通网络验证**：实测香港 SCF 直连广州 PG（预期 RTT `8 ~ 25ms`）、直连广州 COS 普通公网上传 100KB MP3（预期 `30 ~ 80ms`）、直连百炼 WebSocket（中文古诗）与 Google Cloud TTS `v1beta1`（英文单词/句子），以及回调国内业务 `callback_url` 的稳定性。
3. **存储桶与 CDN 核验**：广州 COS 音频前缀 `audio/shared/*` 绑定国内 CDN 强缓存域名、**严禁开启存储桶公开目录列表**、**严禁配置自动清理生命周期规则**（共享资产一期长期只读留存）。
