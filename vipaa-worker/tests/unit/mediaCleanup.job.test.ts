/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { createMediaCleanupHandler } from '../../src/jobs/mediaCleanup.job.js';

describe('mediaCleanup.job', () => {
  it('invokes both cleanupExpiredMedia and idempotencyCleanup', async () => {
    const mediaResult = { scanned: 10, deleted: 8 };
    const cleanupExpiredMedia = jest.fn(async () => mediaResult);
    const idempotencyCleanup = jest.fn(async () => 4);

    const handler = createMediaCleanupHandler({
      mediaService: { cleanupExpiredMedia },
      idempotencyCleanup,
    });

    const result = await handler(25);

    expect(cleanupExpiredMedia).toHaveBeenCalledWith(25);
    expect(idempotencyCleanup).toHaveBeenCalledWith(25);
    expect(result).toEqual({
      media: mediaResult,
      idempotencyCleaned: 4,
    });
  });

  it('uses default limit 100 and defaults idempotencyCleaned to 0 when omitted', async () => {
    const mediaResult = { scanned: 0, deleted: 0 };
    const cleanupExpiredMedia = jest.fn(async () => mediaResult);

    const handler = createMediaCleanupHandler({
      mediaService: { cleanupExpiredMedia },
    });

    const result = await handler();

    expect(cleanupExpiredMedia).toHaveBeenCalledWith(100);
    expect(result).toEqual({
      media: mediaResult,
      idempotencyCleaned: 0,
    });
  });
});
