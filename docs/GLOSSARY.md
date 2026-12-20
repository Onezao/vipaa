# Vipaa 中英文业务术语表 (Glossary)

> **用法**：PRD、前端 i18n（`zh-CN` / `en-US`）、交互原型与用户手册必须严格统一使用本表术语。

## 1. 角色与工作台术语 (Roles & Workspaces)

| 标准中文词 | 英文 UI 对照 | 说明 | 禁用词 |
|---|---|---|---|
| 学生 | Student | 完成背诵、默写、练习与复习的学习者 | 用户端、C 端 |
| 家长 / 老师 | Guardian / Teacher | 督学回溯与任务组内容生产/分发角色 | B 端、监护人后台 |
| 创作者 | Creator | 生产并维护任务组内容的老师、家长或官方人员 | 运营编辑 |
| 督学看板 | Supervision Dashboard | 家长/老师查看进度、回放原声与手写原图的界面 | 监控台 |

## 2. 核心业务实体术语 (Core Entities)

| 标准中文词 | 英文 UI 对照 | 说明 | 禁用词 |
|---|---|---|---|
| 任务组 | Task Group | 内容生产、分发与订阅的最小单位 | 题库包、课程包 |
| 任务 | Task | 任务组下的单个学习单元（一首诗、一段课文等） | 子题目、Payload |
| 订阅码 | Subscription Code | 用于兑换私密任务组的单人码或班级限额码 | 激活码、邀请码 |
| 订阅大厅 | Explore Hub | 展示白名单公开任务组的广场 | 资源市场、商城 |
| 今日待办 | Today's Queue | 每日聚合到期复习与新学任务的统一队列 | 任务列表 |
| 错题本 | Mistake Book | 自动沉淀高频出错诗句、错别字与填空题的专项复习集 | 错题库 |

## 3. 复习曲线与批改状态术语 (Review & Grading States)

| 标准中文词 | 英文 UI 对照 | 说明 | 禁用词 |
|---|---|---|---|
| 多次记忆类 | Spaced Review | 接入间隔重复复习曲线的任务大类 | 循环任务 |
| 一次性 | One-Time | 完成一次即结束的任务大类 | 单次任务 |
| 待复习 | Due for Review | 已到达复习周期的任务 | 逾期任务（面向学生少用） |
| 已掌握 | Mastered | 完成最少复习次数且达标的终态 | 已毕业、已完成 |
| 暂停复习（请假） | Review Paused | 冻结期间不累计逾期的保护模式 | 休眠、冻结开关 |
| 人工通过 | Marked as Passed | 学生/家长纠正 AI 误判的防挫败操作（`manual_override`） | 强制过关、跳过检测 |
| 书写工整度 | Handwriting Rating | 默写拍图按字形、整洁、排版给出的 A/B/C/D 评级 | 书法分 |
| 打卡战报 | Daily Summary Card | 每日完成学习后生成的可分享统计卡片 | 成绩单 |

## 4. 面向用户界面禁用词 (Forbidden Dev Jargon in UI)

以下研发术语**严禁**出现在面向学生、家长、老师的 UI 文案、弹窗提示与用户手册中（由 `audit:ui` 静态扫描兜底）：

- 模块编号：`M0` ~ `M5`、`M1A` 等内部代号
- 工程名词：`PostgreSQL`、`Monorepo`、`Fastify`、`Pinia`、`IndexedDB`、`task-relay`、`SSE`、`Schema`、`Payload`、`原型`、`JSON`（仅内容导入与 OpenAPI 专业界面例外）
