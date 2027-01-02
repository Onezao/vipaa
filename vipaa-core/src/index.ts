/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

export * from './db/index.js';
export * from './types/index.js';
export * from './modules/shared/index.js';
export * from './modules/account/index.js';
export * from './modules/content/index.js';
export * from './modules/study/index.js';
export * from './modules/stats/index.js';
export * from './modules/grading/index.js';
export * from './modules/tts/index.js';
export * from './modules/workflows/index.js';

export const VIPAA_SCHEMA = 'vipaa';
export const DEFAULT_REVIEW_INTERVAL_DAYS = [1, 3, 10, 30, 60] as const;
export const DEFAULT_PASS_ACCURACY_THRESHOLD = 0.85;
