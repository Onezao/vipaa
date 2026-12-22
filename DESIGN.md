# Vipaa 视觉与交互设计规范 (Design System)

> **铁律**：按 `docs/CONTEXT_MAP.md` 按需抽取章节，严禁整份加载。前端界面强制 **100% Tailwind CSS** 与 **中英文双语 i18n（`zh-CN` / `en-US`）**。

## 1. 核心交互架构与角色工作台隔离 (Interaction Architecture)

- **单 PWA 与统一模板原则**：全站为单一 PWA 应用，仅支持**手机与 Pad 竖屏**，**统一使用 1 套视觉模板**（配色、字体、组件体系一致），主站采用统一 **4 Tab 底部导航（`首页 / 任务库 / 创作 / 我的`，英文 `Home / Library / Create / Me`）**，不做“学习端 ↔ 家长/创作工作台”的割裂切换；同一用户账号既是学习者也是创作者。
- **分区职责**：
  - **主站 UGC 应用（Learner & Creator App）**：聚焦“首页（今日待办 + 学习摘要/热力条）→ 任务库（已订阅任务组与自由练习）→ 创作（任务组创建/持续追加与 8 位订阅码分发）→ 我的（学习记录、学习设置与账号安全）”。手机竖屏基准 `390×812`，Pad 竖屏适度放宽居中容器与留白。
  - **平台治理端（Admin Console `[二期]`）**：白名单创作者审核、公开任务组上下架、全站 AI 配额与成本熔断监控，独立路由隔离。
- **导航与路由边界**：主站 4 Tab 保持简洁克制，仅一级主 Tab 页展示底栏，二级/内部子页一律隐藏底栏；学习记录（近 100 天热力图与错题回顾）作为二级页从「首页」摘要卡 14 天热力条 / 快捷条「错题回顾」与「我的」直达；平台治理端与主站物理路由隔离。

## 2. 设计令牌体系 (Design Tokens)

> **正式选定方案（唯一 SSOT）**：**方案 A — `Soft UI Evolution`（柔和现代进化风）× `Language Learning App`（Indigo 靛青主色）**。原型（Tailwind）与正式页面（Vue 3 + TDesign / Tailwind）均以此文档为唯一基准，**不再另行引入 `tokens.css`**。

- **视觉风格（面向 10 岁以上用户，去幼稚化）**：采用**柔和现代卡片风（Soft UI Evolution）**——清晰对比、柔和多层轻阴影与克制微动效（`150–250ms ease-out`），首期**仅支持浅色模式（Light Only）**。
- **核心色板（Tailwind 语义映射）**：
  - 主品牌色：`indigo-600`（`#4F46E5`，主按钮、激活态）、`indigo-700`（悬停态）、`indigo-50` / `indigo-100` / `indigo-200`（浅色标签、高亮背景与描边）、`indigo-950`（`#312E81`，强调标题）。
  - 语义状态色：通过/掌握 `emerald-600`（底 `emerald-50` / 框 `emerald-200`）、警告/漏背/边界复核 `amber-600`（文字 `amber-800` / 底 `amber-50` / 框 `amber-200`）、错误/错字 `rose-600`（文字 `rose-700` / 底 `rose-50` / 框 `rose-200`）、信息/人工覆写 `sky-600`（文字 `sky-700` / 底 `sky-50` / 框 `sky-200`）。
  - 中性文本与背景：主文字 `slate-900`、次级文字 `slate-600`、辅助说明 `slate-500`、页面底色 `slate-50`（或极浅 `indigo-50/40` 氛围层）、卡片底色 `white`、分割线 `slate-200`。
- **圆角体系（Radius Scale）**：
  - **页面级卡片 / 列表容器**：`rounded-2xl`（`16px`）
  - **弹窗 / 底部抽屉**：顶部 `rounded-t-3xl`（`24px`，底部抽屉）或 `rounded-2xl`（`16px`，居中弹窗）
  - **按钮 / 输入框 / 下拉菜单**：`rounded-xl`（`12px`）
  - **内嵌小色块 / 进度条轨道 / 轻量按钮**：`rounded-lg`（`8px`）
  - **状态徽章 / 筛选胶囊 / 头像**：`rounded-full`
- **浮起感与遮挡顺序（Elevation & z-index Layering）**：
  - `z-0` **基础内容层**：页面底色与卡片（`border border-slate-200/80 shadow-[0_4px_16px_-4px_rgba(15,23,42,0.06),0_1px_3px_rgba(15,23,42,0.04)]`）
  - `z-20` **吸顶顶栏 & 固定底栏**：吸顶顶栏采用品牌柔和渐变 **`bg-gradient-to-r from-indigo-600 to-indigo-500 text-white shadow-sm`**（左返回/标题、右 `?` 帮助图标均为高对比纯白）；固定底栏保持 `bg-white/95 backdrop-blur border-t border-slate-200`（轻顶影）。
  - `z-30` **下拉菜单 / 气泡提示 / 悬浮工具条**：`shadow-[0_10px_28px_-6px_rgba(15,23,42,0.14),0_4px_10px_-4px_rgba(15,23,42,0.06)] border border-slate-200`
  - `z-40` **弹窗与底部抽屉遮罩层**：`bg-slate-900/40 backdrop-blur-[1px]`
  - `z-50` **居中弹窗 / 底部抽屉主体**：`bg-white shadow-2xl border border-slate-200`
  - `z-[60]` **Toast 轻提示**：始终浮于弹窗之上，自动淡出
- **尺寸与舒适节奏（Sizing & Density）**：
  - **顶部通栏**：`56–64px`（`h-14` / `h-16`）；**底部导航栏**：`64px`（`h-16`）+ 安全区。
  - **按钮高度（方案 B · 紧凑克制）**：独立整行主 CTA（如表单底部独占一行的提交按钮、首页「开始下一项」）统一 **`h-10`（`40px`）**；其余常规按钮（次按钮、轮廓按钮、并排操作、弹窗确认/取消、图标按钮）统一 **`h-9`（`36px`）**；卡片内紧凑按钮 **`h-7`–`h-8`（`28–32px`）**，相邻按钮间距至少 `gap-2`（`8px`）。
  - **表单输入框高度**：全站统一 **`h-10`（`40px`）**、`px-3.5`（含下拉选择触发框）；禁用混用随机高度。
  - **列表行高与容器策略（仅手机 / Pad 竖屏，暂不考虑桌面版）**：**全站禁止在手机与 Pad 竖屏使用多列 `<table>` 数据表**，统一采用 **堆叠卡片列表（Card List）**（`rounded-2xl p-4 space-y-2.5`，标题 + 状态徽章 + 2–3 个关键信息 + 底部/右侧直达按钮，零横向滚动）；「我的」设置行 / 轻量选择行 `min-h-[52px]`（`py-3 px-4`）。
  - **页面与卡片间距**：手机左右页边距 `px-4`（`16px`），卡片内边距 `p-4`（`16px`），卡片间距 `space-y-3` 或 `space-y-4`。
- **交互状态矩阵（Interactive States）**：
  - **主按钮**：默认 `bg-indigo-600 text-white` → 悬停 `hover:bg-indigo-700` → 按压 `active:scale-[0.98]` → 聚焦 `focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2` → 禁用 `disabled:bg-slate-200 disabled:text-slate-500 disabled:cursor-not-allowed`（严禁用 `text-slate-400`）
  - **次按钮**：默认 `bg-indigo-50 text-indigo-700 border border-indigo-200` → 悬停 `hover:bg-indigo-100` → 按压 `active:scale-[0.98]`
  - **幽灵/轮廓按钮**：默认 `bg-white text-slate-700 border border-slate-300` → 悬停 `hover:bg-slate-50 hover:border-slate-400`
  - **危险按钮**：默认 `bg-white text-rose-600 border border-rose-200` → 悬停 `hover:bg-rose-50`（确认型主危按钮用 `bg-rose-600 text-white hover:bg-rose-700`）
  - **表单校验态**：正常 `border-slate-300 focus:border-indigo-600 focus:ring-2 focus:ring-indigo-100`；警告 `border-amber-400 bg-amber-50/40 text-amber-800` + 图标与说明；错误 `border-rose-400 bg-rose-50/40 text-rose-700` + 就地文案；成功 `border-emerald-400 bg-emerald-50/30 text-emerald-700`。
  - **表单提交规则（`ui-ux-pro-max`）**：不要把主提交按钮在校验通过前预禁用（会让用户不知道漏了哪项）；保持可点、点击时就地标红提示并**保留全部已填内容**；仅在请求发送期间禁用并显示加载状态。
- **排版与图标**：中英文统一使用**系统无衬线字体栈**（`PingFang SC` / `Hiragino Sans GB` / `Microsoft YaHei` / `system-ui` / `-apple-system`），不依赖外部 Google Fonts；正文基准 `16px`、行高 `1.5–1.75`（背诵原文与逐字 Diff 视图行高 `1.8`）。**严禁使用 Emoji 充当 UI 图标**，统一使用线性 SVG 图标（`Lucide` / `Heroicons`）；仅图标按钮必须提供 `aria-label`。
- **对比度红线**：**严禁使用 `text-slate-400`** 作为可读正文、禁用态或次级标签色（WCAG AA 对比度不足），最低使用 `text-slate-500`。

## 3. 近 100 天学习热力图与批改标注视觉规范 (Heatmap & Grading Colors)

- **学习热力图 4 档色阶**（按当日有效学习时长）：
  - `0 ~ <3 分钟`：`bg-slate-200`（未点亮）
  - `3 ~ 5 分钟`：`bg-emerald-200`（浅绿，点亮门槛 `>= 3` 分钟）
  - `6 ~ 15 分钟`：`bg-emerald-400`（中绿）
  - `> 15 分钟`：`bg-emerald-600`（深绿）
- **语音背诵逐字 Diff 高亮**：
  - `equal`（正确）：`text-slate-900`
  - `replace`（错字/误读）：`bg-rose-100 text-rose-700 underline decoration-rose-400`
  - `delete`（漏背）：`bg-amber-100 text-amber-800 line-through`
  - `insert`（多读）：`bg-sky-100 text-sky-700`
- **书写工整度评级徽章**：`A` (`emerald`)、`B` (`sky`)、`C` (`amber`)、`D` (`rose`)。
- **无障碍非颜色冗余**：Diff 状态与热力图除颜色区分外，必须同时配合下划线 / 删除线 / 文字角标 / 图标等非颜色特征，避免仅靠色彩传递语义。

## 4. UI 组件库搭配与 100% Tailwind 铁律

- **组件选型（Vue 3 + TDesign / Tailwind）**：移动端/Pad 竖屏基础控件统一采用 `tdesign-mobile-vue`（暂不引入桌面版页面与多列表格）；所有弹窗、底部抽屉、下拉选择器与表单输入必须在 `vipaa-frontend/src/components/ui/` 中封装统一尺寸（`h-10` 输入框与独立主 CTA / `h-9` 常规按钮 / `rounded-xl` 控件 / `rounded-2xl` 容器 / §2 z-index 层级）并复用，原型阶段纯用 Tailwind 等价实现。
- **100% Tailwind 铁律**：
  - **严禁**在 `.vue` 文件中编写 `<style>` / `<style scoped>` 块。
  - **严禁**新建独立 `.css` 文件或在组件中引入非白名单 CSS（仅允许入口 `./style.css`、`tdesign-*/*.css` 与 `vue-cropper/dist/index.css`）。
  - **严禁**使用原生 `<select>`，统一使用封装抽屉选择器组件。
  - **严禁**在 `src/views/**` 中手写 `fixed inset-0` 遮罩层，统一使用 `components/ui/` 容器组件。
- **HTML 原型外部依赖白名单（`prototype/*.html`）**：
  - 严禁依赖任何 Google 静态资源（禁止 Google Fonts、`fonts.googleapis.com`、`fonts.gstatic.com` 等）。
  - 外部脚本域名**仅允许**以下两项：
    - `<script src="https://cdn.tailwindcss.com"></script>`
    - `<script src="https://unpkg.com/lucide@latest"></script>`
  - 字体统一使用系统无衬线字体栈（`PingFang SC` / `Hiragino Sans GB` / `Microsoft YaHei` / `system-ui` / `-apple-system`）。

## 5. PWA 与端侧离线缓存策略 (PWA & Offline Caching)

- **离线断点续学**：使用 `IndexedDB`（配合 `localStorage` 轻状态）实时持久化当前答题进度、未上传的录音 Blob 与压缩后图片 Blob，防止 PWA 切后台、锁屏或弱网丢进度。
- **前端媒体预处理**：拍图上传前前端强制压缩（长边 ≤ 1600px、转 WebP/JPEG、体积 ≤ 4MB）；录音优先使用浏览器原生 `webm/opus` 或 `m4a` 直传，无需服务端转码。
- **真实时长统计**：必须接入 `Page Visibility API`，页面切后台或长时间无交互时自动暂停有效学习计时。

## 6. 全站中英文双语规范 (i18n Standards)

- **首期即强制双语**：所有面向用户的界面文案、按钮、提示、空态、错误提示均必须通过 `vue-i18n`（`src/i18n/`）提供 `zh-CN` 与 `en-US` 双语条目，严禁在模板中硬编码不可切换的中文文案。
- **错误码映射**：后端统一返回英文 `ApiError` 大写错误码，前端在 `i18n` 错误字典中完成中英文友好提示映射。

## 7. 用户界面文案与合规表达规范 (UI Copy & Tone Standards)

- 面向学习者与创作者的文案保持**正向、清晰、去技术化**；严禁出现 `M0-M5`、PostgreSQL、Monorepo、task-relay、SSE、原型、Schema、Payload 等研发黑话。
- AI 批改结果页在 `20% <= 准确率 < 85%` 区间必须提供醒目但克制的「标记为已掌握 / 人工通过」防挫败入口，并清晰提示“将保留原始 AI 评分与原声/原图记录供自己日后复盘”。

## 8. 交互容器、按钮筛选与页面骨架规范 (Containers, Controls & Page Skeletons)

- **统一顶部通栏（`56–64px`，柔和品牌渐变背景）**：
  - 统一使用 `bg-gradient-to-r from-indigo-600 to-indigo-500 text-white shadow-sm`，图标与标题保持纯白高对比（悬停态 `hover:bg-white/15`）。
  - **一级主 Tab 页**（`首页 / 任务库 / 创作 / 我的`）：左侧展示当前页面真实标题（不放 `< 返回` 图标、不放空壳消息铃铛），右侧统一预留**帮助图标（`?`，`help-circle`）**。
  - **二级 / 内部子页面**（如学习记录/热力图、学习设置、修改密码、安全换绑邮箱、沉浸学习页、任务组题目管理、订阅码分发等）：左侧固定 **`< 返回` 图标（`chevron-left`）** + 当前页面标题，右侧同样统一预留**帮助图标（`?`）**。
- **安全区与移动端适配**：固定底栏（仅一级主 Tab 展示，二级子页隐藏）与底部抽屉必须兼容 iOS PWA 安全区（`pb-[env(safe-area-inset-bottom)]`），并预留 `scroll-padding-bottom` 避免遮挡焦点；常规页在平板竖屏（`≥768px`）居中定宽 `640–720px`，「创作」及题目编辑子页在宽屏（`≥1024px`）允许放宽居中容器至 `960–1024px`。
- **触控与反馈基线（参考 `ui-ux-pro-max`）**：
  - 主操作按钮与底部导航热区满足 iOS `≥ 44pt` / Android `≥ 48dp`，相邻按钮间距至少 `8px`（`gap-2`）。
  - 背诵录音页、拍图预览页与原图缩放抽屉设置 `overscroll-behavior: contain`，防止下滑误触发下拉刷新。
  - AI 批改等待期间使用稳定骨架屏 / 阶段进度提示 + `aria-busy`，严禁空白卡死；示范音频提供显式播放/暂停按钮，页面隐藏时自动暂停且不自动播放。
  - 仅在关键节点（开始/结束录音、达标推进、点亮热力图）按需使用轻量触觉反馈（`navigator.vibrate(10)`），并强制尊重 `prefers-reduced-motion`。
  - 弹窗/底部抽屉打开时将焦点移入内部、支持 `Escape` 关闭并在关闭后归还焦点至触发元素。
- **状态完备性**：所有数据页面必须具备 `Loading`（骨架屏）、`Empty`（空态引导）、`Error`（可重试错误态）三种状态。
- **筛选胶囊统一标准（仅手机 / Pad 竖屏）**：
  - **激活态唯一**：`bg-slate-900 text-white font-semibold border-0 rounded-full whitespace-nowrap`（避免与主按钮 Indigo 抢视觉重心）；**未选态唯一**：`bg-slate-100 hover:bg-slate-200/80 text-slate-600 font-medium border-0 rounded-full`。
  - **两档尺寸**：`md` 标准列表胶囊（`h-8 px-3 text-xs`）用于常规列表顶部筛选；`sm` 高密度微胶囊（`h-6 px-2.5 text-[11px]`）用于多维筛选条或 `≤ 5` 项 `flex-1` 一行等分。
  - **触发器与选择器**：选项 `> 4` 或需选人/选任务组时使用圆角触发器（未选 `border-slate-200 bg-white text-slate-700`，已选 `border-indigo-500 bg-indigo-50/50 text-indigo-700 font-semibold`），点击统一从**底部滑出半屏抽屉**，严禁原生 `<select>` 或桌面悬浮下拉。
- **4 类业务卡片与卡内动作分场景（`box-border w-full rounded-2xl p-3.5`）**：
  - **① 浅红紧急卡**：`border-rose-200 border-l-4 border-l-rose-600 bg-rose-50/80`（逾期未复背、音频生成失败、未达标错题）→ 右下 `h-7 rounded-lg` 玫瑰边框白底紧凑按钮。
  - **② 浅黄提醒卡**：`border-amber-300 bg-amber-50/50`（未满 3 分钟待点亮、AI 配额将满、边界待复核）→ 右下 `h-7 rounded-lg` 琥珀边框白底紧凑按钮。
  - **③ 中性操作卡**：`border-slate-200/80 bg-white` 或 `bg-slate-50/70`（今日新学/复习待办、可操作项）→ 右下 `h-7 rounded-lg` Indigo 浅底边框紧凑按钮。
  - **④ 虚线失效/归档卡**：`border border-dashed border-slate-300 bg-slate-50/70`（已作废订阅码、已下架/归档任务组、已过期记录）→ 右下仅放弱化状态文字或 `text-slate-600 hover:underline` 只读文字链（`查看详情 →`，严禁放置高亮主操作按钮）。
- **合规审计**：每次修改 `vipaa-frontend/src/**` 后，必须通过 `npm run audit:ui --workspace=@topeetop/vipaa-frontend`。
