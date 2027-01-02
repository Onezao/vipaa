/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

# Vipaa 部署总览 (Tencent Cloud EdgeOne + COS + SCF + PostgreSQL)

参考 `dream/deploy` 目录规范，Vipaa 采用 **“动静分离 + EdgeOne 边缘路由收敛 + SCF Web Function 零安装打包 (Zero-Install)”** 生产架构，通过 **Google Cloud Build** 构建产物并自动化发布至腾讯云。

---

## 1. 服务目录与部署组件

| 组件 | 部署目标 | 构建配置 / 说明 |
| :--- | :--- | :--- |
| **`@topeetop/vipaa-core`** | Google Artifact Registry (NPM) | [vipaa-core/cloudbuild.yaml](./vipaa-core/cloudbuild.yaml)（后端与 Worker 的前置依赖） |
| **`vipaa-frontend`** | 腾讯云 COS + EdgeOne | [vipaa-frontend/cloudbuild-scf.yaml](./vipaa-frontend/cloudbuild-scf.yaml) |
| **`vipaa-backend`** | 腾讯云 SCF Web Function (`PORT=9000`) | [vipaa-backend/cloudbuild-scf.yaml](./vipaa-backend/cloudbuild-scf.yaml) |
| **`vipaa-worker`** | 腾讯云 SCF Web Function（独立函数 URL，`PORT=9000`） | [vipaa-worker/cloudbuild-scf.yaml](./vipaa-worker/cloudbuild-scf.yaml) |
| **`media-hub`** | 腾讯云香港 SCF Web Function（`ap-hongkong`，`PORT=9000`） | [media-hub/cloudbuild-scf.yaml](./media-hub/cloudbuild-scf.yaml)（跨业务共享音频与多供应商异步 TTS；详见 [media-hub/README.md](../media-hub/README.md)） |
| **共享平台与定时任务配置** | TaskRelay / Cron / Delivery / OSS | [platform/README.md](./platform/README.md) · [vipaa-worker/cron-jobs.sample.json](./vipaa-worker/cron-jobs.sample.json) |
| **工程规范审计脚本** | CI / 发布前门禁校验 | [scripts/audit-conventions.sh](./scripts/audit-conventions.sh) |

---

## 2. 域名、存储桶与网络拓扑

- **全站入口域名（EdgeOne 接入）**：
  - 静态 SPA 壳层（`vipaa-frontend/dist/`）回源至前端专用 COS 桶（分层缓存：外壳 `no-cache`，`/assets` / `/libs` / `/icons` 100 天强缓存）。
  - API 流量（`/api/vipaa/v1/*`、`/api/auth/v1/*`）回源至 `vipaa-backend` SCF Function URL（不缓存，回源超时 `>= 60s`）。
  - 音频/图片预签名直传与读取统一使用**国内私有 OSS/COS 桶**（严禁开启公共读，严禁配置 24h 自动删除生命周期规则）。
- **`vipaa-worker` 独立函数 URL**：
  - 仅接收 TaskRelay / Cron 的 `/internal/jobs/*` 回调（由 `TASK_RELAY_CALLBACK_TOKEN` / `INTERNAL_API_SECRET` 验签）。
  - 必须开启出网 NAT 并放行 `wss://dashscope.aliyuncs.com:443`（Bailian `qwen-audio-3.1-tts-flash` WS 合成），函数超时建议 `>= 120s`。

---

## 3. Google Cloud Build 发布操作手册

所有发布命令均在**项目根目录**执行。所有敏感/环境参数均通过 `--substitutions` 与 GCP Secret Manager 传入，**流水线 YAML 中不包含任何硬编码项目 ID 或私有桶名**。

### 第 0 步：运行工程规范与 Core 版本审计

```bash
npm run audit:conventions
```

### 第 1 步：发布共享核心库 `@topeetop/vipaa-core`

每次修改 `vipaa-core/` 或首次部署前，先递增版本（`npm run core:sync`）并推送至 Google Artifact Registry（GAR）：

```bash
gcloud builds submit --config deploy/vipaa-core/cloudbuild.yaml .
# 如 GAR 位于其他 GCP 项目，可追加：
# --substitutions=_GAR_PROJECT_ID="your-gar-project-id",_GAR_REGION="asia-northeast1",_GAR_REPO="topee-npm-repo"
```

### 第 2 步：部署 `vipaa-backend` 到腾讯云 SCF

```bash
gcloud builds submit --config deploy/vipaa-backend/cloudbuild-scf.yaml . \
  --substitutions=\
_COS_DEPLOY_BUCKET="YOUR_SCF_DEPLOY_COS_BUCKET",\
_COS_REGION="ap-guangzhou",\
_COS_ENDPOINT="https://cos.ap-guangzhou.myqcloud.com",\
_COS_SECRET_ID="YOUR_COS_SECRET_ID",\
_SCF_FUNCTION_NAME="YOUR_BACKEND_SCF_FUNCTION_NAME",\
_SCF_REGION="ap-guangzhou",\
_SECRET_VERSION="projects/YOUR_GCP_PROJECT_NUMBER/secrets/YOUR_COS_SECRET_KEY/versions/latest"
```

### 第 3 步：部署 `vipaa-worker` 到腾讯云 SCF

```bash
gcloud builds submit --config deploy/vipaa-worker/cloudbuild-scf.yaml . \
  --substitutions=\
_COS_DEPLOY_BUCKET="YOUR_SCF_DEPLOY_COS_BUCKET",\
_COS_REGION="ap-guangzhou",\
_COS_ENDPOINT="https://cos.ap-guangzhou.myqcloud.com",\
_COS_SECRET_ID="YOUR_COS_SECRET_ID",\
_SCF_FUNCTION_NAME="YOUR_WORKER_SCF_FUNCTION_NAME",\
_SCF_REGION="ap-guangzhou",\
_SECRET_VERSION="projects/YOUR_GCP_PROJECT_NUMBER/secrets/YOUR_COS_SECRET_KEY/versions/latest"
```

### 第 4 步：部署 `vipaa-frontend` 到腾讯云 COS

```bash
gcloud builds submit --config deploy/vipaa-frontend/cloudbuild-scf.yaml . \
  --substitutions=\
_COS_BUCKET="YOUR_FRONTEND_COS_BUCKET",\
_COS_REGION="ap-guangzhou",\
_COS_ENDPOINT="https://cos.ap-guangzhou.myqcloud.com",\
_COS_SECRET_ID="YOUR_COS_SECRET_ID",\
_SECRET_VERSION="projects/YOUR_GCP_PROJECT_NUMBER/secrets/YOUR_COS_SECRET_KEY/versions/latest"
```

### 第 5 步：部署 `media-hub` 到腾讯云香港 SCF（`ap-hongkong`）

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

---

## 4. 本地端口与容器仿真

- 本地开发端口：`5174` frontend · `8080` backend · `8082` worker · `8083` media-hub。
- SCF Web Function 通过 `scf_bootstrap` 统一覆盖为 `PORT=9000`、`HOST=0.0.0.0`。
- 混淆构建命令：`node scripts/build-prod-obfuscated.mjs`（零 SourceMap，产出 `vipaa-{backend,worker}/dist-prod/*.js`）。
