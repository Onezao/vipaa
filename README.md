# Vipaa — 智能学习助手 PWA

Vipaa 是面向学生的辅助记忆、背诵、默写与练习平台，融合 **UGC 题集生产 + 间隔重复复习曲线 + AI 多模态自动批改 + 轻量级督学反馈**。

## 目录结构

```text
vipaa/
├── AGENTS.md               # 项目核心红线、路由与工作流总控
├── GEMINI.md               # 指向 @AGENTS.md
├── CLAUDE.md               # 指向 @AGENTS.md
├── DESIGN.md               # 视觉设计令牌、Tailwind 铁律、PWA 与 i18n 规范
├── package.json            # Monorepo 根配置（@topeetop/vipaa-*）
├── tsconfig.base.json      # TypeScript 严格模式基础配置
├── docs/
│   ├── CONTEXT_MAP.md      # 任务 → 规范精确取用地图
│   ├── Prd-v1.md           # 初始产品需求草案
│   ├── BUSINESS_RULES.md   # 核心业务规则、复习曲线与 AI 批改边界
│   ├── CODING_STANDARDS.md # 全栈工程与编码规范
│   ├── TDD_STANDARDS.md    # 技术选型基线与安全设计清单
│   ├── GLOSSARY.md         # 中英文双语术语表与禁用词
│   ├── SDD_GOVERNANCE.md   # 子代理执行强度与 Token 治理规范
│   ├── USER_GUIDE_STANDARDS.md # 用户手册写作规范
│   ├── prd/                # 分模块详细 PRD（m*.md）
│   ├── tdd/                # 分模块技术设计文档（TDD）
│   └── guides/             # 终端用户操作手册
├── prototype/              # 390×812 高质感交互原型（HTML + Tailwind）
├── db-schema/              # PostgreSQL 迁移脚本（Schema: vipaa.）
├── deploy/                 # Dockerfile & CloudBuild 部署配置
├── scripts/                # 文档校验、Core 版本同步、章节抽取脚本
├── .agents/skills/         # 项目本地 Skills
├── vipaa-core/             # 领域模型、Mapper、复习算法、拼音对齐引擎
├── vipaa-backend/          # Fastify HTTP API 与 AI 批改网关（端口 8080）
├── vipaa-worker/           # TTS 预生成、复习提醒与批处理（端口 8082）
└── vipaa-frontend/         # Vue 3 + Pinia + TDesign + Tailwind PWA（端口 5174）
```

## 常用命令

```bash
# 安装依赖（如私有包 401，先执行 npx google-artifactregistry-auth）
npm install

# 规范与版本门禁
npm run docs:check
npm run core:check
npm run audit:ui --workspace=@topeetop/vipaa-frontend

# 本地开发
npm run dev:backend     # http://localhost:8080
npm run dev:worker      # http://localhost:8082
npm run dev:frontend    # http://localhost:5174

# 构建与测试
npm run build:core
npm run build --workspace=@topeetop/vipaa-backend
npm run test --workspace=@topeetop/vipaa-core
```
