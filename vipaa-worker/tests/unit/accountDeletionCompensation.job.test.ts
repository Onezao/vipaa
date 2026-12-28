/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { createAccountDeletionCompensationHandler } from '../../src/jobs/accountDeletionCompensation.job.js';

describe('accountDeletionCompensation.job', () => {
  it('forwards limit and returns compensation result', async () => {
    const expected = { processed: 3, failed: 0 };
    const compensatePendingDeletions = jest.fn(async () => expected);

    const handler = createAccountDeletionCompensationHandler({
      accountLifecycleService: { compensatePendingDeletions },
    });

    const result = await handler(20);

    expect(compensatePendingDeletions).toHaveBeenCalledWith(20);
    expect(result).toEqual(expected);
  });

  it('uses default limit 50', async () => {
    const expected = { processed: 0, failed: 0 };
    const compensatePendingDeletions = jest.fn(async () => expected);

    const handler = createAccountDeletionCompensationHandler({
      accountLifecycleService: { compensatePendingDeletions },
    });

    const result = await handler();

    expect(compensatePendingDeletions).toHaveBeenCalledWith(50);
    expect(result).toEqual(expected);
  });
});
