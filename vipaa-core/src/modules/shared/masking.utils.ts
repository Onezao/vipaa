/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

const REDACTED_VALUE = '[REDACTED]';
const CIRCULAR_VALUE = '[CIRCULAR]';

const SENSITIVE_KEYS = new Set<string>([
  'password',
  'token',
  'secret',
  'key',
  'api_key',
  'apikey',
  'authorization',
  'cookie',
  'credential',
]);

const PHONE_KEYS = new Set<string>(['phone', 'mobile']);

const SIGNED_URL_QUERY_MARKERS = [
  'x-amz-',
  'signature=',
  'expires=',
  'ossaccesskeyid=',
  'q-signature=',
];

const URL_PATTERN = /https?:\/\/[^\s"'<>]+/gi;

export function maskPhoneNumber(phone: string): string {
  const trimmed = phone.trim();
  const digits = trimmed.replace(/\D/g, '');

  if (digits.length === 11 && digits.startsWith('1')) {
    return `${digits.slice(0, 3)}****${digits.slice(7)}`;
  }

  if (digits.length === 13 && digits.startsWith('861')) {
    const localDigits = digits.slice(2);
    return `${localDigits.slice(0, 3)}****${localDigits.slice(7)}`;
  }

  if (digits.length < 7) {
    return '***';
  }

  if (digits.length >= 11) {
    return `${digits.slice(0, 3)}****${digits.slice(-4)}`;
  }

  return `${digits.slice(0, 2)}****${digits.slice(-2)}`;
}

export function redactSignedUrl(value: string): string {
  return value.replace(URL_PATTERN, (matchedUrl) => {
    const queryIndex = matchedUrl.indexOf('?');
    if (queryIndex === -1) {
      return matchedUrl;
    }

    const queryPartLower = matchedUrl.slice(queryIndex + 1).toLowerCase();
    const isSigned = SIGNED_URL_QUERY_MARKERS.some((marker) =>
      queryPartLower.includes(marker),
    );
    if (!isSigned) {
      return matchedUrl;
    }

    return matchedUrl.slice(0, queryIndex);
  });
}

function sanitizeValue(value: unknown, seen: WeakSet<object>): unknown {
  if (typeof value === 'string') {
    return redactSignedUrl(value);
  }

  if (
    value === null ||
    value === undefined ||
    typeof value === 'number' ||
    typeof value === 'boolean' ||
    typeof value === 'bigint'
  ) {
    return value;
  }

  if (typeof value === 'function' || typeof value === 'symbol') {
    return String(value);
  }

  if (value instanceof Date) {
    return new Date(value.getTime());
  }

  if (typeof value !== 'object') {
    return value;
  }

  if (seen.has(value)) {
    return CIRCULAR_VALUE;
  }

  seen.add(value);

  try {
    if (Array.isArray(value)) {
      return value.map((item) => sanitizeValue(item, seen));
    }

    if (value instanceof Error) {
      return {
        name: value.name,
        message: redactSignedUrl(value.message),
        stack: value.stack ? redactSignedUrl(value.stack) : undefined,
      };
    }

    const sanitized: Record<string, unknown> = {};
    for (const [entryKey, entryValue] of Object.entries(value)) {
      const normalizedKey = entryKey.toLowerCase();
      if (PHONE_KEYS.has(normalizedKey)) {
        sanitized[entryKey] =
          typeof entryValue === 'string'
            ? maskPhoneNumber(entryValue)
            : REDACTED_VALUE;
        continue;
      }

      if (SENSITIVE_KEYS.has(normalizedKey)) {
        sanitized[entryKey] = REDACTED_VALUE;
        continue;
      }

      sanitized[entryKey] = sanitizeValue(entryValue, seen);
    }
    return sanitized;
  } finally {
    seen.delete(value);
  }
}

export function sanitizeForLog(input: unknown): unknown {
  return sanitizeValue(input, new WeakSet<object>());
}
