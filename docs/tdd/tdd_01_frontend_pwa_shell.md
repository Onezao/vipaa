/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

# TDD-01 — 前端 PWA 应用外壳、更新硬保护与横向基础能力 (`Frontend PWA Shell`)

| 字段 | 说明 |
| :--- | :--- |
| **层级与定位** | Layer 1 — 唯一纯前端横向底座（应用外壳、PWA 生命周期、离线续学与前端能力注册表） |
| **覆盖模块 / PRD** | [m0_workspace_and_home.md](../prd/m0_workspace_and_home.md) · [m0_pwa_install_and_update.md](../prd/m0_pwa_install_and_update.md) · [m0a_auth_and_account.md](../prd/m0a_auth_and_account.md)（前端交互） · [m2_review_queue_and_study.md](../prd/m2_review_queue_and_study.md) §4.4 |
| **关联架构规范** | [TDD_STANDARDS.md](../TDD_STANDARDS.md) · [DESIGN.md](../../DESIGN.md) · [CODING_STANDARDS.md §8](../CODING_STANDARDS.md) · [tdd_00_platform_and_schema.md](./tdd_00_platform_and_schema.md) |
| **文档状态** | 已通过 Red-Team 复审 · 封板待实施 (Approved) |
| **创建与更新日期** | 2026-12-27（初稿并经 Red-Team 复审修订：媒体变更强制轮换 `idempotencyKey` 防 `422` 死循环、心跳时长 `localStorage` 补报与后端滑动窗幂等、拍图零重库原生 EXIF 防双旋、同源 HttpOnly Cookie + Bootstrap Gate、多标签页 `BroadcastChannel` SW 协商 + `ChunkLoadError` 兜底 + 禁 `tdesign-vue-next`） |

---

## 1. 背景与上下文 (Context)

Vipaa 前端是以 **手机与平板竖屏为核心（390×812 主设计视口，宽屏自适应居中）** 的 Vue 3 + Vite 6 + Tailwind CSS + TDesign PWA 应用（`vipaa-frontend`，本地端口 `5174`）。用户高频在移动端弱网、锁屏切后台、录音背诵与手写拍图等沉浸场景下使用应用，同时涵盖「首页 / 任务库 / 创作 / 我的」四大一级工作台及若干二级沉浸子页。

本 TDD 作为 **Layer 1 唯一纯前端横向底座**，统一固化应用外壳规范、路由与组件库审计红线、PWA 安装与三级更新硬保护、并发鉴权保活、IndexedDB 24 小时离线草稿、有效学习时长计时器、`StepRunnerRegistry` 任务执行器外壳以及全站 `zh-CN / en-US` 双语与错误码映射机制，避免 L2 业务页面（M1 / M2 / M4）与 L3 能力组件（背诵 / 默写 / 填空）重复建设基础能力。

---

## 2. 问题定义与设计原则 (Problem Statement & Motivation)

| 前端核心痛点 | 不解决的后果 | 本底座应对策略 |
| :--- | :--- | :--- |
| **PWA 自动刷新打断录音/批改/表单** | 现有脚手架默认 `autoUpdate + skipWaiting: true`，新版本上线瞬间强制接管会导致背诵录音中断、批改结果丢失、创作输入清空 | 切换为 **`registerType: 'prompt'`（`skipWaiting: false`）**，由 `PwaUpdateCoordinator` 实施三级在途保护（L1 沉浸/批改/脏表单无限期暂缓、L2 上传 60s、L3 提交 30s） |
| **弱网多并发请求同时 401 刷新冲突** | 首页并发拉取待办、热力条、用户信息时若 Access Token 刚过期，会同时发出多次 Refresh 请求触发 Token 轮换互踢强制登出 | 封装 **Single-Flight 并发刷新队列**：首个 401 发起唯一一次 Refresh，其余在途请求挂起等待并复用新 Token 重放 |
| **切后台/锁屏/断网导致录音照片丢失** | 学生录完 3 分钟背诵或拍完 3 张默写照片后切后台接电话或弱网失败，被迫重录重拍引发强挫败感 | 通过 `OfflineDraftStore`（IndexedDB，按 `account_id` 隔离，24h 自动过期）即时持久化答题进度、媒体 Blob 与稳定 `idempotency_key` |
| **前端静音/大图直传浪费配额与流量** | 全程静音音频、iPhone 旋转歪斜原图或 >10MB 大图直接传云端，导致 ASR 误判扣配额、上传超时或引入 MB 级解码库拖慢首屏 | 端侧原生 **Web Audio API 静音预检（零 WASM）** + **`accept` 系统级转码 + `createImageBitmap(from-image)` 自动正向去 EXIF 压缩** 后直传私有桶 |
| **各业务页各写一套外壳与计时/降级逻辑** | 新增「学课文 / 考试」等二期能力时要复制一遍顶栏、有效时长、草稿、人工通过与熔断降级逻辑 | 抽离 **`StepRunnerRegistry`（编译期策略注册）** + 统一 `StudyShell` 外壳，业务组件只关心单步交互 |

---

## 3. 范围定义 (Scope)

### 3.1 本期交付范围 (`In Scope — Phase 1 MVP`)
- **全局应用外壳与路由体系**：4 个一级主 Tab（`首页 / 任务库 / 创作 / 我的`）与二级子页显隐规则、统一 Indigo 品牌渐变顶栏（右侧固定 `?` 帮助入口）、iOS 安全区适配、宽屏响应式容器（常规 `640–720px`，创作编辑 `960–1024px`）。
- **基础 UI 组件封装与审计门禁**：`src/components/ui/` 统一封装弹窗、底部抽屉、选择器与表单输入（对齐 `DESIGN.md` B 方案紧致高度），100% 通过 `npm run audit:ui`。
- **6 大前端横向基础模块**：`AuthSessionClient`（`+86` 登录态与 Single-Flight 保活）、`PwaUpdateCoordinator`（三级更新硬保护 + 双环境隔离）、`InstallGuideManager`（5 环境安装引导 + 168h 抑制 + 微信内极窄特例）、`OfflineDraftStore` & `MediaPreprocessor`、`StudyTimerEngine`（Page Visibility + 60s 无操作暂停）、`StepRunnerRegistry` & `I18nErrorMapper`（`zh-CN / en-US` + `UTC+8` 格式化）。

### 3.2 本期范围外 (`Out of Scope — Phase 1`)
- 各垂直业务页的具体业务状态机与数据编排（M1 内容创作/订阅码归口 `tdd_m1`，M2 队列/复习归口 `tdd_m2`，M4 热力图/错题归口 `tdd_m4`）。
- 各 AI 能力内部评阅 UI 细节（背诵波形与逐字 Diff 归口 `recite_asr_api_tech_spec.md`，1~3 图多页标注与书写评级归口 `vision_grading_api_tech_spec.md`）。
- 二期前端【管理员管理】后台页与桌面端复杂多列管理表格。

---

## 4. 前端总体架构、路由与 UI 审计红线 (Architecture, Routing & UI Guardrails)

### 4.1 总体分层架构

```mermaid
flowchart TB
    subgraph Views["页面与能力视图层 (100% Tailwind · 复用 components/ui/)"]
        TABS["一级 4 Tab 壳层<br/>首页 / 任务库 / 创作 / 我的"]
        SUB["二级子页壳层 (隐藏底栏)<br/>学习记录 / 题目管理 / 订阅码 / 安全设置"]
        STUDY["沉浸学习外壳 (StudyShell)<br/>托管计时 / 草稿 / L1 更新锁 / 自查降级"]
        RUNNERS["StepRunnerRegistry (静态注册表)<br/>voice_recite · vision_dictation · vision_blanks"]
    end

    subgraph CoreFE["6 大前端横向底座 (src/core & stores)"]
        AUTH["AuthSessionClient<br/>+86 鉴权 · Single-Flight 刷新"]
        PWA["PwaUpdateCoordinator<br/>三级保护锁 · SW prompt 激活"]
        INST["InstallGuideManager<br/>5 环境识别 · 168h 抑制"]
        DRAFT["OfflineDraftStore + MediaPreprocessor<br/>IndexedDB 24h · Web Audio 静音 · EXIF/压缩"]
        TIMER["StudyTimerEngine<br/>Visibility · 60s 静默暂停 · 增量上报"]
        I18N["I18nErrorMapper + TimezoneUtil<br/>zh-CN / en-US · 固定 UTC+8"]
    end

    subgraph Ext["服务端与浏览器宿主"]
        API["vipaa-backend (/api/v1)"]
        S3["国内私有对象存储 (预签名直传)"]
        SW["Workbox Service Worker (prompt)"]
        IDB[("IndexedDB (vipaa_offline_drafts)")]
    end

    TABS & SUB --> CoreFE
    STUDY --> RUNNERS
    STUDY --> DRAFT & TIMER & PWA & I18N
    AUTH --> API
    DRAFT --> IDB & S3
    PWA --> SW
```

### 4.2 路由分组与壳层显隐契约

| 路由分组 | 代表路径 | 顶栏规则 | 底栏显隐 | 容器宽屏上限 | 鉴权守卫 |
| :--- | :--- | :--- | :---: | :---: | :---: |
| **认证页** | `/auth/login` · `/auth/register` · `/auth/reset-password` | 无主底栏，轻量顶栏含语言切换 | 隐藏 | `480px` 居中 | 游客可访问；已登录自动跳 `/home` |
| **一级主 Tab** | `/home` · `/library` · `/create` · `/me` | 品牌渐变通栏，左侧页面真实标题 + 右侧 `?` 帮助图标（**严禁**放 `< 返回` 或主操作按钮） | **显示（4 项）** | `640–720px` | 强制登录；按 `account_status` 守卫 |
| **创作编辑二级页** | `/create/groups/:groupId/tasks` · `/create/groups/:groupId/codes` | 左侧 `< 返回` + 页面标题 + 右侧 `?` | 隐藏 | **`≥1024px` 放宽至 `960–1024px`** | 强制登录；离页检查脏表单锁 |
| **学习与记录二级页** | `/study/:taskId` · `/records` · `/library/groups/:groupId` | 左侧 `< 返回` + 页面标题 + 右侧 `?` | 隐藏 | `640–720px` | 强制登录；`/study/*` 启用 `overscroll-behavior: contain` |
| **账号安全二级页** | `/me/profile` · `/me/study-settings` · `/me/change-password` · `/me/rebind-phone` · `/me/delete-account` | 左侧 `< 返回` + 页面标题 + 右侧 `?` | 隐藏 | `640–720px` | 强制登录 |

### 4.3 强制 UI 组件封装与静态审计红线（对齐 `DESIGN.md §4/§8` 与 `scripts/ui-audit.mjs`）
1. **统一 `src/components/ui/` 基础件与单一组件库约束**：一期**仅允许**使用 `tdesign-mobile-vue`（**严禁导入 `tdesign-vue-next`**，编码 Phase 1 同步从 `package.json` 清理该冗余依赖，杜绝双套 `--td-*` CSS 变量冲突与包体膨胀）；全部弹窗（`AppDialog`）、底部抽屉（`AppSheet`）、选择器（`AppSheetSelect`）、筛选胶囊（`FilterPills`）与按钮/输入统一封装 B 方案紧致高度（独立主 CTA 与输入框 `h-10` 40px、常规按钮 `h-9` 36px、低频/卡内按钮 `h-7~h-8`，触控热区满足 `≥44pt`）。
2. **6 项自动化 UI 门禁（`npm run audit:ui --workspace=@topeetop/vipaa-frontend` 必须 100% 通过）**：
   - 零自定义 `<style>` 块与非白名单 `.css` 导入（100% Tailwind）；
   - 禁用对比度不达标的 `text-slate-400`；
   - 禁用原生 `<select>`，统一走底部抽屉选择器；
   - 禁用 `v-html`（仅显式白名单注释 `vipaa-ui-allow: svg-captcha` 的图形验证码容器除外）；
   - 禁用面向用户的开发术语（`M0~M5`、`PostgreSQL`、`Monorepo`、`SSE`、`原型` 等）；
   - 禁用在 `src/views/**` 内手写 `fixed inset-0` 遮罩层，强制复用 `components/ui/` 容器。

---

## 5. 六大前端横向底座契约 (Shared Frontend Platform Modules)

### 5.1 认证会话与并发保活网关 (`AuthSessionClient`)
- **认证交互与同源 Cookie 架构约束（对齐 [M0A](../prd/m0a_auth_and_account.md)）**：
  - 仅支持中国大陆 11 位 `+86` 手机号注册与「手机号 + 密码」登录；前端对手机号做格式即时校验，短信重发统一维护持久化 `120 秒` 倒计时（防刷新页面绕过界面冷却）；
  - 连续错密达 `2` 次后端返回需验证标志时展开图形验证码（`svg-captcha` 白名单渲染）；连错 `5` 次展示 24h 锁定与跳转找回密码入口；
  - **Token 存储与 CSRF 拍板（同源反代前提）**：前端静态站与 `/api/v1/*` 必须部署在同一域名反代下（规避 iOS Safari ITP 拦截第三方 Cookie）。Access Token **仅驻内存**；Refresh Token 固定存 **`HttpOnly; Secure; SameSite=Lax` Cookie**（默认勾选「记住我」签发 `Max-Age=7d` 活跃滑动续期；用户取消勾选「记住我」签发无 `Max-Age` 的 Session Cookie，关应用即失效）；`/api/v1/auth/refresh` 强校验 `Origin` 与自定义头 `X-Requested-With: vipaa-pwa` 防 CSRF，严禁将任何 Token 写入 URL Query、`localStorage` 或日志。
- **冷启动 Bootstrap Gate（消除桌面 PWA 闪跳登录页）**：
  - 由于 Access Token 仅驻内存，冷启动或整页刷新时路由守卫在执行跳转前，先进入一次性 `authReady` 启动门控（展示轻品牌骨架屏）并静默尝试 1 次 `POST /api/v1/auth/refresh`：成功即注入内存 Access Token 直达目标路由，失败（`401`）才跳转 `/auth/login`（保留 `redirect`）。
- **Single-Flight 并发刷新队列**：
  - 当多个并发 API 同时收到 `401 TOKEN_EXPIRED` 时，仅允许首个请求触发 `POST /api/v1/auth/refresh`，其余请求压入等待队列；刷新成功后用新 Access Token 统一重放挂起请求，**每个原请求最多自动重试 1 次**以防死循环。
- **状态异常精确分流（不误踢、不误清表单）**：
  - 收到 `401 TOKEN_REVOKED / REFRESH_EXPIRED` 或 `403 ACCOUNT_BANNED / ACCOUNT_DELETED`：立即清空本机登录态与内存敏感状态，保留当前目标路由为 `redirect` 参数并跳转 `/auth/login`，同时按错误码展示明确原因（如「账号已在其他设备修改密码」或「账号已被封禁」）；
  - 收到网络断连 / `5xx` 超时：**严禁**清空登录态或用户已填表单内容，也严禁误判为账号封禁，仅弹出可重试网络提示。

### 5.2 PWA 三级更新硬保护与双环境隔离 (`PwaUpdateCoordinator`)

```mermaid
stateDiagram-v2
    [*] --> Idle: 应用启动 (不触发自动刷新)
    Idle --> WaitingUpdate: 检测到新版本 SW (waiting)
    WaitingUpdate --> CheckLocks: 检查全局在途保护锁

    CheckLocks --> DeferredL1: 存在 L1 硬保护锁<br/>(录音/拍图预览/等待批改/未保存创作表单)
    DeferredL1 --> CheckLocks: L1 锁全部释放 (永不超时强刷)

    CheckLocks --> WaitingL2: 存在 L2 上传锁 (上限 60s)
    CheckLocks --> WaitingL3: 存在 L3 普通提交锁 (上限 30s)

    WaitingL2 --> ApplyUpdate: 锁归零 或 达 60s 上限(写核对提示标记)
    WaitingL3 --> ApplyUpdate: 锁归零 或 达 30s 上限(写核对提示标记)
    CheckLocks --> ApplyUpdate: 无任何在途锁

    ApplyUpdate --> Reloaded: 发送 SKIP_WAITING -> 单次平滑刷新 (同版本最多 1 次)
```

- **强制配置修正（解决脚手架冲突）**：
  - `vipaa-frontend/vite.config.ts` 中 `VitePWA` 必须由脚手架初始的 `registerType: 'autoUpdate' + skipWaiting: true` 调整为 **`registerType: 'prompt'` + `workbox.skipWaiting: false`**，把激活控制权 100% 交由 `PwaUpdateCoordinator`，彻底根除新 SW 后台静默接管引发的资源错配或中断。
- **三级在途保护锁注册契约**：
  - 底座提供统一的 `acquireUpdateLock(level: 'L1' | 'L2' | 'L3', ownerKey: string) => release()`：
    - **L1 硬保护（无限期暂缓）**：录音进行中、拍图预览/裁剪确认中、批改提交等待返回中、创作新建/导入/单题编辑表单存在未保存改动；
    - **L2 文件上传保护（上限 60s）**：非沉浸学习态上传（头像、手动上传文件等）；
    - **L3 普通提交保护（上限 30s）**：普通表单与学习设置保存。
  - **多标签页跨页协商与 `ChunkLoadError` 兜底（防双开击穿 L1 锁与白屏）**：
    - 任一标签页准备发送 `SKIP_WAITING` 前，须通过 **`BroadcastChannel('vipaa-pwa-update')`**（不支持时降级 `localStorage` storage 事件）广播一次 100ms 探询；只要**任意同源活跃标签页**回复持有 L1 硬保护锁，全站暂缓激活新 SW，杜绝 Tab B 激活新 SW 导致正在录音/编辑的 Tab A 被 `controllerchange` 强刷丢数据；
    - Vue Router 全局 `onError` 捕获异步分包失效（`ChunkLoadError` / 动态 `import()` 404）：若当前页无 L1 锁则执行一次性安全重载（防循环），若持有 L1 锁则弹出轻提示引导用户保存后再刷新，绝不白屏卡死。
  - **更新边界铁律**：首次冷启动安装 SW 绝不刷新；同一新版本号周期内通过 `sessionStorage` 记录版本号保证**最多刷新 1 次**；等待期间静默无弹窗、无倒计时；仅当 L2/L3 超时强制切换时写入一次性标记，刷新进入后弹轻提示「若刚才有未完成的操作，请核对提交结果」。
- **手动检查更新与清理离线数据（对齐 [m0_pwa §4.4](../prd/m0_pwa_install_and_update.md)）**：
  - 「检查更新」主动调用 `registration.update()`，区分“正在更新 / 已是最新版本 / 暂时无法检查，请稍后重试”；
  - 「清理离线数据」仅清空 Workbox 静态页面/资源 CacheStorage，**物理保留登录态、语言偏好、168h 安装抑制标记及 IndexedDB 中未过期的学习草稿**。
- **测试 / 生产双环境视觉与缓存物理隔离**：
  - 沿用 `APP_ENV`（`test` / `product`）独立 `manifestId`（`/vipaa-test/` vs `/vipaa-product/`）、独立 `cacheId` 与独立主题色；`test` 环境顶栏上方常驻可识别测试环境轻横幅，严禁两环境共享离线缓存或桌面快捷方式。

### 5.3 桌面安装引导与微信内特例 (`InstallGuideManager`)
- **展示位置硬隔离**：自动轻提示条**仅允许**在「我的」页顶部展示（满足未处于 `standalone` 桌面模式且未在 `168 小时` 抑制期内）；登录/注册/首页/任务库/创作/学习记录/沉浸学习页**严禁**出现任何自动安装弹窗或提示条。
- **微信内极窄特例**：检测 UA 为 `MicroMessenger` 时，仅允许在顶栏下方展示一条单行可关闭轻条（提示“微信内可能影响录音与添加到桌面，建议点右上角在浏览器中打开”），关闭后写入 `sessionStorage` 当前会话不再出现。
- **5 种宿主环境分流**：按优先级识别 ① 原生支持 `beforeinstallprompt`（展示一键「安装」主按钮）→ ② 微信内置浏览器（先引导右上角在浏览器打开）→ ③ iOS Safari（分享图标 → 添加到主屏幕图文步骤）→ ④ 三星 Internet（非原生时展示三星菜单专属步骤，不回落通用文案）→ ⑤ 其他手机/平板/桌面浏览器通用步骤；用户取消或点击「暂不」即写入 `168h` 本地抑制时间戳，「我的 → 安装到桌面」手动入口常驻且不受抑制。

### 5.4 端侧 24h 离线草稿与媒体预处理 (`OfflineDraftStore` & `MediaPreprocessor`)
- **IndexedDB 离线草稿存储（`vipaa_offline_drafts`）**：
  - 主键采用复合键 `{account_id}:{task_id}:{step_id}`，实现同设备多用户先后登录的**逻辑隔离**；退出登录或账号注销时主动清除当前 `account_id` 命名空间下的本地敏感草稿；
  - 字段契约：`draftKey`、`accountId`、`taskId`、`stepId`、`capabilityKey`、`practiceMode`、`idempotencyKey`、`mediaBlobs[]`（未上传音频/压缩后 1~3 张图）、`uploadedMediaKeys[]`（已完成预签名上传的键，避免重复上传）、`updatedAt`、`expiresAt`（`updatedAt + 24h`）；
  - **`idempotencyKey` 不可变载荷轮换铁律（防撞 `422` 糊图幂等缓存死循环）**：`idempotencyKey` 仅绑定**单次不可变提交载荷**——**仅当网络超时/断连重试完全相同的未改动媒体时复用**，以命中后端 Step 0 幂等；一旦用户对草稿媒体做任何修改（重录音频、增/删/重拍/重排任意照片）或收到 `422 IMAGE_UNREADABLE_BLURRY` 后替换模糊照片，**必须立刻轮换生成全新的 `idempotencyKey`**，严禁带着旧键提交新照片触发后端重放旧 `422` 响应；
  - 启动与进入学习页时惰性清理 `expiresAt < Date.now()` 的过期草稿；仅恢复最近 24 小时内的未完成进度。
- **端侧媒体预处理管线（零 WASM / 零重型解码库 / 防双旋）**：
  - **语音录制与静音前置拦截**：`MediaRecorder` 优先选用 `audio/mp4`（次选 `audio/mp4;codecs=mp4a.40.2`，Chromium / iOS Safari 均支持；对象存储白名单仅接受 `audio/mpeg`、`audio/mp3`、`audio/mp4`、`audio/m4a`、`audio/x-m4a`、`audio/wav`、`audio/x-wav`、`audio/ogg`，**不含 `audio/webm`**，故 Firefox 录制的 `audio/webm` 暂不支持，记为已知限制）；录音过程通过浏览器原生 **Web Audio API `AnalyserNode`** 采样实时波形与有效能量帧，提交前兜底核验时长 `≥ 2s` 且有效音量 RMS 达标，**`< 2s` 或全程静音在本机立即拦截提示重录（不上传、不扣配额、零 WASM 依赖）**。
  - **拍图正向压缩与零重库 HEIC 策略**：支持 `1~3` 张图，文件选择器固定 `accept="image/jpeg,image/png,image/webp"`（iOS 系统相册自动透明将 HEIC 转为 JPEG，**一期严禁引入 MB 级前端 HEIC 解码库**）；统一调用浏览器原生 `createImageBitmap(file, { imageOrientation: 'from-image' })` 绘入 Canvas 完成等比缩放压缩（默认长边 `≤ 1600px`，可配至 `2048px`，单张 `≤ 4MB`）——**自动正向且剥离 EXIF GPS 位置隐私，严禁手写读取 EXIF Orientation 二次旋转导致照片倒置**；桌面端若用户强行拖入原生 `.heic` 导致解码报错，捕获异常并给出清晰双语格式指引。
  - **预签名直传头一致性**：提交批改前先 `POST /api/v1/media/presign-upload` 取得 `media_key` 与 `upload_url`，再以 `fetch(upload_url, { method: 'PUT', body: blob, headers: { 'Content-Type': <规范化 MIME> }, credentials: 'omit' })` 直传对象存储；`Content-Type` 必须与预签名 `content_type` 字符串完全一致（签名覆盖 `content-type` 与 `content-length`），MIME 需先去掉 `;codecs=…` 等参数。

### 5.5 沉浸有效学习时长引擎 (`StudyTimerEngine`)
- **激活范围**：仅当用户处于沉浸学习页（`StudyShell`：听示范音、录音背诵、拍图预览提交、查看本次批改结果）时启动计时，浏览列表、设置页或创作页均不计时。
- **真实有效时长防挂机规则（对齐 [M2 AC-M2-10](../prd/m2_review_queue_and_study.md#L172)）**：
  - 监听 `document.visibilitychange` 与 `window.pagehide`：页面切后台或锁屏瞬间立即暂停计时，并**自动暂停正在播放的示范朗读音频**；
  - 前台无交互检测：连续 **`60 秒`** 无触摸/点击/按键事件自动暂停计时（**正在播放示范朗读或录音进行中视为活跃学习，免于 60 秒暂停**），用户重新交互立即续计；
  - **增量心跳同步与 `localStorage` 零丢单补报**：每累计 `30 秒` 有效时长或在离开学习页 / 批改提交前，生成含 `batchId`、`studyDate`（北京时间）、`deltaSec`（单批上限 `≤ 90s`）的轻量未确认包先暂存 `localStorage`（按 `account_id` 隔离，仅几十字节），随后调用 `POST /api/v1/study/heartbeat`（离页 best-effort 使用 `keepalive: true`）；收到 `200` 后立即清除对应暂存包；若收到 `400 / 422` 不可重试错误（如超过次日补报窗口的 `HEARTBEAT_STUDY_DATE_EXPIRED`）同样主动丢弃该过期暂存包防死循环；若因切后台 `keepalive` 撞上 `401` 过期或断网未确认，**下次进入任意业务页或提交批改拿到有效 Token 后自动补报**，后端对照 `vipaa.daily_study_stats.recent_heartbeat_batches`（近 20 批滑动窗）幂等去重累加，彻底避免热力图差几秒未点亮或重发翻倍。

### 5.6 任务步骤执行器注册表 (`StepRunnerRegistry`) 与双语/时区规范
- **编译期静态注册表（对齐 [TDD_STANDARDS.md §2.6](../TDD_STANDARDS.md)）**：
  - 维护 `Map<CapabilityKey, AsyncStepRunner>`，一期静态注册 `voice_recite`、`vision_dictation`、`vision_blanks`；二期新增 `tts_shadowing`、`exam_paper` 等仅需追加注册项，零侵入外壳。
  - **标准外壳-执行器通信契约**：
    - `StudyShell` 向下传递：`task`、`step`、`draft`、`quotaState`、`practiceMode`、`isCircuitBroken`；
    - `StepRunner` 向上抛出：`@save-draft(patch)`、`@lock-change({ level, active })`（自动联动 PWA L1 硬保护）、`@media-active(boolean)`（联动有效时长 60s 免暂停）、`@submit(payload)`、`@complete(result)`；
    - 顶部进度条、有效时长计时、示范音播放控制、配额耗尽/熔断时的「对照原文自查」降级卡片与 `20% <= score < 85%` 时的「人工通过」入口全部由 `StudyShell` 统一承接。
- **一期落地结构（学习闭环接线）**：路由 `/study/:taskId` 挂载会话容器 `StudySessionView.vue`（负责拉取单题上下文、预签名直传与批改提交、人工通过、移至队尾、下一项与 `StudyTimerEngine` 心跳）；`StudyView.vue` 承担 `StudyShell` 职责并直接内联 `voice_recite / vision_dictation / vision_blanks` 三个执行器（顶部模式与计时条、移至队尾、配额/熔断自查降级卡、`20% <= score < 85%` 人工通过入口、结果卡均在此承接）；`StepRunnerRegistry` 暂未接入，待二期多步骤任务模板（`steps.length > 1`）时按本节契约启用。
- **双语（`zh-CN / en-US`）与固定北京时间展示**：
  - 全部界面文案、表单校验、按钮与空态通过 `vue-i18n` 字典维护，严禁模板硬编码不可切换中文；
  - 后端所有大写下划线 `ApiError.code` 统一经 `I18nErrorMapper` 映射至 `errors.<CODE>`（未命中时兜底通用友好提示，永不向用户裸露英文堆栈或内部表名）；
  - 前端提供唯一 `formatBeijingDate / formatBeijingDateTime` 工具（显式 `timeZone: 'Asia/Shanghai'`），所有打卡日期、热力图格子、配额重置倒计时严格按北京时间渲染，不受设备本地时区影响。

---

## 6. 风险、监控与回滚方案 (Risks, Observability & Rollback)

| 风险 | 影响 | 概率 | 缓解措施 |
| :--- | :---: | :---: | :--- |
| iOS Safari PWA 切后台超过数分钟后 WebView 被系统回收内存导致内存态丢失 | 高 | 中 | 录音分段结束、选图压缩完成及答题关键动作即刻落盘 `IndexedDB`（`OfflineDraftStore`），冷重启回到学习页自动弹出/恢复 24h 草稿。 |
| `MediaRecorder` 在不同 iOS / Android WebView 下编码格式差异或微信内录音受限 | 高 | 中 | 能力探测按 `audio/mp4 → audio/mp4;codecs=mp4a.40.2 → audio/mpeg → audio/wav` 降级选择（对象存储白名单不含 `audio/webm`）；微信内置浏览器顶部给出明确外跳浏览器轻提示；端侧静音预检异常时降级放行（避免误杀正常人声）并上报埋点。 |
| 某业务页面申请了 PWA L1 保护锁但异常退出未释放，导致用户长期无法更新新版本 | 中 | 低 | 所有保护锁通过 Vue 组件 `onUnmounted` 生命周期自动清理，并绑定当前路由守卫（离页强制回收所属页面的 L1 锁）。 |
| IndexedDB 在隐私浏览模式或存储配额满时写入失败 | 中 | 低 | `OfflineDraftStore` 封装优雅降级：捕获 `QuotaExceededError` 后先清理过期草稿重试，仍失败则回退至内存态并发出轻提示，绝不阻塞主流程提交。 |
| 并发 401 刷新出现死循环或错误清掉表单 | 高 | 低 | Single-Flight 刷新队列限定单请求最多重试 1 次，且明确将网络错误/`5xx` 与 `401/403` 鉴权失效解耦。 |

- **监控与可观测性**：前端捕获关键事件（PWA 更新触发与 L1 暂缓时长、IndexedDB 降级率、静音预检拦截率、Single-Flight Refresh 失败率、核心路由加载耗时），统一脱敏后上报至后端遥测入口（严禁上报手机号明文、Token 或音频/图片内容）。
- **回滚策略**：前端静态产物按版本号归档，发现严重回归时通过 CDN/托管平台回切前一稳定版本资源包；配合 `PwaUpdateCoordinator` 的正常更新流，在用户退出受保护态后平滑回退至稳定版本。

---

## 7. 测试策略与实施计划 (Testing & Implementation Plan)

### 7.1 测试策略
- **单元测试（Jest / Vitest 逻辑层）**：
  - `PwaUpdateCoordinator` 状态机测试：L1 无限期暂缓、L2 60s / L3 30s 超时切换与提示标记、跨标签页 `BroadcastChannel` 持 L1 锁阻断 `SKIP_WAITING`、同版本最多刷新 1 次；
  - `AuthSessionClient` 测试：冷启动 Bootstrap Gate、Single-Flight 并发 401（5 并发仅 1 次 Refresh）、记住我 vs 会话 Cookie、网络错误不踢登出；
  - `StudyTimerEngine` 测试：切后台立即暂停、无操作 60s 暂停、播放/录音豁免、`localStorage` 未确认增量包断网/401 后补报；
  - `OfflineDraftStore` 测试：多账号 key 隔离、媒体变更/`422` 重拍强制轮换 `idempotencyKey`、24h 自动清理、配额满优雅降级；
  - `formatBeijingDate` 跨时区设备测试（模拟设备处于 `UTC-8` 时仍精确输出 `Asia/Shanghai` 自然日）。
- **端到端与合规审计（Playwright + UI Audit）**：
  - 390×812 手机视口与 1024px 宽屏视口布局回归（4 Tab 切换、二级页隐藏底栏、安全区无遮挡）；
  - 每次变更必跑 `npm run audit:ui --workspace=@topeetop/vipaa-frontend` 与 `npm run build --workspace=@topeetop/vipaa-frontend`（含 `vue-tsc --noEmit`）。

### 7.2 分阶段实施计划
1. **Phase 1（工程基建与 UI 基础件 · 2d）**：修正 `vite.config.ts` 为 `registerType: 'prompt'`，移除 `package.json` 冗余 `tdesign-vue-next`，补齐 `src/components/ui/` 核心容器组件（B 方案尺寸）、全局路由壳层（含 `ChunkLoadError` 兜底）与 `zh-CN / en-US` i18n 骨架。
2. **Phase 2（鉴权与 PWA 底座 · 2d）**：实现 `AuthSessionClient`（同源 HttpOnly Cookie + Bootstrap Gate + Single-Flight 刷新与 `+86` 认证页联调）、`PwaUpdateCoordinator`（三级锁 + `BroadcastChannel` 跨页协商）与 `InstallGuideManager`（5 环境 + 168h 抑制 + 微信轻条）。
3. **Phase 3（离线草稿、媒体预处理与学习外壳 · 3d）**：实现 `OfflineDraftStore`（含 `idempotencyKey` 轮换铁律）、`MediaPreprocessor`（Web Audio 静音预检 + 原生 `createImageBitmap` 正向压缩）、`StudyTimerEngine`（含未确认心跳补报）与 `StepRunnerRegistry` + `StudyShell`。
4. **Phase 4（单测、真机验证与审计 · 1.5d）**：补齐核心单测，在 iOS Safari / Android Chrome / 微信内置浏览器完成真机验证（重点测 iOS 录音 `AnalyserNode` 兼容、同源 Cookie 7 天保活与拍图方向），全量通过 `audit:ui` 与类型检查。

---

## 8. 安全设计强制检查清单 (Security Checklist — 对齐 `TDD_STANDARDS.md §3`)

- [x] **1. 防越权 (IDOR)**：前端所有私有请求统一携带内存 Bearer JWT，Refresh Token 严格走同源 `HttpOnly; Secure; SameSite=Lax` Cookie 并校验 `Origin` + `X-Requested-With` 防 CSRF；IndexedDB 草稿与未确认心跳包按 `account_id` 命名空间隔离，退出/注销立即清除，防止共用设备串看。
- [x] **2. OpenAPI 安全**：前端仅调用面向用户态的 `/api/v1/*`，不接触也不存储任何管理员密钥或外部 OpenAPI Key；`vite.config.ts` `navigateFallbackDenylist` 严格排除 `/api/`、`/openapi/`、`/internal/` 防止 SW 误拦截接口。
- [x] **3. AI 成本熔断**：前端集成 `< 2s`/静音原生 Web Audio 预检、图片压缩限流（`≤ 4MB` / `1~3` 张）、`120s` 短信冷却倒计时与 `StudyShell` 统一熔断/超限降级「对照原文自查」视图，从端侧拦截无效 AI 调用。
- [x] **4. 媒体隐私**：所有录音与手写照片经后端短期预签名 URL 直传私有桶，Canvas 压缩过程自动剥离原始 EXIF GPS 位置隐私；严禁将预签名 URL 持久化至 `localStorage` 或硬编码公开桶地址，回放/预览均按需向后端申请短期 GET 签名。
- [x] **5. 日志脱敏**：前端错误监控与控制台输出严禁记录 Access/Refresh Token、完整预签名查询串、密码、未脱敏手机号及音频/图片 Base64；`v-html` 严格受 `ui-audit.mjs` 拦截防 XSS（仅允许受控 `svg-captcha` 白名单）。
- [x] **6. 数据一致性**：离线草稿仅在未变更载荷弱网重传时复用 `idempotencyKey`、任何媒体改动或 `422` 重拍必轮换新键；有效时长心跳以 `localStorage` 未确认包补报 + 后端近 20 批滑动窗去重保证不丢不重；PWA L1 硬保护锁叠加跨标签页 `BroadcastChannel` 协商，杜绝提交中途强制刷新丢数据。
