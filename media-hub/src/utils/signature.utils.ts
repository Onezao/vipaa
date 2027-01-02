/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { createHmac, timingSafeEqual } from 'node:crypto';
import { ApiError } from '@topeetop/shared-core';

export const DEFAULT_WEBHOOK_TOLERANCE_SEC = 300;
const SIGNATURE_HEADER_REGEX = /^v1=[a-f0-9]{64}$/;

export interface VerifyWebhookSignatureInput {
  secrets: string[];
  timestampSec: number;
  rawBody: string;
  signatureHeader: string;
  nowSec?: number;
  toleranceSec?: number;
}

/**
 * Generates an HMAC-SHA256 webhook signature header value:
 * v1=<hex(HMAC-SHA256(secret, "${timestampSec}.${rawBody}"))>
 */
export function signWebhookPayload(
  secret: string,
  timestampSec: number,
  rawBody: string,
): string {
  if (!secret || secret.trim().length === 0) {
    throw new ApiError('Webhook signing secret must be non-empty', 500, 'INVALID_WEBHOOK_SECRET');
  }
  if (!Number.isInteger(timestampSec) || timestampSec < 0) {
    throw new ApiError(
      'Webhook signing timestamp must be a non-negative integer in Unix seconds',
      400,
      'INVALID_WEBHOOK_TIMESTAMP',
    );
  }

  const digest = createHmac('sha256', secret)
    .update(`${timestampSec}.${rawBody}`, 'utf8')
    .digest('hex');

  return `v1=${digest}`;
}

/**
 * Verifies a webhook signature against one or more candidate secrets (Two-Slot rotation)
 * using constant-time comparison and a 300s default replay window.
 */
export function verifyWebhookSignature(input: VerifyWebhookSignatureInput): boolean {
  const {
    secrets,
    timestampSec,
    rawBody,
    signatureHeader,
    nowSec = Math.floor(Date.now() / 1000),
    toleranceSec = DEFAULT_WEBHOOK_TOLERANCE_SEC,
  } = input;

  if (!Array.isArray(secrets) || secrets.length === 0) {
    return false;
  }
  if (
    !Number.isInteger(timestampSec) ||
    timestampSec < 0 ||
    !Number.isFinite(nowSec) ||
    !Number.isFinite(toleranceSec) ||
    toleranceSec < 0
  ) {
    return false;
  }
  if (Math.abs(nowSec - timestampSec) > toleranceSec) {
    return false;
  }
  if (typeof signatureHeader !== 'string' || !SIGNATURE_HEADER_REGEX.test(signatureHeader)) {
    return false;
  }

  const providedBuffer = Buffer.from(signatureHeader, 'utf8');
  let matched = false;

  for (const secret of secrets) {
    if (!secret || secret.trim().length === 0) {
      continue;
    }
    const expected = signWebhookPayload(secret, timestampSec, rawBody);
    const expectedBuffer = Buffer.from(expected, 'utf8');

    if (
      expectedBuffer.length === providedBuffer.length &&
      timingSafeEqual(expectedBuffer, providedBuffer)
    ) {
      matched = true;
    }
  }

  return matched;
}
