/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { S3Client } from '@aws-sdk/client-s3';
import { ApiError } from '@topeetop/shared-core';
import type { AttemptMediaMapper } from '../../src/db/AttemptMediaMapper.js';
import {
  MediaService,
  type MediaUploadPurpose,
  type PresignFn,
} from '../../src/modules/shared/MediaService.js';
import type { AttemptMediaRow } from '../../src/types/index.js';

function createMediaRow(
  overrides: Partial<AttemptMediaRow> = {},
): AttemptMediaRow {
  return {
    id: 'med123456789',
    attempt_id: null,
    account_id: 'acc123456789',
    binding_status: 'PENDING',
    media_type: 'AUDIO',
    media_key: 'recite_audio/20261226/acc123456789/obj123456789.mp3',
    sort_order: 0,
    size_bytes: 1024,
    expires_at: new Date('2026-12-27T00:00:00.000Z'),
    cleaned_at: null,
    created_at: new Date('2026-12-26T00:00:00.000Z'),
    ...overrides,
  };
}

describe('MediaService', () => {
  const baseNow = new Date('2026-12-27T02:00:00.000Z'); // 2026-12-27 Asia/Shanghai

  function createMediaService() {
    const createPendingPlaceholder = jest
      .fn()
      .mockResolvedValue(createMediaRow({ id: 'plc123456789' }));
    const listExpiredUncleaned = jest.fn().mockResolvedValue([]);
    const markCleaned = jest.fn().mockResolvedValue(1);
    const send = jest.fn().mockResolvedValue({});
    const presignFn: PresignFn = jest
      .fn()
      .mockResolvedValue('https://vipaa.oss.example.com/signed-url');

    const service = new MediaService({
      attemptMediaMapper: {
        createPendingPlaceholder,
        listExpiredUncleaned,
        markCleaned,
      } as unknown as AttemptMediaMapper,
      s3Client: { send } as unknown as S3Client,
      bucket: 'vipaa-private-bucket',
      presignFn,
      clock: () => baseNow,
    });

    return {
      service,
      mocks: {
        createPendingPlaceholder,
        listExpiredUncleaned,
        markCleaned,
        send,
        presignFn,
      },
    };
  }

  it('rejects unsupported MIME types and oversized uploads', async () => {
    const { service } = createMediaService();

    await expect(
      service.presignUpload({
        accountId: 'acc123456789',
        purpose: 'RECITE_AUDIO',
        contentType: 'image/png',
        sizeBytes: 1024,
      }),
    ).rejects.toMatchObject<Partial<ApiError>>({
      statusCode: 400,
      errorCode: 'UNSUPPORTED_MEDIA_TYPE',
    });

    await expect(
      service.presignUpload({
        accountId: 'acc123456789',
        purpose: 'RECITE_AUDIO',
        contentType: 'audio/webm',
        sizeBytes: 1024,
      }),
    ).rejects.toMatchObject<Partial<ApiError>>({
      statusCode: 400,
      errorCode: 'UNSUPPORTED_MEDIA_TYPE',
    });

    await expect(
      service.presignUpload({
        accountId: 'acc123456789',
        purpose: 'VISION_PHOTO',
        contentType: 'image/jpeg',
        sizeBytes: 4 * 1024 * 1024 + 1,
      }),
    ).rejects.toMatchObject<Partial<ApiError>>({
      statusCode: 400,
      errorCode: 'MEDIA_SIZE_EXCEEDED',
    });

    await expect(
      service.presignUpload({
        accountId: 'acc123456789',
        purpose: 'AVATAR',
        contentType: 'image/webp',
        sizeBytes: 2 * 1024 * 1024 + 1,
      }),
    ).rejects.toMatchObject<Partial<ApiError>>({
      statusCode: 400,
      errorCode: 'MEDIA_SIZE_EXCEEDED',
    });
  });

  it('creates account-scoped keys and PENDING (+24h) placeholders for audio/photo but skips avatar', async () => {
    const { service, mocks } = createMediaService();

    const audio = await service.presignUpload({
      accountId: 'acc123456789',
      purpose: 'RECITE_AUDIO',
      contentType: 'audio/mp4',
      sizeBytes: 2048,
    });

    expect(audio.mediaKey).toMatch(
      /^recite_audio\/20261227\/acc123456789\/[A-Za-z0-9_-]+\.m4a$/,
    );
    expect(audio.expiresInSec).toBe(300);
    expect(audio.placeholderId).toBe('plc123456789');
    expect(mocks.createPendingPlaceholder).toHaveBeenCalledTimes(1);
    const placeholderArg = mocks.createPendingPlaceholder.mock.calls[0]?.[0] as {
      mediaType: string;
      expiresAt: Date;
    };
    expect(placeholderArg.mediaType).toBe('AUDIO');
    expect(placeholderArg.expiresAt.toISOString()).toBe(
      '2026-12-28T02:00:00.000Z',
    );

    const avatar = await service.presignUpload({
      accountId: 'acc123456789',
      purpose: 'AVATAR',
      contentType: 'image/png',
      sizeBytes: 1024,
    });
    expect(avatar.mediaKey).toMatch(
      /^avatar\/20261227\/acc123456789\/[A-Za-z0-9_-]+\.png$/,
    );
    expect(avatar.placeholderId).toBeNull();
    expect(mocks.createPendingPlaceholder).toHaveBeenCalledTimes(1);
  });

  it('cleans up expired media and continues when a single S3 delete fails', async () => {
    const { service, mocks } = createMediaService();
    mocks.listExpiredUncleaned.mockResolvedValue([
      createMediaRow({ id: 'm1', media_key: 'recite_audio/20261226/a/1.mp3' }),
      createMediaRow({ id: 'm2', media_key: 'vision_photo/20261226/a/2.jpg' }),
      createMediaRow({ id: 'm3', media_key: 'recite_audio/20261226/a/3.mp3' }),
    ]);
    mocks.send
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(new Error('S3_TIMEOUT'))
      .mockResolvedValueOnce({});

    const summary = await service.cleanupExpiredMedia(10);
    expect(summary).toEqual({ scanned: 3, cleaned: 2, failed: 1 });
    expect(mocks.markCleaned).toHaveBeenCalledTimes(2);
    expect(mocks.markCleaned).toHaveBeenNthCalledWith(1, ['m1'], baseNow);
    expect(mocks.markCleaned).toHaveBeenNthCalledWith(2, ['m3'], baseNow);
  });

  it('validates presignUpload accountId, purpose, and sizeBytes and creates IMAGE placeholder', async () => {
    const { service, mocks } = createMediaService();

    await expect(
      service.presignUpload({
        accountId: '   ',
        purpose: 'VISION_PHOTO',
        contentType: 'image/jpeg',
        sizeBytes: 1024,
      }),
    ).rejects.toMatchObject<Partial<ApiError>>({
      statusCode: 400,
      errorCode: 'INVALID_ACCOUNT_ID',
    });

    await expect(
      service.presignUpload({
        accountId: 'acc123456789',
        purpose: 'INVALID' as unknown as MediaUploadPurpose,
        contentType: 'image/jpeg',
        sizeBytes: 1024,
      }),
    ).rejects.toMatchObject<Partial<ApiError>>({
      statusCode: 400,
      errorCode: 'INVALID_MEDIA_PURPOSE',
    });

    await expect(
      service.presignUpload({
        accountId: 'acc123456789',
        purpose: 'VISION_PHOTO',
        contentType: 'image/jpeg',
        sizeBytes: 0,
      }),
    ).rejects.toMatchObject<Partial<ApiError>>({
      statusCode: 400,
      errorCode: 'MEDIA_SIZE_INVALID',
    });

    const photo = await service.presignUpload({
      accountId: 'acc123456789',
      purpose: 'VISION_PHOTO',
      contentType: 'image/jpeg',
      sizeBytes: 2048,
    });
    expect(photo.mediaKey).toMatch(
      /^vision_photo\/20261227\/acc123456789\/[A-Za-z0-9_-]+\.jpg$/,
    );
    expect(photo.placeholderId).toBe('plc123456789');
    expect(mocks.createPendingPlaceholder).toHaveBeenCalledWith(
      expect.objectContaining({ mediaType: 'IMAGE', sizeBytes: 2048 }),
      undefined,
    );
  });

  it('validates and signs presignReadUrl and deleteObject inputs', async () => {
    const { service, mocks } = createMediaService();

    await expect(service.presignReadUrl('   ')).rejects.toMatchObject<
      Partial<ApiError>
    >({
      statusCode: 400,
      errorCode: 'INVALID_MEDIA_KEY',
    });

    await expect(
      service.presignReadUrl('vision_photo/a.jpg', 0),
    ).rejects.toMatchObject<Partial<ApiError>>({
      statusCode: 400,
      errorCode: 'INVALID_EXPIRY',
    });

    const signed = await service.presignReadUrl('vision_photo/a.jpg', 120);
    expect(signed).toBe('https://vipaa.oss.example.com/signed-url');
    expect(mocks.presignFn).toHaveBeenCalledTimes(1);

    await expect(service.deleteObject('')).rejects.toMatchObject<
      Partial<ApiError>
    >({
      statusCode: 400,
      errorCode: 'INVALID_MEDIA_KEY',
    });

    await service.deleteObject('vision_photo/a.jpg');
    expect(mocks.send).toHaveBeenCalledTimes(1);
  });
});
