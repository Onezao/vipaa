/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyRequest } from 'fastify';
import { ApiError } from '@topeetop/shared-core';

const ALLOWED_EMAIL_DOMAIN = 'topee.top';
const MAINLAND_PHONE_REGEX = /^(?:\+86)?1[3-9]\d{9}$/;

export function isAllowedTopeeEmail(email: string): boolean {
  const normalized = email.trim().toLowerCase();
  const atIndex = normalized.indexOf('@');
  if (atIndex <= 0 || atIndex !== normalized.lastIndexOf('@')) {
    return false;
  }
  const domain = normalized.slice(atIndex + 1);
  return domain === ALLOWED_EMAIL_DOMAIN;
}

export function isAllowedMainlandPhone(phone: string): boolean {
  return MAINLAND_PHONE_REGEX.test(phone.trim());
}

/**
 * Policy preHandler mounted in front of @topeetop/auth-core (/api/auth/v1/*)
 * per auth_integration_guide.md: allows mainland China +86 phones and exact
 * topee.top email addresses for signup, password login, and verification codes.
 */
export async function authAccountPolicyGuard(
  request: FastifyRequest,
): Promise<void> {
  const path = request.url.split('?')[0] ?? '';
  const body = (request.body ?? {}) as Record<string, unknown>;

  if (path === '/api/auth/v1/signup') {
    validateEmailOrPhone(body.email, body.phone);
    return;
  }

  if (path === '/api/auth/v1/token') {
    const query = (request.query ?? {}) as Record<string, unknown>;
    if (query.grant_type === 'password') {
      validateEmailOrPhone(body.email, body.phone);
    }
    return;
  }

  if (path === '/api/auth/v1/send-code') {
    const channel = body.channel;
    const receiver = typeof body.receiver === 'string' ? body.receiver : '';
    if (channel === 'email' && !isAllowedTopeeEmail(receiver)) {
      throw new ApiError(
        'Email domain is not allowed',
        400,
        'EMAIL_DOMAIN_NOT_ALLOWED',
      );
    }
    if (channel === 'sms' && !isAllowedMainlandPhone(receiver)) {
      throw new ApiError(
        'Invalid mainland China phone number',
        400,
        'INVALID_PHONE_NUMBER',
      );
    }
  }
}

function validateEmailOrPhone(rawEmail: unknown, rawPhone: unknown): void {
  const email = typeof rawEmail === 'string' ? rawEmail.trim() : '';
  const phone = typeof rawPhone === 'string' ? rawPhone.trim() : '';

  if (email.length > 0 && !isAllowedTopeeEmail(email)) {
    throw new ApiError(
      'Email domain is not allowed',
      400,
      'EMAIL_DOMAIN_NOT_ALLOWED',
    );
  }

  if (phone.length > 0 && !isAllowedMainlandPhone(phone)) {
    throw new ApiError(
      'Invalid mainland China phone number',
      400,
      'INVALID_PHONE_NUMBER',
    );
  }

  if (!email && !phone) {
    throw new ApiError(
      'Either phone or email must be provided',
      400,
      'EMAIL_OR_PHONE_REQUIRED',
    );
  }
}
