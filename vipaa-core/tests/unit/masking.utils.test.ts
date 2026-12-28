/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import {
  maskPhoneNumber,
  redactSignedUrl,
  sanitizeForLog,
} from '../../src/modules/shared/masking.utils.js';

describe('masking utils', () => {
  describe('maskPhoneNumber', () => {
    it('masks 11-digit mainland numbers with or without +86 prefix', () => {
      expect(maskPhoneNumber('13812345678')).toBe('138****5678');
      expect(maskPhoneNumber('+8613812345678')).toBe('138****5678');
      expect(maskPhoneNumber('+86 138 1234 5678')).toBe('138****5678');
    });

    it('masks international numbers with >= 7 digits and falls back to *** for shorter inputs', () => {
      expect(maskPhoneNumber('12345')).toBe('***');
      expect(maskPhoneNumber('')).toBe('***');
      expect(maskPhoneNumber('12345678')).toBe('12****78');
      expect(maskPhoneNumber('+1 415 555 2671')).toBe('141****2671');
    });
  });

  describe('redactSignedUrl', () => {
    it('strips query strings from signed URLs', () => {
      expect(
        redactSignedUrl(
          'https://vipaa.oss.example.com/a/b.mp3?X-Amz-Algorithm=AWS4&X-Amz-Signature=abc',
        ),
      ).toBe('https://vipaa.oss.example.com/a/b.mp3');

      expect(
        redactSignedUrl(
          'Upload to https://vipaa.oss.example.com/c.jpg?OSSAccessKeyId=id&Expires=123&Signature=sig done',
        ),
      ).toBe('Upload to https://vipaa.oss.example.com/c.jpg done');

      expect(
        redactSignedUrl(
          'https://vipaa.cos.example.com/d.png?q-signature=deadbeef&q-key-time=123',
        ),
      ).toBe('https://vipaa.cos.example.com/d.png');
    });

    it('preserves unsigned URLs unchanged', () => {
      const url = 'https://vipaa.example.com/docs?page=2&lang=en';
      expect(redactSignedUrl(url)).toBe(url);
      expect(redactSignedUrl('https://vipaa.example.com/plain')).toBe(
        'https://vipaa.example.com/plain',
      );
    });
  });

  describe('sanitizeForLog', () => {
    it('deep-clones without mutating input and masks nested sensitive keys', () => {
      const input = {
        user: {
          nickname: 'Alice',
          phone: '+8613812345678',
          Mobile: '13900001111',
          Password: 'plain-password',
          api_key: 'sk-secret',
          apiKey: 'sk-secret-2',
          Authorization: 'Bearer abc',
          cookie: 'sid=xyz',
          credential: 'cred',
          secret: 'sec',
          token: 'tok',
          key: 'raw-key',
        },
        mediaKey: 'recite_audio/20261227/acc1/id.mp3',
        uploadUrl:
          'https://vipaa.oss.example.com/a.mp3?X-Amz-Signature=sensitive',
      };

      const result = sanitizeForLog(input) as typeof input;
      expect(result).not.toBe(input);
      expect(result.user).not.toBe(input.user);
      expect(input.user.Password).toBe('plain-password');
      expect(result.user.phone).toBe('138****5678');
      expect(result.user.Mobile).toBe('139****1111');
      expect(result.user.Password).toBe('[REDACTED]');
      expect(result.user.api_key).toBe('[REDACTED]');
      expect(result.user.apiKey).toBe('[REDACTED]');
      expect(result.user.Authorization).toBe('[REDACTED]');
      expect(result.user.cookie).toBe('[REDACTED]');
      expect(result.user.credential).toBe('[REDACTED]');
      expect(result.user.secret).toBe('[REDACTED]');
      expect(result.user.token).toBe('[REDACTED]');
      expect(result.user.key).toBe('[REDACTED]');
      expect(result.mediaKey).toBe('recite_audio/20261227/acc1/id.mp3');
      expect(result.uploadUrl).toBe('https://vipaa.oss.example.com/a.mp3');
    });

    it('handles circular references, non-string phone keys, dates, arrays, and errors safely', () => {
      const node: Record<string, unknown> = { name: 'root', token: 'secret' };
      node.self = node;

      const sanitized = sanitizeForLog(node) as Record<string, unknown>;
      expect(sanitized.name).toBe('root');
      expect(sanitized.token).toBe('[REDACTED]');
      expect(sanitized.self).toBe('[CIRCULAR]');

      const createdAt = new Date('2026-12-27T00:00:00.000Z');
      const err = new Error(
        'Failed https://vipaa.oss.example.com/a.jpg?X-Amz-Signature=abc',
      );
      const complex = sanitizeForLog({
        phone: 13812345678,
        createdAt,
        items: [{ token: 't1' }, 'ok'],
        err,
        nil: null,
        flag: true,
        num: 42,
      }) as Record<string, unknown>;

      expect(complex.phone).toBe('[REDACTED]');
      expect(complex.createdAt).toBeInstanceOf(Date);
      expect(complex.createdAt).not.toBe(createdAt);
      expect((complex.createdAt as Date).toISOString()).toBe(
        createdAt.toISOString(),
      );
      expect(complex.items).toEqual([{ token: '[REDACTED]' }, 'ok']);
      expect((complex.err as { message: string }).message).toBe(
        'Failed https://vipaa.oss.example.com/a.jpg',
      );
      expect(complex.nil).toBeNull();
      expect(complex.flag).toBe(true);
      expect(complex.num).toBe(42);
    });
  });
});
