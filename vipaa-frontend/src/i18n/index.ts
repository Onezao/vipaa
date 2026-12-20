/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { createI18n } from 'vue-i18n';

const messages = {
  'zh-CN': {
    app: {
      title: 'Vipaa 智能学习助手',
      subtitle: '间隔重复复习与多模态辅助学习平台',
      switchLang: 'English',
    },
    home: {
      todayQueue: '今日待办',
      emptyHint: '订阅任务组后，今日复习与新学任务将自动汇总在此。',
    },
  },
  'en-US': {
    app: {
      title: 'Vipaa Learning Assistant',
      subtitle: 'Spaced repetition and multimodal study assistant',
      switchLang: '中文',
    },
    home: {
      todayQueue: "Today's Queue",
      emptyHint: 'Subscribe to a task group to see due reviews and new tasks here.',
    },
  },
};

export const i18n = createI18n({
  legacy: false,
  locale: 'zh-CN',
  fallbackLocale: 'en-US',
  messages,
});
