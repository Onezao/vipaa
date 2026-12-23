/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

# Vipaa 二期需求池与排期清单 (Phase 2 Backlog)

> **定位**：二期功能总览看板（优先级、状态与一句话范围）；详细业务规则、状态机与验收标准以各模块 `docs/prd/m*.md` 为唯一归口（SSOT），本文件不重复抄写长篇规格。

---

## Phase 2A — 学习体验与留存刚需（低治理成本）

- [ ] **语文 / 英语逐句跟读播放器**（关联：[Prd-v1.md §12.1](./Prd-v1.md) · [m3 §7](./prd/m3_ai_grading_and_override.md)）
  - 基于 TTS 生成的音频自动按句拆分，像音乐歌词播放器一样同步高亮当前句子。
  - 开启「跟读模式」后，每播完一句**自动暂停与该句原声时长一致的间隔**供用户跟读，随后自动播放下一句（预留单句点击重播与留白倍率 `1.0x / 1.2x`）。
  - *TDD 提示*：优先按标点拆句调用 TTS 合成并记录精确句时长（或使用句级时间戳 TTS），避免事后靠静音检测硬切。
- [ ] **请假与冻结模式**（关联：[m2 §4.5 / AC-M2-12](./prd/m2_review_queue_and_study.md) · [m4 §4.1](./prd/m4_stats_and_records.md)）
  - 支持全局或单任务组冻结（单次最长 30 天），冻结期置 `PAUSED`、不推送待办、不累计逾期、连续打卡不断签；恢复时按实际冻结天数顺延到期日。
- [ ] **打卡战报卡片分享**（关联：[m4 §4.3](./prd/m4_stats_and_records.md)）
  - 今日待办清零后生成可保存分享的简洁战报图片（含昵称、时长、题数、平均准确率、连续天数，不含隐私原声/原图）。
- [ ] **多通道复习提醒**（关联：[m4 §4.3](./prd/m4_stats_and_records.md) · [m0_pwa §7](./prd/m0_pwa_install_and_update.md)）
  - 按个人账号配置每日固定时间提醒（浏览器 Web Push / 邮件 / 外部协作工具 Webhook）。

---

## Phase 2B — 内容供给提效

- [ ] **OpenAPI 开放平台**（关联：[Prd-v1.md §4.1.6](./Prd-v1.md) · [m1 §4.5](./prd/m1_content_and_distribution.md)）
  - 创作者自助创建 / 禁用 / 重置 API Key，通过标准开放接口批量导入与热更新任务组；每个 Key 独立速率限制与调用审计留痕。

---

## Phase 2C — 公开生态与平台治理（Admin Console）

- [ ] **管理员管理与白名单创作者审核**（关联：[m0a §4.7 / §12](./prd/m0a_auth_and_account.md)）
  - 独立【管理员管理】二级页（永久主管理员增设、改名、撤销与恢复普通管理员）及白名单创作者资格审核。
- [ ] **订阅大厅（公开任务组发现）**（关联：[m0_home §12](./prd/m0_workspace_and_home.md) · [m1 §4.5](./prd/m1_content_and_distribution.md)）
  - 在「任务库」顶部扩展 `我的任务库 | 订阅大厅` 分栏（不动底栏 4 Tab），支持按科目/小类/标签浏览白名单公开任务组、一键订阅与违规举报。
- [ ] **内容风控与可视化配额 / 熔断配置**（关联：[m1 §4.5](./prd/m1_content_and_distribution.md) · [m3 §7](./prd/m3_ai_grading_and_override.md)）
  - 违规举报核实与违规下架（创作者不可自行重上架）；可视化配置单账号每日 AI 配额、糊图免扣上限、创作者 TTS 配额与全站成本熔断阈值。
- [ ] **管理员发放额外 AI 配额（语音分钟数 / 拍图张数）+ 流水**（关联：[m3 §4.5.4 / AC-M3-13](./prd/m3_ai_grading_and_override.md) · [m0a §4.6](./prd/m0a_auth_and_account.md)）
  - 管理员按手机号/昵称检索用户直接增减「额外语音分钟数」与「额外拍图张数」（不引入积分换算；单次防呆上限语音 `≤ 60 分钟`、拍图 `≤ 200 张`，必填原因并全留流水）；免费配额优先消耗、额外配额默认长期有效、全站熔断高于额外配额；用户端与后台均可查看变动与抵扣流水。

---

## Phase 2D — 多步骤模板、考试闭环与题型增强

- [ ] **多步骤任务预置模板（学课文：预习 → 逐句跟读 → 背诵）**（关联：[Prd-v1.md §12.1](./Prd-v1.md) · [BUSINESS_RULES.md §2.2](./BUSINESS_RULES.md) · [TDD_STANDARDS.md §2.6](./TDD_STANDARDS.md)）
  - 同一任务组整组共用同一套步骤模板（不做自由拖拽流程画布，降低 UGC 创作门槛）；内置 `text_preview`（阅读/听读预习）+ `tts_shadowing`（逐句跟读）+ `voice_recite`（语音背诵）三步串行解锁流。
- [ ] **考试任务闭环（考试 → 自动阅卷 → 错题接入复习曲线重做）**（关联：[Prd-v1.md §12.1](./Prd-v1.md) · [BUSINESS_RULES.md §2.2](./BUSINESS_RULES.md) · [TDD_STANDARDS.md §2.6](./TDD_STANDARDS.md)）
  - 一次性考试任务模板：`Step 1（作答/拍图上传）` → `Step 2（自动阅卷，产出逐题得分与错题清单 wrongItems[]）` → 系统将错题自动衍生为学习者专属重做任务，直接接入 **M2 间隔重复复习曲线（默认 `1 / 3 / 10` 天 3 轮消灭）**。
- [ ] **独立错题本专项突击队列**（关联：[m2 §7](./prd/m2_review_queue_and_study.md) · [m3 §12](./prd/m3_ai_grading_and_override.md) · [m4 §7](./prd/m4_stats_and_records.md)）
  - 在一期「错题回顾（按任务去重、攻克即移出）」基础上，支持高频错题自动收录与连续达标移出队列。
- [ ] **在线客观题与开放主观题 AI 阅卷**（关联：[m1 §4.1 / §7](./prd/m1_content_and_distribution.md) · [m3 §7](./prd/m3_ai_grading_and_override.md)）
  - 新增在线选择/判断交互与 `练习题-主观题` 开放作答评阅。
