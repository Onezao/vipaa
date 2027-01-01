/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

# Vipaa 外部 AI 模型选型、协议与计费基线

> **维护说明**：本文汇总 Vipaa 一期对接阿里云百炼（DashScope）的全部 AI 模型（ASR / VLM / TTS）的**选型结论、官方文档链接、通信协议、关键参数、环境变量与计费标准**，作为联调、成本核算与后续升级的唯一速查表。
> **规范**：每次新增或替换模型前，必须先核对对应官方最新文档，确认 Model ID、协议、报文结构与计费口径后再改代码。

---

## 1. 一期正式选型总览

| 能力 | 业务场景 | 默认 Model ID | 通信协议 | 备选 / 兜底模型 | 核心约束 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **语音转写（音频理解）** | 语音背诵（`voice_recite`） | `qwen-audio-3.1-understanding` | 同步 HTTP REST（Qwen-Audio-Understanding） | `fun-asr-flash-2026-06-15`（纯 ASR 回退） | 仅服务端模板可下发原文；只取转写文本判分，模型比对结论不采信 |
| **VLM（视觉理解）** | 拍图默写 / 填空批改（`vision_dictation` / `vision_blanks`） | `qwen3.8-flash` | OpenAI 兼容 HTTP REST | `qwen3.7-plus`（潦草手写高精度备选） | 强制 JSON Mode + Zod 校验 + `readable: false` 糊图检测 |
| **TTS（语音合成）** | 示范朗读异步预生成（`vipaa-worker`） | `qwen-audio-3.1-tts-flash` | WebSocket 双工事件协议 | `qwen-audio-3.0-tts-flash`（按字符计费备选） | 异步预生成落私有 OSS/S3 + `tts_text_hash` CAS 防乱序 |

> **轻量文本 LLM**：一期未启用（仅在 `recite_asr_api_tech_spec.md` 中预留给“背诵卡顿自纠边界复核”）。

---

## 2. 分模型详细规格、文档与协议

### 2.1 语音转写（音频理解） — `qwen-audio-3.1-understanding`

- **官方文档**：https://docs.bailian.console.aliyun.com/zh/model-studio/qwen-audio-understanding-http-api
- **代码适配器**：[dashscopeUnderstanding.adapter.ts](../vipaa-core/src/modules/grading/dashscopeUnderstanding.adapter.ts) + 容器时长解析 [audioContainer.utils.ts](../vipaa-core/src/modules/grading/audioContainer.utils.ts)；服务端版本化提示词模板在 [voiceRecitePrompt.ts](../vipaa-backend/src/modules/grading/voiceRecitePrompt.ts)（`v1`，中英文）；纯 ASR 回退保留 [dashscopeAsr.adapter.ts](../vipaa-core/src/modules/grading/dashscopeAsr.adapter.ts)（`VOICE_RECITE_TRANSCRIBE_MODE=PLAIN_ASR`）
- **关联 TDD**：[recite_asr_api_tech_spec.md](./tdd/recite_asr_api_tech_spec.md)
- **接口地址**：`POST ${DASHSCOPE_BASE_URL}/api/v1/services/aigc/multimodal-generation/generation`
  - 默认 `DASHSCOPE_BASE_URL`：`https://dashscope.aliyuncs.com`
  - 支持 Workspace 专属域名：`https://{WorkspaceId}.cn-beijing.maas.aliyuncs.com`
- **鉴权头**：`Authorization: Bearer ${DASHSCOPE_API_KEY}`、`Content-Type: application/json`、`X-DashScope-SSE: disable`
- **关键请求体格式**（单条 `user` 消息，恰好 1 个 `text` + 1 个 `input_audio`；`input_audio.format` 必填且须与实际容器一致）：

```json
{
  "model": "qwen-audio-3.1-understanding",
  "input": {
    "messages": [
      {
        "role": "user",
        "content": [
          { "type": "text", "text": "<服务端听音核对提示词（含标准原文）>" },
          { "type": "input_audio", "input_audio": { "data": "<180s 短期签名 GET URL>", "format": "m4a" } }
        ]
      }
    ]
  }
}
```

- **响应**：`output.choices[0].message.content[0].text` 为 JSON 文本（仅取 `transcription` 判分，`errors` 等字段只留痕）；`usage` 为 token 用量（`input_tokens_details.audio_tokens` / `text_tokens`、`output_tokens`），**不返回秒数**。实测单次 13–15 秒音频约 `460–500 token`、延迟 `0.9–1.4s`。
- **音频规格**：录音优先 `m4a`（`audio/mp4`）兼容 iOS Safari / PWA，兼容 `ogg / wav / mp3 / aac`，后端免 `ffmpeg` 转码，单次最长 5 分钟（业务限制 `≤ 10 MB`）；`format` 按音频魔数识别（实测真实上传存在 Ogg/Opus 却声明 `audio/mp4` 的情况）。
- **提示词边界**：模板为服务端版本化常量（中文 / 英文各一份），原文仅由服务端查库注入并以引用块隔离；客户端无原文入口；模型返回的比对结论、拼音、分数不参与判分。
- **实测选型说明（2027-01-01，两段真实背诵录音）**：

| 模型 | 录音 A（实际：六千尺 / 落八天） | 录音 B（实际：红烟 / 后川 / 落八天） |
| :--- | :--- | :--- |
| `qwen-audio-3.0-asr-flash` | 纠成原文（漏 2 处） | 纠成原文（漏 3 处） |
| `qwen-audio-3.1-asr-flash` / `qwen-audio-4-asr` | 纠成原文（漏 2 处） | 逐字还原（3 处） |
| `fun-asr-flash-2026-06-15` / `fun-asr` | 逐字还原（2 处） | 纠成原文（漏 3 处） |
| `qwen3-asr-flash` | 漏 1 处 | 逐字还原（3 处）；**控制台标注即将下线** |
| `paraformer-v2`（异步） | 不脑补但「银河」听成「已是火」 | 不脑补但「银河」听成「萤火」 |
| **`qwen-audio-3.1-understanding` + 听音核对提示词** | **逐字还原（2 处）** | **逐字还原（4 处，含「银河→萤火」）** |

  清晰合成朗读（正确 / 故意错读）在该模型上均逐字还原、不误报；「不带原文」的纯转写提示词在录音 A 上仍被纠成原文，故保留原文对照。
- **后处理管线**：`transcription` → 文本清洗 → 中文数字归一化（`6000尺` → `六千尺`）→ `pinyin-pro` 无声调小写拼音归一化 → Diff 判分。
- **为什么不选其他候选**：
  - `qwen-audio-3.0-asr-flash`：实测按名句记忆自动纠正误读，提示词与上下文均无法阻止，已弃用。
  - `qwen-audio-3.1-asr-flash` / `qwen-audio-4-asr`：单模型在录音 A 上仍被纠成原文，稳定性不足。
  - `fun-asr-flash-2026-06-15`：录音 B 被纠成原文；保留为配置可回退的纯 ASR 链路。
  - `qwen3-asr-flash`：识别效果好但控制台标注「即将下线」。
  - `paraformer-v2`：不脑补但声学误识别多，且为异步任务接口（提交 + 轮询）。
  - `qwen-audio-3.1-asr-flash-filetrans`：异步文件转写，需提交轮询，不适合即时出分。

---

### 2.2 视觉理解 VLM — `qwen3.8-flash`

- **官方文档**：https://docs.bailian.console.aliyun.com/zh/model-studio/qwen-api-via-openai-chat-completions
- **代码适配器**：[dashscopeVision.adapter.ts](../vipaa-core/src/modules/grading/dashscopeVision.adapter.ts)
- **关联 TDD**：[vision_grading_api_tech_spec.md](./tdd/vision_grading_api_tech_spec.md)
- **接口地址**：`POST ${DASHSCOPE_BASE_URL}/compatible-mode/v1/chat/completions`
- **鉴权头**：`Authorization: Bearer ${DASHSCOPE_API_KEY}`
- **关键能力**（控制台已确认）：
  - ✅ 结构化输出（`response_format: { type: 'json_object' }`）
  - ✅ Function Calling
  - ✅ Prompt Cache 缓存（缓存命中输入单价降至 `0.1 元/百万tokens`）
  - ✅ 批量推理 / 前缀续写
  - 上下文长度：`1M`
- **调用要点**：
  - 传入 `ANTI_PROMPT_INJECTION_SYSTEM_PROMPT`（防卷面手写 Prompt 注入）。
  - 图片为 1~3 张压缩图（长边 `≤ 1600px`、`≤ 4MB`）的 180 秒短期签名 GET URL（`image_url` blocks）。
  - 响应剥离可选 markdown code fence 后经 Zod 强校验；若 `readable: false` 走糊图免扣重拍逻辑。
- **为什么不选其他候选**：
  - `Qwen3-VL-Plus` / `Qwen3.5开源模型` / `Qwen3-Omni-*`：控制台已标注 **即将下线**。
  - `Qwen-VL-OCR`：纯 OCR 识别，不擅长判对错、书写质量评价与糊图判断。
  - `Qwen3.8-Max` / `Qwen4-Max`：单价是 `qwen3.8-flash` 的 10 倍以上，日常作业批改性价比低。
  - `Qwen3.7-Plus`：保留为**高准确备选**（若实测潦草手写有误判，改环境变量 `DASHSCOPE_VLM_MODEL=qwen3.7-plus` 即可切换）。

---

### 2.3 语音合成 TTS — `qwen-audio-3.1-tts-flash`

- **官方文档**：https://docs.bailian.console.aliyun.com/zh/model-studio/qwen-audio-tts-client-events
- **代码适配器**：[dashscopeTts.adapter.ts](../vipaa-worker/src/adapters/dashscopeTts.adapter.ts)
- **关联 TDD**：[tdd_m1_content_and_distribution.md](./tdd/tdd_m1_content_and_distribution.md) §4.3 / §5.5
- **接口地址**（WebSocket）：`DASHSCOPE_TTS_WS_URL`
  - 默认：`wss://dashscope.aliyuncs.com/api-ws/v1/inference`
  - Workspace 专属：`wss://{WorkspaceId}.cn-beijing.maas.aliyuncs.com/api-ws/v1/inference`
- **握手请求头**：
  - `Authorization: Bearer ${DASHSCOPE_API_KEY}`
  - `X-DashScope-WorkSpace: ${DASHSCOPE_WORKSPACE_ID}`（可选，配置时携带）
- **默认参数**：`voice = longanhuan_v3.1`、**固定 `format = mp3`**、`sample_rate = 24000`（全端 `<audio>` 原生播放）
- **Client Events 交互时序**：
  1. 建连后发送 `run-task`（携带 `model`、`voice`、`format`、`sample_rate`）。
  2. 收到服务端 `task-started` 后，按句末标点分段发送一个或多个 `continue-task`（`payload.input.text`）。
  3. 发送 `finish-task` 触发尾段合成。
  4. 接收二进制音频帧与 `result-generated`（读取 `usage`）。
  5. 收到 `task-finished` 后关闭 socket，拼接音频上传私有 OSS/S3 并执行 `tts_text_hash` CAS 回写。
- **SCF / Serverless 部署注意事项**：
  - `vipaa-worker` 作为 **出站 `wss://` 客户端** 完全支持腾讯云 SCF（需确保有公网出向 / NAT 网关放行 `443` 端口）。
  - 建议将 Worker 函数执行超时设为 **≥ 90–120 秒**（适配器单次默认超时 `60s`，结束即关闭连接，不挂起长连接）。
- **为什么不选其他候选**：
  - `qwen-audio-3.1-tts-next`：Audiogen 统一音频生成，输入单价贵 4 倍（`6 元` vs `1.5 元`），纯文本朗读用不上。
  - `cosyvoice-v2`：适合声音克隆场景（二期备选），价格约翻倍。
  - `sambert`：传统引擎，机械感明显。
  - `MiniMax speech-2.6 / 2.8`：拟真度高但价格高出约一个数量级，且需额外维护第二家供应商密钥与账单。
  - `qwen-audio-3.0-tts-flash`（`1 元/每万字符`）：保留为按字符计费备选，后续可实测音质与账单后按环境变量切换。

---

## 3. 计费标准对比（以百炼控制台实时价格为准）

> *实际账单以阿里云百炼控制台实时价格、资源包与折扣为准。*

### 3.1 当前默认主力模型

| 模型 | 计费单位 | 控制台单价 | Vipaa 业务估算 | 并发限制 |
| :--- | :--- | :--- | :--- | :--- |
| **`qwen-audio-3.1-understanding`** | Token（输入含音频 token + 提示词 token；输出 token） | 输入 **`6 元 / 百万tokens`**；输出 **`2.7 元 / 百万tokens`**（2027-01-01 百炼控制台核对，写入 `DASHSCOPE_UNDERSTANDING_*_PRICE_PER_M_TOKENS`） | 实测单次 13–16 秒背诵约 `460–500 token`；按控制台单价约 **`0.0029 元 / 次`** | RPM `1200` / TPM `1000000` |
| **`qwen3.8-flash`** | Token | 输入 **`0.8 元 / 百万tokens`**（缓存命中 **`0.1 元`**）<br>输出 **`2.7 元 / 百万tokens`**<br>Batch File：输入 `0.4` / 输出 `1.35 元` | 单张拍图（≈2K 入 + 700 出）≈ **`0.0036 元 / 张`** | 随账号等级 |
| **`qwen-audio-3.1-tts-flash`** | Token（模型详情页） | 输入 **`1.5 元 / 百万tokens`**<br>输出 **`12 元 / 百万tokens`** | 1 万字 ≈ 2,000s 音频；按 25–50 tokens/s 约 **`0.6–1.2 元 / 万字`**<br>*（若按模型列表页展示的字符档位则为 `1.4 元/万字符`）* | RPM `180` |

### 3.2 备选 / 已排除模型参考

| 类型 | 模型 | 价格 | 备注 |
| :--- | :--- | :--- | :--- |
| ASR | `qwen-audio-3.0-asr-flash` | 原基线 `0.00022 元 / 秒` | 已弃用：实测会自动纠正名句误读（六千尺/落八天 → 三千尺/落九天），提示词/上下文无法阻止 |
| ASR | `qwen-audio-3.1-asr-flash` / `qwen-audio-4-asr` | 以百炼控制台为准 | 单模型在录音 A 上仍被纠成原文，稳定性不足 |
| ASR | `fun-asr-flash-2026-06-15` | 以百炼控制台为准 | 录音 B 被纠成原文；保留为配置可回退的纯 ASR 链路 |
| ASR | `qwen3-asr-flash` | `0.00022 元 / 秒`（控制台） | 识别效果好但控制台标注「即将下线」 |
| ASR | `paraformer-v2` | 以百炼控制台为准 | 异步任务接口；不脑补但「银河」误识别为「萤火 / 已是火」 |
| ASR | `qwen-audio-3.1-asr-flash-filetrans` | 输入 `0.8` / 输出 `2.7 元 / 百万tokens` | 异步文件转写，RPM 600 |
| ASR | `qwen-audio-3.1-asr-flash-message` | 输入 `6` / 输出 `4.5 元 / 百万tokens` | RPM 1.2K，高价 |
| VLM | `qwen3.7-plus` | 输入 `2` / 输出 `8 元 / 百万tokens` | 高精度手写备选（≈ `0.01 元/张`） |
| VLM | `qwen3.7-flash` | 输入 `0.2` / 输出 `0.8 元 / 百万tokens` | 极低成本简单题备选 |
| VLM | `qwen3.8-max` | 输入 `12` / 输出 `36 元 / 百万tokens` | 成本过高，不推荐 |
| VLM | `qwen4-max` | 输出 `30 元 / 百万tokens` | 成本过高，不推荐 |
| VLM | `qwen-vl-ocr` | 输入 `0.3` / 输出 `0.5 元 / 百万tokens` | 纯 OCR，不适合判分批改 |
| TTS | `qwen-audio-3.0-tts-flash` | **`1 元 / 万字符`** | 账单最可预测的备选 |
| TTS | `qwen-audio-3.1-tts-next` | 输入 `6` / 输出 `12 元 / 百万tokens` | Audiogen，不推荐 |

---

## 4. 环境变量清单

> 生产环境严格要求使用 `DASHSCOPE_API_KEY_CIPHER`（经 `@topeetop/env-secure-conf` + `SECRET_MASTER_KEY` 解密），禁止配置明文 `DASHSCOPE_API_KEY`。

| 变量名 | 所属服务 | 默认值 | 说明 |
| :--- | :--- | :--- | :--- |
| `DASHSCOPE_API_KEY_CIPHER` | backend / worker | — | 百炼 API Key 密文（生产必填） |
| `DASHSCOPE_API_KEY` | backend / worker | — | 仅开发/测试环境明文 Key（生产禁用） |
| `DASHSCOPE_BASE_URL` | backend / worker | `https://dashscope.aliyuncs.com` | 百炼 HTTP REST 基础域名（可填 Workspace 域名） |
| `DASHSCOPE_ASR_MODEL` | backend | `qwen-audio-3.1-understanding` | 语音背诵转写模型 ID（音频理解模型） |
| `VOICE_RECITE_TRANSCRIBE_MODE` | backend | `UNDERSTANDING` | 听音核对模式：`UNDERSTANDING`（音频理解，默认）或 `PLAIN_ASR`（回退纯 ASR，需重启后端） |
| `DASHSCOPE_PLAIN_ASR_MODEL` | backend | `fun-asr-flash-2026-06-15` | 二级回滚纯 ASR 链路模型 ID（仅 `PLAIN_ASR` 模式生效） |
| `DASHSCOPE_UNDERSTANDING_INPUT_PRICE_PER_M_TOKENS` | backend | `6`（百炼控制台 2027-01-01 核对；代码 schema 兜底 0） | 音频理解模型输入单价（元 / 百万 tokens），用于全站成本熔断估算；未配置时成本估算保底 1 分 |
| `DASHSCOPE_UNDERSTANDING_OUTPUT_PRICE_PER_M_TOKENS` | backend | `2.7`（百炼控制台 2027-01-01 核对；代码 schema 兜底 0） | 音频理解模型输出单价（元 / 百万 tokens） |
| `DASHSCOPE_VLM_MODEL` | backend | `qwen3.8-flash` | 拍图批改视觉理解模型 ID |
| `DASHSCOPE_TTS_WS_URL` | worker | `wss://dashscope.aliyuncs.com/api-ws/v1/inference` | TTS WebSocket 接入地址 |
| `DASHSCOPE_WORKSPACE_ID` | worker | — | 可选；设置后发送 `X-DashScope-WorkSpace` 握手头 |
| `DASHSCOPE_TTS_MODEL` | worker | `qwen-audio-3.1-tts-flash` | 示范朗读合成模型 ID |
| `DASHSCOPE_TTS_VOICE` | worker | `longanhuan_v3.1` | 示范朗读默认音色 |

占位模板见 [vipaa-backend/.env.example](../vipaa-backend/.env.example) 与 [vipaa-worker/.env.example](../vipaa-worker/.env.example)。
