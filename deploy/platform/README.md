/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

# Vipaa 共享平台与云端凭据对接清单 (Platform Integration Checklist)

> 所有生产敏感字段（`*_CIPHER`）必须通过 `@topeetop/env-secure-conf` 使用 `SECRET_MASTER_KEY` 加密为 `v2:...` 格式注入；严禁提交明文密钥到仓库。

---

## 1. `task-relay-server`（异步队列与回调鉴权）

1. 在 `task-relay-server` 的 `queues.json` 中合并 [task-relay-queues.sample.json](./task-relay-queues.sample.json)（确认 `default` 队列超时建议 `>= 120s` 以适配 Bailian WS TTS）。
2. 在 `tenants.json` 中合并 [task-relay-tenants.sample.json](./task-relay-tenants.sample.json)：
   - `tenantId`: `"vipaa"`
   - 开启 `callback_token`（用于 `vipaa-worker` 校验内部回调）
   - `allowedDomains`: 替换 `vipaa-worker.your-domain.top` 为实际 `vipaa-worker` HTTPS 域名
3. 下发到 `vipaa-backend` / `vipaa-worker` 的环境变量：
   - `TASK_RELAY_ENDPOINT=https://task-relay.your-domain.top`
   - `TASK_RELAY_PSK_CIPHER=v2:...`
   - `TASK_RELAY_CALLBACK_TOKEN_CIPHER=v2:...`（`vipaa-worker` 必填）
   - `TASK_RELAY_QUEUE_NAME=default`
   - `WORKER_TTS_CALLBACK_URL=https://vipaa-worker.your-domain.top/internal/jobs/tts-step`

---

## 2. `cron-scheduler-server`（定时任务）

1. 基于 [../vipaa-worker/cron-jobs.sample.json](../vipaa-worker/cron-jobs.sample.json)，将 `https://vipaa-worker.internal` 替换为真实内网/公网 HTTPS 域名。
2. 挂载至 `cron-scheduler-server` 的 `/mnt/config/cron-jobs.json`。
3. 核对红线：保留 **5 位 Cron 表达式** + **`"timezone": "Asia/Shanghai"`**。
   - `vipaa-media-cleanup`: `30 3 * * *`
   - `vipaa-account-deletion-compensate`: `*/15 * * * *`
   - `vipaa-tts-deferred-sweep`: `10 0 * * *`

---

## 3. `delivery-server`（短信验证码 & `@topee.top` 邮件）

向 `vipaa-backend` 注入以下环境变量以启用 `@topeetop/delivery-client`：

- `DELIVERY_ENDPOINT=https://delivery.your-domain.top`
- `DELIVERY_PSK=v2:...`（或按平台约定注入密文）
- `DELIVERY_TENANT_ID=vipaa`（可选）

---

## 4. 阿里云百炼（DashScope AI）与国内私有对象存储（OSS/COS）

### 百炼 DashScope
- `DASHSCOPE_API_KEY_CIPHER=v2:...`（生产禁止明文 `DASHSCOPE_API_KEY`）
- `DASHSCOPE_BASE_URL=https://dashscope.aliyuncs.com`
- `DASHSCOPE_ASR_MODEL=qwen-audio-3.1-understanding`（`vipaa-backend`；听音核对音频理解模型）
- `VOICE_RECITE_TRANSCRIBE_MODE=UNDERSTANDING`（默认；回退纯 ASR 时设 `PLAIN_ASR` 并重启后端）
- `DASHSCOPE_PLAIN_ASR_MODEL=fun-asr-flash-2026-06-15`（`vipaa-backend`，仅 `PLAIN_ASR` 回退生效）
- `DASHSCOPE_UNDERSTANDING_INPUT_PRICE_PER_M_TOKENS=6` / `DASHSCOPE_UNDERSTANDING_OUTPUT_PRICE_PER_M_TOKENS=2.7`（`vipaa-backend`，单位：元 / 百万 tokens；2027-01-01 百炼控制台核对）
- `DASHSCOPE_VLM_MODEL=qwen3.8-flash`（`vipaa-backend`）
- `DASHSCOPE_TTS_WS_URL=wss://dashscope.aliyuncs.com/api-ws/v1/inference`（`vipaa-worker`）
- `DASHSCOPE_TTS_MODEL=qwen-audio-3.1-tts-flash`（`vipaa-worker`）
- `DASHSCOPE_TTS_VOICE=longanhuan_v3.1`（`vipaa-worker`）
- `DASHSCOPE_WORKSPACE_ID=`（可选，百炼子业务空间 ID）

### 国内私有 OSS / COS（S3 兼容协议）
- `S3_BUCKET=vipaa-media-prod`（**严格私有桶**，严禁开启公共读）
- `S3_REGION=cn-shanghai`（按实际桶地域填写）
- `S3_ENDPOINT=https://oss-cn-shanghai.aliyuncs.com`（或 COS S3 兼容域名）
- `S3_ACCESS_KEY_ID=<ak>`
- `S3_SECRET_ACCESS_KEY_CIPHER=v2:...`
- **禁止**在业务前缀上配置 24h OSS 自动生命周期删除规则；过期媒体由 `vipaa-media-cleanup` 任务按 `vipaa.attempt_media` 索引清理。

---

## 5. 上线前核对清单

- [ ] `vipaa-backend` / `vipaa-worker` 均已注入 `SECRET_MASTER_KEY` 且生产无明文 `DB_URL`、`JWT_CURRENT_PRIVATE_KEY`、`DASHSCOPE_API_KEY`
- [ ] `vipaa-worker` 所在 SCF / 容器已开启出网 NAT，允许访问 `wss://dashscope.aliyuncs.com:443`，函数超时 `>= 120s`
- [ ] 私有桶已开启 CORS（仅允许前端正式域名 `PUT` 预签名直传）
- [ ] 本地/生产数据库已按顺序执行 `migration_v001.sql` → `migration_v002.sql` → `migration_v003_starter_seed.sql`
