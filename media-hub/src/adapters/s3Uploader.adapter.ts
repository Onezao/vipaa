/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { ApiError } from '@topeetop/shared-core';
import type {
  AudioStorageUploader,
  AudioStorageUploadInput,
  AudioStorageUploadResult,
} from './types.js';

export const DEFAULT_AUDIO_CONTENT_TYPE = 'audio/mpeg';
export const DEFAULT_AUDIO_CACHE_CONTROL = 'public, max-age=31536000, immutable';

export interface S3ClientLike {
  send(command: PutObjectCommand): Promise<unknown>;
}

export interface S3AudioStorageUploaderOptions {
  bucket: string;
  publicCdnBaseUrl: string;
  region?: string;
  endpoint?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
  forcePathStyle?: boolean;
  s3Client?: S3ClientLike;
}

export class S3AudioStorageUploader implements AudioStorageUploader {
  private readonly bucket: string;
  private readonly publicCdnBaseUrl: string;
  private readonly s3Client: S3ClientLike;

  constructor(options: S3AudioStorageUploaderOptions) {
    const trimmedBucket = options.bucket.trim();
    const trimmedBaseUrl = options.publicCdnBaseUrl.trim().replace(/\/+$/, '');

    if (!trimmedBucket) {
      throw new ApiError('S3 bucket is required', 500, 'STORAGE_CONFIG_ERROR');
    }
    if (!trimmedBaseUrl) {
      throw new ApiError(
        'Public CDN base URL is required',
        500,
        'STORAGE_CONFIG_ERROR',
      );
    }

    this.bucket = trimmedBucket;
    this.publicCdnBaseUrl = trimmedBaseUrl;

    if (options.s3Client) {
      this.s3Client = options.s3Client;
      return;
    }

    const region = options.region?.trim();
    const accessKeyId = options.accessKeyId?.trim();
    const secretAccessKey = options.secretAccessKey?.trim();
    const endpoint = options.endpoint?.trim();

    if (!region || !accessKeyId || !secretAccessKey) {
      throw new ApiError(
        'S3 region, accessKeyId, and secretAccessKey are required when s3Client is not injected',
        500,
        'STORAGE_CONFIG_ERROR',
      );
    }

    this.s3Client = new S3Client({
      region,
      ...(endpoint ? { endpoint } : {}),
      credentials: {
        accessKeyId,
        secretAccessKey,
      },
      forcePathStyle: options.forcePathStyle ?? false,
    });
  }

  async upload(
    input: AudioStorageUploadInput,
  ): Promise<AudioStorageUploadResult> {
    const normalizedKey = input.storageKey.trim().replace(/^\/+/, '');
    if (!normalizedKey) {
      throw new ApiError(
        'Storage key must be non-empty',
        400,
        'INVALID_STORAGE_KEY',
      );
    }
    if (!Buffer.isBuffer(input.body) || input.body.length === 0) {
      throw new ApiError(
        'Audio upload body must be a non-empty buffer',
        400,
        'INVALID_AUDIO_BODY',
      );
    }

    const command = new PutObjectCommand({
      Bucket: this.bucket,
      Key: normalizedKey,
      Body: input.body,
      ContentType: input.contentType ?? DEFAULT_AUDIO_CONTENT_TYPE,
      CacheControl: input.cacheControl ?? DEFAULT_AUDIO_CACHE_CONTROL,
    });

    try {
      await this.s3Client.send(command);
    } catch {
      throw new ApiError(
        'Failed to upload audio asset to object storage',
        502,
        'AUDIO_STORAGE_UPLOAD_FAILED',
      );
    }

    return {
      storageKey: normalizedKey,
      publicUrl: `${this.publicCdnBaseUrl}/${normalizedKey}`,
    };
  }
}
