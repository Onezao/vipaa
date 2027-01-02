/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { createHmac } from 'node:crypto';
import { ApiError } from '@topeetop/shared-core';
import {
  DEFAULT_WEBHOOK_TOLERANCE_SEC,
  signWebhookPayload,
  verifyWebhookSignature,
} from '../../src/utils/signature.utils.js';

describe('signature.utils', () => {
  const currentSecret = 'sec_current_rotate_2027';
  const previousSecret = 'sec_previous_rotate_2026';
  const rawBody = JSON.stringify({ job_id: 'job123456789', status: 'SUCCEEDED' });
  const timestampSec = 1798900000;

  it('signs webhook payload as v1=<hex(HMAC-SHA256)>', () => {
    const signature = signWebhookPayload(currentSecret, timestampSec, rawBody);
    const expectedHex = createHmac('sha256', currentSecret)
      .update(`${timestampSec}.${rawBody}`, 'utf8')
      .digest('hex');

    expect(signature).toBe(`v1=${expectedHex}`);
  });

  it('verifies valid signature against either current or previous Two-Slot secret', () => {
    const sigCurrent = signWebhookPayload(currentSecret, timestampSec, rawBody);
    const sigPrevious = signWebhookPayload(previousSecret, timestampSec, rawBody);

    expect(
      verifyWebhookSignature({
        secrets: [currentSecret, previousSecret],
        timestampSec,
        rawBody,
        signatureHeader: sigCurrent,
        nowSec: timestampSec + 10,
      }),
    ).toBe(true);

    expect(
      verifyWebhookSignature({
        secrets: [currentSecret, previousSecret],
        timestampSec,
        rawBody,
        signatureHeader: sigPrevious,
        nowSec: timestampSec + 10,
      }),
    ).toBe(true);
  });

  it('rejects replayed timestamps outside the 300s tolerance window', () => {
    const signature = signWebhookPayload(currentSecret, timestampSec, rawBody);
    expect(DEFAULT_WEBHOOK_TOLERANCE_SEC).toBe(300);

    // Exact boundary passes
    expect(
      verifyWebhookSignature({
        secrets: [currentSecret],
        timestampSec,
        rawBody,
        signatureHeader: signature,
        nowSec: timestampSec + 300,
      }),
    ).toBe(true);

    // 301s old fails
    expect(
      verifyWebhookSignature({
        secrets: [currentSecret],
        timestampSec,
        rawBody,
        signatureHeader: signature,
        nowSec: timestampSec + 301,
      }),
    ).toBe(false);

    // 301s in the future fails
    expect(
      verifyWebhookSignature({
        secrets: [currentSecret],
        timestampSec,
        rawBody,
        signatureHeader: signature,
        nowSec: timestampSec - 301,
      }),
    ).toBe(false);
  });

  it('rejects tampered payloads, unknown secrets, and malformed headers', () => {
    const signature = signWebhookPayload(currentSecret, timestampSec, rawBody);

    expect(
      verifyWebhookSignature({
        secrets: [currentSecret],
        timestampSec,
        rawBody: `${rawBody} `,
        signatureHeader: signature,
        nowSec: timestampSec,
      }),
    ).toBe(false);

    expect(
      verifyWebhookSignature({
        secrets: ['wrong_secret'],
        timestampSec,
        rawBody,
        signatureHeader: signature,
        nowSec: timestampSec,
      }),
    ).toBe(false);

    expect(
      verifyWebhookSignature({
        secrets: [currentSecret],
        timestampSec,
        rawBody,
        signatureHeader: 'v2=invalid',
        nowSec: timestampSec,
      }),
    ).toBe(false);

    expect(
      verifyWebhookSignature({
        secrets: [],
        timestampSec,
        rawBody,
        signatureHeader: signature,
        nowSec: timestampSec,
      }),
    ).toBe(false);

    // Negative timestamp and non-finite toleranceSec must always be rejected
    expect(
      verifyWebhookSignature({
        secrets: [currentSecret],
        timestampSec: -10,
        rawBody,
        signatureHeader: signature,
        nowSec: 0,
      }),
    ).toBe(false);

    expect(
      verifyWebhookSignature({
        secrets: [currentSecret],
        timestampSec,
        rawBody,
        signatureHeader: signature,
        nowSec: timestampSec,
        toleranceSec: Number.NaN,
      }),
    ).toBe(false);

    expect(
      verifyWebhookSignature({
        secrets: [currentSecret],
        timestampSec,
        rawBody,
        signatureHeader: signature,
        nowSec: timestampSec,
        toleranceSec: Number.POSITIVE_INFINITY,
      }),
    ).toBe(false);
  });

  it('throws ApiError when signing with empty secret or invalid timestamp', () => {
    expect(() => signWebhookPayload('', timestampSec, rawBody)).toThrow(ApiError);
    expect(() => signWebhookPayload(currentSecret, -1, rawBody)).toThrow(ApiError);
    expect(() => signWebhookPayload(currentSecret, 123.45, rawBody)).toThrow(ApiError);
  });
});
