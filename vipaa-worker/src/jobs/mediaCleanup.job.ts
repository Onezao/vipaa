/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

export const MEDIA_CLEANUP_JOB_KEY = 'vipaa-media-cleanup';
export const MEDIA_CLEANUP_CRON = '30 3 * * *';
export const MEDIA_CLEANUP_TIMEZONE = 'Asia/Shanghai';
export const MEDIA_CLEANUP_ROUTE_PATH = '/api/v1/internal/jobs/media-cleanup';

export interface MediaCleanupService<TMediaResult = unknown> {
  cleanupExpiredMedia(limit: number): Promise<TMediaResult>;
}

export interface MediaCleanupHandlerDependencies<TMediaResult = unknown> {
  mediaService: MediaCleanupService<TMediaResult>;
  idempotencyCleanup?: (limit: number) => Promise<number>;
}

export interface MediaCleanupResult<TMediaResult = unknown> {
  media: TMediaResult;
  idempotencyCleaned: number;
}

export type MediaCleanupHandler<TMediaResult = unknown> = (
  limit?: number,
) => Promise<MediaCleanupResult<TMediaResult>>;

export function createMediaCleanupHandler<TMediaResult = unknown>(
  deps: MediaCleanupHandlerDependencies<TMediaResult>,
): MediaCleanupHandler<TMediaResult> {
  const { mediaService, idempotencyCleanup } = deps;

  return async (limit = 100): Promise<MediaCleanupResult<TMediaResult>> => {
    const media = await mediaService.cleanupExpiredMedia(limit);
    const idempotencyCleaned = idempotencyCleanup
      ? await idempotencyCleanup(limit)
      : 0;

    return {
      media,
      idempotencyCleaned,
    };
  };
}
