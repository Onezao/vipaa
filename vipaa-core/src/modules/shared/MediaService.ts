/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  type GetObjectCommandOutput,
  type S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { ApiError, generateShortUuid } from '@topeetop/shared-core';
import type { AttemptMediaMapper } from '../../db/AttemptMediaMapper.js';
import type { DbClient } from '../../db/BaseMapper.js';
import { getBeijingDate } from './date.utils.js';

export type MediaUploadPurpose = 'RECITE_AUDIO' | 'VISION_PHOTO' | 'AVATAR';

export type PresignFn = (
  client: S3Client,
  command: PutObjectCommand | GetObjectCommand,
  options: { expiresIn: number },
) => Promise<string>;

export interface MediaServiceDeps {
  attemptMediaMapper: AttemptMediaMapper;
  s3Client: S3Client;
  bucket: string;
  presignFn?: PresignFn;
  clock?: () => Date;
}

export interface PresignUploadInput {
  accountId: string;
  purpose: MediaUploadPurpose;
  contentType: string;
  sizeBytes: number;
  now?: Date;
}

export interface PresignUploadResult {
  mediaKey: string;
  uploadUrl: string;
  expiresInSec: number;
  placeholderId: string | null;
}

export interface CleanupExpiredMediaResult {
  scanned: number;
  cleaned: number;
  failed: number;
}

const MB = 1024 * 1024;
const DEFAULT_UPLOAD_EXPIRES_IN_SEC = 300;
const DEFAULT_READ_EXPIRES_IN_SEC = 180;
const DEFAULT_MAX_OBJECT_BYTES = 10 * MB;
const PENDING_PLACEHOLDER_TTL_MS = 24 * 60 * 60 * 1000;

const PURPOSE_SIZE_LIMITS: Readonly<Record<MediaUploadPurpose, number>> = {
  RECITE_AUDIO: 10 * MB,
  VISION_PHOTO: 4 * MB,
  AVATAR: 2 * MB,
};

const PURPOSE_MIME_EXTENSIONS: Readonly<
  Record<MediaUploadPurpose, Readonly<Record<string, string>>>
> = {
  RECITE_AUDIO: {
    'audio/mpeg': 'mp3',
    'audio/mp3': 'mp3',
    'audio/mp4': 'm4a',
    'audio/m4a': 'm4a',
    'audio/x-m4a': 'm4a',
    'audio/wav': 'wav',
    'audio/x-wav': 'wav',
    'audio/ogg': 'ogg',
  },
  VISION_PHOTO: {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
  },
  AVATAR: {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
  },
};

function normalizeContentType(contentType: string): string {
  return contentType.split(';')[0]?.trim().toLowerCase() ?? '';
}

function discardStreamBody(body: unknown): void {
  if (typeof body !== 'object' || body === null) {
    return;
  }
  const candidate = body as { destroy?: () => unknown; cancel?: () => unknown };
  try {
    if (typeof candidate.destroy === 'function') {
      candidate.destroy();
    } else if (typeof candidate.cancel === 'function') {
      const result = candidate.cancel();
      if (result && typeof (result as Promise<unknown>).catch === 'function') {
        (result as Promise<unknown>).catch(() => undefined);
      }
    }
  } catch {
    // Best-effort cleanup only.
  }
}

function isS3NotFoundError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const candidate = error as {
    name?: unknown;
    Code?: unknown;
    $metadata?: unknown;
  };
  if (
    candidate.name === 'NoSuchKey' ||
    candidate.name === 'NotFound' ||
    candidate.Code === 'NoSuchKey'
  ) {
    return true;
  }
  if (typeof candidate.$metadata === 'object' && candidate.$metadata !== null) {
    const statusCode = (candidate.$metadata as { httpStatusCode?: unknown }).httpStatusCode;
    if (statusCode === 404) {
      return true;
    }
  }
  return false;
}

function defaultPresignFn(
  client: S3Client,
  command: PutObjectCommand | GetObjectCommand,
  options: { expiresIn: number },
): Promise<string> {
  return getSignedUrl(client, command, options);
}

export class MediaService {
  private readonly attemptMediaMapper: AttemptMediaMapper;
  private readonly s3Client: S3Client;
  private readonly bucket: string;
  private readonly presignFn: PresignFn;
  private readonly clock: () => Date;

  constructor(deps: MediaServiceDeps) {
    this.attemptMediaMapper = deps.attemptMediaMapper;
    this.s3Client = deps.s3Client;
    this.bucket = deps.bucket;
    this.presignFn = deps.presignFn ?? defaultPresignFn;
    this.clock = deps.clock ?? (() => new Date());
  }

  async presignUpload(
    input: PresignUploadInput,
    client?: DbClient,
  ): Promise<PresignUploadResult> {
    if (!input.accountId || input.accountId.trim().length === 0) {
      throw new ApiError('Account ID is required', 400, 'INVALID_ACCOUNT_ID');
    }

    const mimeMap = PURPOSE_MIME_EXTENSIONS[input.purpose];
    if (!mimeMap) {
      throw new ApiError('Invalid media upload purpose', 400, 'INVALID_MEDIA_PURPOSE');
    }

    const normalizedMime = normalizeContentType(input.contentType);
    const ext = mimeMap[normalizedMime];
    if (!ext) {
      throw new ApiError(
        `Unsupported content type for ${input.purpose}`,
        400,
        'UNSUPPORTED_MEDIA_TYPE',
      );
    }

    if (!Number.isInteger(input.sizeBytes) || input.sizeBytes <= 0) {
      throw new ApiError('Media size must be a positive integer', 400, 'MEDIA_SIZE_INVALID');
    }

    const maxBytes = PURPOSE_SIZE_LIMITS[input.purpose];
    if (input.sizeBytes > maxBytes) {
      throw new ApiError(
        `Media size exceeds limit for ${input.purpose}`,
        400,
        'MEDIA_SIZE_EXCEEDED',
      );
    }

    const currentNow = input.now ?? this.clock();
    const compactDate = getBeijingDate(currentNow).replace(/-/g, '');
    const mediaKey = `${input.purpose.toLowerCase()}/${compactDate}/${input.accountId}/${generateShortUuid()}.${ext}`;

    let placeholderId: string | null = null;
    if (input.purpose === 'RECITE_AUDIO' || input.purpose === 'VISION_PHOTO') {
      const id = generateShortUuid();
      const expiresAt = new Date(currentNow.getTime() + PENDING_PLACEHOLDER_TTL_MS);
      const placeholder = await this.attemptMediaMapper.createPendingPlaceholder(
        {
          id,
          accountId: input.accountId,
          mediaType: input.purpose === 'RECITE_AUDIO' ? 'AUDIO' : 'IMAGE',
          mediaKey,
          sortOrder: 0,
          sizeBytes: input.sizeBytes,
          expiresAt,
        },
        client,
      );
      placeholderId = placeholder.id;
    }

    const putCommand = new PutObjectCommand({
      Bucket: this.bucket,
      Key: mediaKey,
      ContentType: normalizedMime,
      ContentLength: input.sizeBytes,
    });

    const uploadUrl = await this.presignFn(this.s3Client, putCommand, {
      expiresIn: DEFAULT_UPLOAD_EXPIRES_IN_SEC,
    });

    return {
      mediaKey,
      uploadUrl,
      expiresInSec: DEFAULT_UPLOAD_EXPIRES_IN_SEC,
      placeholderId,
    };
  }

  async presignReadUrl(
    mediaKey: string,
    expiresInSec = DEFAULT_READ_EXPIRES_IN_SEC,
  ): Promise<string> {
    if (!mediaKey || mediaKey.trim().length === 0) {
      throw new ApiError('Media key is required', 400, 'INVALID_MEDIA_KEY');
    }
    if (!Number.isFinite(expiresInSec) || expiresInSec <= 0) {
      throw new ApiError('Expiry duration must be positive', 400, 'INVALID_EXPIRY');
    }

    const getCommand = new GetObjectCommand({
      Bucket: this.bucket,
      Key: mediaKey,
    });

    return this.presignFn(this.s3Client, getCommand, {
      expiresIn: expiresInSec,
    });
  }

  async getObjectBytes(
    mediaKey: string,
    options?: { maxBytes?: number },
  ): Promise<Uint8Array> {
    if (!mediaKey || mediaKey.trim().length === 0) {
      throw new ApiError('Media key is required', 400, 'INVALID_MEDIA_KEY');
    }
    const maxBytes = options?.maxBytes ?? DEFAULT_MAX_OBJECT_BYTES;
    if (!Number.isFinite(maxBytes) || maxBytes <= 0) {
      throw new ApiError('Max bytes must be positive', 400, 'MEDIA_SIZE_INVALID');
    }

    const getCommand = new GetObjectCommand({
      Bucket: this.bucket,
      Key: mediaKey,
    });

    let result: GetObjectCommandOutput;
    try {
      result = await this.s3Client.send(getCommand);
    } catch (error) {
      if (isS3NotFoundError(error)) {
        throw new ApiError('Media key is invalid or object is missing', 400, 'MEDIA_KEY_INVALID');
      }
      throw new ApiError(
        'Audio duration unavailable due to media read failure',
        502,
        'ASR_DURATION_UNAVAILABLE',
      );
    }

    const contentLength = result.ContentLength;
    if (
      typeof contentLength === 'number' &&
      Number.isFinite(contentLength) &&
      contentLength > maxBytes
    ) {
      discardStreamBody(result.Body);
      throw new ApiError('Audio size exceeds limit', 400, 'AUDIO_LIMIT_EXCEEDED');
    }

    const body = result.Body;
    if (!body) {
      throw new ApiError(
        'Audio duration unavailable because media body is missing',
        502,
        'ASR_DURATION_UNAVAILABLE',
      );
    }

    let bytes: Uint8Array;
    try {
      bytes = await body.transformToByteArray();
    } catch {
      throw new ApiError(
        'Audio duration unavailable due to media read failure',
        502,
        'ASR_DURATION_UNAVAILABLE',
      );
    }

    if (bytes.byteLength > maxBytes) {
      discardStreamBody(body);
      throw new ApiError('Audio size exceeds limit', 400, 'AUDIO_LIMIT_EXCEEDED');
    }

    return bytes;
  }

  async deleteObject(mediaKey: string): Promise<void> {
    if (!mediaKey || mediaKey.trim().length === 0) {
      throw new ApiError('Media key is required', 400, 'INVALID_MEDIA_KEY');
    }

    const deleteCommand = new DeleteObjectCommand({
      Bucket: this.bucket,
      Key: mediaKey,
    });

    await this.s3Client.send(deleteCommand);
  }

  async cleanupExpiredMedia(limit = 100): Promise<CleanupExpiredMediaResult> {
    const expiredRows = await this.attemptMediaMapper.listExpiredUncleaned(limit);
    let cleaned = 0;
    let failed = 0;

    for (const row of expiredRows) {
      try {
        await this.deleteObject(row.media_key);
        await this.attemptMediaMapper.markCleaned([row.id], this.clock());
        cleaned += 1;
      } catch {
        failed += 1;
      }
    }

    return {
      scanned: expiredRows.length,
      cleaned,
      failed,
    };
  }
}
