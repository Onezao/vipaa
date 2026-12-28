/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import {
  AUTH_PHONE_REGEX,
  buildLoginPayload,
  buildResetPasswordPayload,
  buildSendCodePayload,
  buildSignupPayload,
  normalizePhoneInput,
  parseAuthAccount,
  resolveCaptchaImageSrc,
} from '@/utils/authPayload';

describe('authPayload helpers', () => {
  it('parses email accounts with email channel and email field', () => {
    expect(parseAuthAccount('  learner@example.com  ')).toEqual({
      channel: 'email',
      receiver: 'learner@example.com',
      identifierField: { email: 'learner@example.com' },
    });
  });

  it('normalizes phone spaces and dashes while preserving leading country code', () => {
    expect(normalizePhoneInput(' +86 138-0013 8000 ')).toBe('+8613800138000');
    expect(AUTH_PHONE_REGEX.test('+8613800138000')).toBe(true);
    expect(AUTH_PHONE_REGEX.test('13800138000')).toBe(true);

    expect(parseAuthAccount('138-0013 8000')).toEqual({
      channel: 'sms',
      receiver: '13800138000',
      identifierField: { phone: '13800138000' },
    });
  });

  it('builds login payload matching auth-core schema with captchaText', () => {
    expect(
      buildLoginPayload({
        account: '+86 138-0013-8000',
        password: 'Password123',
        rememberMe: true,
        captchaText: ' AB12 ',
        captchaId: 'cap_001',
      })
    ).toEqual({
      phone: '+8613800138000',
      password: 'Password123',
      rememberMe: true,
      captchaText: 'AB12',
      captchaId: 'cap_001',
    });

    const emailPayload = buildLoginPayload({
      account: 'user@example.com',
      password: 'Password123',
      rememberMe: false,
    });
    expect(emailPayload).toEqual({
      email: 'user@example.com',
      password: 'Password123',
      rememberMe: false,
    });
    expect('captchaCode' in emailPayload).toBe(false);
    expect('account' in emailPayload).toBe(false);
  });

  it('builds signup payload with verificationCode and email or phone', () => {
    expect(
      buildSignupPayload({
        account: '138 0013 8000',
        verificationCode: ' 123456 ',
        password: 'Password123',
      })
    ).toEqual({
      phone: '13800138000',
      verificationCode: '123456',
      password: 'Password123',
    });

    expect(
      buildSignupPayload({
        account: 'student@example.com',
        verificationCode: '654321',
        password: 'Password123',
        captchaId: 'cap_s1',
        captchaText: 'QR12',
      })
    ).toEqual({
      email: 'student@example.com',
      verificationCode: '654321',
      password: 'Password123',
      captchaId: 'cap_s1',
      captchaText: 'QR12',
    });
  });

  it('builds reset-password payload with code and newPassword', () => {
    expect(
      buildResetPasswordPayload({
        account: 'student@example.com',
        code: ' 654321 ',
        newPassword: 'NewPassword123',
      })
    ).toEqual({
      email: 'student@example.com',
      code: '654321',
      newPassword: 'NewPassword123',
    });

    expect(
      buildResetPasswordPayload({
        account: '+86 13800138000',
        code: '123456',
        newPassword: 'NewPassword123',
      })
    ).toEqual({
      phone: '+8613800138000',
      code: '123456',
      newPassword: 'NewPassword123',
    });
  });

  it('builds send-code payload with receiver, scenario, and channel', () => {
    expect(
      buildSendCodePayload({
        account: '138-0013-8000',
        scenario: 'signup',
      })
    ).toEqual({
      receiver: '13800138000',
      scenario: 'signup',
      channel: 'sms',
    });

    expect(
      buildSendCodePayload({
        account: 'student@example.com',
        scenario: 'forgot_password',
        captchaId: 'cap_002',
        captchaText: 'XY89',
      })
    ).toEqual({
      receiver: 'student@example.com',
      scenario: 'forgot_password',
      channel: 'email',
      captchaId: 'cap_002',
      captchaText: 'XY89',
    });
  });

  it('normalizes captcha image data into a valid img src', () => {
    expect(resolveCaptchaImageSrc('data:image/png;base64,abc')).toBe('data:image/png;base64,abc');
    expect(resolveCaptchaImageSrc('<svg></svg>')).toBe(
      'data:image/svg+xml;charset=utf-8,%3Csvg%3E%3C%2Fsvg%3E'
    );
    expect(resolveCaptchaImageSrc('PHN2Zz4=')).toBe('data:image/svg+xml;base64,PHN2Zz4=');
    expect(resolveCaptchaImageSrc('iVBORw0KGgo=')).toBe('data:image/png;base64,iVBORw0KGgo=');
  });
});
