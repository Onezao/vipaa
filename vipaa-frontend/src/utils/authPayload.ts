/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

export const AUTH_PHONE_REGEX = /^\+?[1-9]\d{6,14}$/;

export type AuthCodeChannel = 'sms' | 'email';
export type AuthCodeScenario = 'signup' | 'forgot_password';

export interface ParsedAuthAccount {
  channel: AuthCodeChannel;
  receiver: string;
  identifierField: { email: string } | { phone: string };
}

export interface LoginPayloadInput {
  account: string;
  password: string;
  rememberMe?: boolean;
  captchaText?: string;
  captchaId?: string;
}

export interface LoginPayload {
  email?: string;
  phone?: string;
  password: string;
  rememberMe?: boolean;
  captchaText?: string;
  captchaId?: string;
}

export interface SignupPayloadInput {
  account: string;
  verificationCode: string;
  password: string;
  captchaText?: string;
  captchaId?: string;
}

export interface SignupPayload {
  email?: string;
  phone?: string;
  verificationCode: string;
  password: string;
  captchaText?: string;
  captchaId?: string;
}

export interface ResetPasswordPayloadInput {
  account: string;
  code: string;
  newPassword: string;
}

export interface ResetPasswordPayload {
  email?: string;
  phone?: string;
  code: string;
  newPassword: string;
}

export interface SendCodePayloadInput {
  account: string;
  scenario: AuthCodeScenario;
  captchaId?: string;
  captchaText?: string;
}

export interface SendCodePayload {
  receiver: string;
  scenario: AuthCodeScenario;
  channel: AuthCodeChannel;
  captchaId?: string;
  captchaText?: string;
}

export function normalizePhoneInput(rawPhone: string): string {
  return rawPhone.trim().replace(/[\s-]+/g, '');
}

export function parseAuthAccount(rawAccount: string): ParsedAuthAccount {
  const trimmed = rawAccount.trim();
  if (trimmed.includes('@')) {
    return {
      channel: 'email',
      receiver: trimmed,
      identifierField: { email: trimmed },
    };
  }
  const normalizedPhone = normalizePhoneInput(trimmed);
  return {
    channel: 'sms',
    receiver: normalizedPhone,
    identifierField: { phone: normalizedPhone },
  };
}

export function buildLoginPayload(input: LoginPayloadInput): LoginPayload {
  const { identifierField } = parseAuthAccount(input.account);
  const payload: LoginPayload = {
    ...identifierField,
    password: input.password,
  };
  if (typeof input.rememberMe === 'boolean') {
    payload.rememberMe = input.rememberMe;
  }
  const trimmedCaptchaText = input.captchaText?.trim();
  if (trimmedCaptchaText) {
    payload.captchaText = trimmedCaptchaText;
    const trimmedCaptchaId = input.captchaId?.trim();
    if (trimmedCaptchaId) {
      payload.captchaId = trimmedCaptchaId;
    }
  }
  return payload;
}

export function buildSignupPayload(input: SignupPayloadInput): SignupPayload {
  const { identifierField } = parseAuthAccount(input.account);
  const payload: SignupPayload = {
    ...identifierField,
    verificationCode: input.verificationCode.trim(),
    password: input.password,
  };
  const trimmedCaptchaText = input.captchaText?.trim();
  if (trimmedCaptchaText) {
    payload.captchaText = trimmedCaptchaText;
    const trimmedCaptchaId = input.captchaId?.trim();
    if (trimmedCaptchaId) {
      payload.captchaId = trimmedCaptchaId;
    }
  }
  return payload;
}

export function buildResetPasswordPayload(
  input: ResetPasswordPayloadInput
): ResetPasswordPayload {
  const { identifierField } = parseAuthAccount(input.account);
  return {
    ...identifierField,
    code: input.code.trim(),
    newPassword: input.newPassword,
  };
}

export function resolveCaptchaImageSrc(rawData: string): string {
  const trimmed = rawData.trim();
  if (!trimmed) {
    return '';
  }
  if (trimmed.startsWith('data:')) {
    return trimmed;
  }
  if (trimmed.startsWith('<svg') || trimmed.startsWith('<?xml')) {
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(trimmed)}`;
  }
  if (trimmed.startsWith('PHN2Z') || trimmed.startsWith('PD94bWw')) {
    return `data:image/svg+xml;base64,${trimmed}`;
  }
  return `data:image/png;base64,${trimmed}`;
}

export function buildSendCodePayload(input: SendCodePayloadInput): SendCodePayload {
  const { channel, receiver } = parseAuthAccount(input.account);
  const payload: SendCodePayload = {
    receiver,
    scenario: input.scenario,
    channel,
  };
  const trimmedCaptchaText = input.captchaText?.trim();
  if (trimmedCaptchaText) {
    payload.captchaText = trimmedCaptchaText;
  }
  const trimmedCaptchaId = input.captchaId?.trim();
  if (trimmedCaptchaId) {
    payload.captchaId = trimmedCaptchaId;
  }
  return payload;
}
