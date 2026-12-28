/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import {
  DEFAULT_PASS_ACCURACY_THRESHOLD,
  DEFAULT_REVIEW_INTERVAL_DAYS,
  VIPAA_SCHEMA,
} from '../../src/index.js';

describe('vipaa-core baseline constants', () => {
  it('exports schema and spaced repetition defaults', () => {
    expect(VIPAA_SCHEMA).toBe('vipaa');
    expect(DEFAULT_REVIEW_INTERVAL_DAYS).toEqual([1, 3, 10, 30, 60]);
    expect(DEFAULT_PASS_ACCURACY_THRESHOLD).toBe(0.85);
  });
});
