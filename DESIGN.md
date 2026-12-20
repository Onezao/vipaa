# Vipaa 视觉与交互设计规范 (Design System)

> **铁律**：按 `docs/CONTEXT_MAP.md` 按需抽取章节，严禁整份加载。前端界面强制 **100% Tailwind CSS** 与 **中英文双语 i18n（`zh-CN` / `en-US`）**。

## 1. 核心交互架构与角色工作台隔离 (Interaction Architecture)

- **工作台划分**：
  - **学生学习端（Student Workspace）**：聚焦“今日待办 → 沉浸式背诵/默写/练习 → AI 批改与人工覆写 → 热力图与错题本”。移动端优先（390×812 基准），单手可操作。
  - **督学与内容生产端（Guardian / Teacher Studio）**：聚焦“任务组 JSON/YAML 导入与沙盒预览、订阅码生成、学生原声/手写原图回溯、OpenAPI Key 管理”。
  - **平台治理端（Admin Console）**：白名单创作者审核、公开任务组上下架、全站 AI 配额与成本熔断监控。
- **物理路由隔离**：不同角色工作台采用独立路由前缀与导航骨架，严禁在同一导航栏混排无关角色入口。

## 2. 设计令牌体系 (Design Tokens)

- **视觉风格**：清爽、克制、低干扰的“专注学习”风格，避免过度装饰与刺眼高饱和色块。
- **核心色板（Tailwind 语义映射）**：
  - 主品牌色：`indigo-600`（主按钮、激活态）、`indigo-50` / `indigo-700`（浅色标签与高亮）。
  - 语义状态色：通过/掌握 `emerald-600`、警告/边界复核 `amber-600`、错误/漏背/错字 `rose-600`、信息/人工覆写 `sky-600`。
  - 中性文本与背景：主文字 `slate-900`、次级文字 `slate-600`、辅助说明 `slate-500`、页面底色 `slate-50`、卡片底色 `white`、分割线 `slate-200`。
- **对比度红线**：**严禁使用 `text-slate-400`** 作为可读正文或次级标签色（WCAG AA 对比度不足），最低使用 `text-slate-500`。

## 3. 近 100 天学习热力图与批改标注视觉规范 (Heatmap & Grading Colors)

- **学习热力图 4 档色阶**（按当日有效学习时长）：
  - `0 分钟`：`bg-slate-200`（未打卡）
  - `1 ~ 5 分钟`：`bg-emerald-200`（浅绿，低门槛点亮防挫败）
  - `6 ~ 15 分钟`：`bg-emerald-400`（中绿）
  - `> 15 分钟`：`bg-emerald-600`（深绿）
- **语音背诵逐字 Diff 高亮**：
  - `equal`（正确）：`text-slate-900`
  - `replace`（错字/误读）：`bg-rose-100 text-rose-700 underline decoration-rose-400`
  - `delete`（漏背）：`bg-amber-100 text-amber-800 line-through`
  - `insert`（多读）：`bg-sky-100 text-sky-700`
- **书写工整度评级徽章**：`A` (`emerald`)、`B` (`sky`)、`C` (`amber`)、`D` (`rose`)。

## 4. UI 组件库搭配与 100% Tailwind 铁律

- **组件选型**：移动端基础控件采用 `tdesign-mobile-vue`，桌面后台采用 `tdesign-vue-next`；所有弹窗、底部抽屉、选择器与表单输入必须封装在 `vipaa-frontend/src/components/ui/` 中统一复用。
- **100% Tailwind 铁律**：
  - **严禁**在 `.vue` 文件中编写 `<style>` / `<style scoped>` 块。
  - **严禁**新建独立 `.css` 文件或在组件中引入非白名单 CSS（仅允许入口 `./style.css`、`tdesign-*/*.css` 与 `vue-cropper/dist/index.css`）。
  - **严禁**使用原生 `<select>`，统一使用封装抽屉选择器组件。
  - **严禁**在 `src/views/**` 中手写 `fixed inset-0` 遮罩层，统一使用 `components/ui/` 容器组件。

## 5. PWA 与端侧离线缓存策略 (PWA & Offline Caching)

- **离线断点续学**：使用 `IndexedDB`（配合 `localStorage` 轻状态）实时持久化当前答题进度、未上传的录音 Blob 与压缩后图片 Blob，防止 PWA 切后台、锁屏或弱网丢进度。
- **前端媒体预处理**：拍图上传前前端强制压缩（长边 ≤ 1600px、转 WebP/JPEG、体积 ≤ 4MB）；录音优先使用浏览器原生 `webm/opus` 或 `m4a` 直传，无需服务端转码。
- **真实时长统计**：必须接入 `Page Visibility API`，页面切后台或长时间无交互时自动暂停有效学习计时。

## 6. 全站中英文双语规范 (i18n Standards)

- **首期即强制双语**：所有面向用户的界面文案、按钮、提示、空态、错误提示均必须通过 `vue-i18n`（`src/i18n/`）提供 `zh-CN` 与 `en-US` 双语条目，严禁在模板中硬编码不可切换的中文文案。
- **错误码映射**：后端统一返回英文 `ApiError` 大写错误码，前端在 `i18n` 错误字典中完成中英文友好提示映射。

## 7. 用户界面文案与合规表达规范 (UI Copy & Tone Standards)

- 面向学生与家长的文案保持**正向、清晰、去技术化**；严禁出现 `M0-M5`、PostgreSQL、Monorepo、task-relay、SSE、原型、Schema、Payload 等研发黑话。
- AI 批改结果页必须提供醒目但克制的「标记为已掌握 / 人工通过」防挫败入口，并清晰提示“将保留原始 AI 记录供督学查看”。

## 8. 交互容器、按钮筛选与页面骨架规范 (Containers, Controls & Page Skeletons)

- **安全区与移动端适配**：固定底栏与底部抽屉必须兼容 iOS PWA 安全区（`pb-[env(safe-area-inset-bottom)]`）。
- **状态完备性**：所有数据页面必须具备 `Loading`（骨架屏）、`Empty`（空态引导）、`Error`（可重试错误态）三种状态。
- **合规审计**：每次修改 `vipaa-frontend/src/**` 后，必须通过 `npm run audit:ui --workspace=@topeetop/vipaa-frontend`。
