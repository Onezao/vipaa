/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { createSign } from 'node:crypto';
import { ApiError } from '@topeetop/shared-core';
import { buildEnglishGoogleSsml } from '../utils/ssml.utils.js';
import {
  defaultHttpFetcher,
  type HttpFetcher,
  type TtsProviderAdapter,
  type TtsProviderSynthesisInput,
  type TtsProviderSynthesisOutput,
} from './types.js';

export const DEFAULT_GOOGLE_TTS_SYNTHESIZE_URL =
  'https://texttospeech.googleapis.com/v1beta1/text:synthesize';
export const DEFAULT_GOOGLE_OAUTH_TOKEN_URL =
  'https://oauth2.googleapis.com/token';
export const DEFAULT_GOOGLE_TTS_SCOPE =
  'https://www.googleapis.com/auth/cloud-platform';
export const DEFAULT_GOOGLE_TTS_SAMPLE_RATE = 24000;
export const DEFAULT_GOOGLE_FEN_PER_1K_CHARS = 12;

const DEFAULT_TIMEOUT_MS = 30_000;
const TOKEN_EXPIRY_SAFETY_BUFFER_SEC = 60;
const JWT_LIFETIME_SEC = 3600;

export interface GoogleServiceAccountCredentials {
  client_email: string;
  private_key: string;
  token_uri?: string;
}

export interface GoogleTtsAdapterOptions {
  apiKey?: string;
  serviceAccountJson?: string | GoogleServiceAccountCredentials;
  synthesizeUrl?: string;
  sampleRateHertz?: number;
  timeoutMs?: number;
  fenPer1kChars?: number;
  httpFetcher?: HttpFetcher;
  nowMs?: () => number;
}

interface CachedAccessToken {
  accessToken: string;
  expiresAtMs: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toBase64Url(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function parseServiceAccountCredentials(
  raw: string | GoogleServiceAccountCredentials,
): GoogleServiceAccountCredentials {
  let candidate: unknown = raw;

  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) {
      throw new ApiError(
        'Google service account JSON cannot be empty',
        500,
        'TTS_CONFIG_ERROR',
      );
    }

    const decodedText = trimmed.startsWith('{')
      ? trimmed
      : Buffer.from(trimmed, 'base64').toString('utf8');

    try {
      candidate = JSON.parse(decodedText);
    } catch {
      throw new ApiError(
        'Invalid Google service account JSON credentials',
        500,
        'TTS_CONFIG_ERROR',
      );
    }
  }

  if (
    !isRecord(candidate) ||
    typeof candidate.client_email !== 'string' ||
    candidate.client_email.trim().length === 0 ||
    typeof candidate.private_key !== 'string' ||
    candidate.private_key.trim().length === 0
  ) {
    throw new ApiError(
      'Google service account requires client_email and private_key',
      500,
      'TTS_CONFIG_ERROR',
    );
  }

  const tokenUri =
    typeof candidate.token_uri === 'string' && candidate.token_uri.trim().length > 0
      ? candidate.token_uri.trim()
      : DEFAULT_GOOGLE_OAUTH_TOKEN_URL;

  return {
    client_email: candidate.client_email.trim(),
    private_key: candidate.private_key,
    token_uri: tokenUri,
  };
}

export class GoogleTtsAdapter implements TtsProviderAdapter {
  readonly provider = 'GOOGLE' as const;

  private readonly apiKey?: string;
  private readonly serviceAccount?: GoogleServiceAccountCredentials;
  private readonly synthesizeUrl: string;
  private readonly sampleRateHertz: number;
  private readonly timeoutMs: number;
  private readonly fenPer1kChars: number;
  private readonly httpFetcher: HttpFetcher;
  private readonly nowMs: () => number;

  private cachedToken: CachedAccessToken | null = null;
  private inFlightTokenPromise: Promise<string> | null = null;

  constructor(options: GoogleTtsAdapterOptions) {
    const trimmedApiKey = options.apiKey?.trim();
    this.apiKey =
      trimmedApiKey && trimmedApiKey.length > 0 ? trimmedApiKey : undefined;

    if (options.serviceAccountJson !== undefined) {
      this.serviceAccount = parseServiceAccountCredentials(
        options.serviceAccountJson,
      );
    }

    if (!this.apiKey && !this.serviceAccount) {
      throw new ApiError(
        'Google TTS requires either apiKey or serviceAccountJson credentials',
        500,
        'TTS_CONFIG_ERROR',
      );
    }

    this.synthesizeUrl = (
      options.synthesizeUrl ?? DEFAULT_GOOGLE_TTS_SYNTHESIZE_URL
    ).trim();
    this.sampleRateHertz =
      options.sampleRateHertz ?? DEFAULT_GOOGLE_TTS_SAMPLE_RATE;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.fenPer1kChars =
      options.fenPer1kChars ?? DEFAULT_GOOGLE_FEN_PER_1K_CHARS;
    this.httpFetcher = options.httpFetcher ?? defaultHttpFetcher;
    this.nowMs = options.nowMs ?? (() => Date.now());
  }

  async synthesize(
    input: TtsProviderSynthesisInput,
  ): Promise<TtsProviderSynthesisOutput> {
    const trimmedText = input.text.trim();
    if (trimmedText.length === 0) {
      throw new ApiError('TTS input text is empty', 400, 'TTS_INVALID_INPUT');
    }

    const ssml = buildEnglishGoogleSsml(trimmedText);
    const configuredRate = input.providerConfig?.sampleRateHertz;
    const sampleRateHertz =
      typeof configuredRate === 'number' &&
      Number.isInteger(configuredRate) &&
      configuredRate > 0
        ? configuredRate
        : this.sampleRateHertz;

    const languageCode = input.locale.trim() || 'en-US';
    const voiceName = input.providerVoice.trim();

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };

    if (this.serviceAccount) {
      const accessToken = await this.getAccessToken();
      headers.Authorization = `Bearer ${accessToken}`;
    } else if (this.apiKey) {
      headers['X-Goog-Api-Key'] = this.apiKey;
    }

    const requestBody = JSON.stringify({
      input: { ssml },
      voice: {
        languageCode,
        ...(voiceName.length > 0 ? { name: voiceName } : {}),
      },
      audioConfig: {
        audioEncoding: 'MP3',
        sampleRateHertz,
      },
    });

    const response = await this.httpFetcher(this.synthesizeUrl, {
      method: 'POST',
      headers,
      body: requestBody,
      timeoutMs: this.timeoutMs,
    });

    if (!response.ok) {
      throw new ApiError(
        `Google TTS synthesis failed with HTTP ${response.status}`,
        502,
        'TTS_PROVIDER_ERROR',
      );
    }

    let parsed: unknown;
    try {
      parsed = await response.json();
    } catch {
      throw new ApiError(
        'Google TTS returned invalid JSON response',
        502,
        'TTS_INVALID_RESPONSE',
      );
    }

    if (
      !isRecord(parsed) ||
      typeof parsed.audioContent !== 'string' ||
      parsed.audioContent.trim().length === 0
    ) {
      throw new ApiError(
        'Google TTS response missing audioContent',
        502,
        'TTS_INVALID_RESPONSE',
      );
    }

    const audioBuffer = Buffer.from(parsed.audioContent, 'base64');
    if (audioBuffer.length === 0) {
      throw new ApiError(
        'Google TTS decoded audioContent is empty',
        502,
        'TTS_INVALID_RESPONSE',
      );
    }

    const charCount = trimmedText.length;
    const estimatedCostFen = this.computeEstimatedCostFen(charCount);

    // Google Cloud TTS does not report token counts; omit inputTokens/outputTokens entirely.
    return {
      audioBuffer,
      charCount,
      estimatedCostFen,
    };
  }

  private async getAccessToken(): Promise<string> {
    if (!this.serviceAccount) {
      throw new ApiError(
        'Google service account is not configured',
        500,
        'TTS_CONFIG_ERROR',
      );
    }

    const now = this.nowMs();
    if (this.cachedToken && now < this.cachedToken.expiresAtMs) {
      return this.cachedToken.accessToken;
    }

    if (this.inFlightTokenPromise) {
      return this.inFlightTokenPromise;
    }

    const fetchPromise = this.exchangeJwtForAccessToken(this.serviceAccount)
      .finally(() => {
        this.inFlightTokenPromise = null;
      });

    this.inFlightTokenPromise = fetchPromise;
    return fetchPromise;
  }

  private async exchangeJwtForAccessToken(
    credentials: GoogleServiceAccountCredentials,
  ): Promise<string> {
    const now = this.nowMs();
    const nowSec = Math.floor(now / 1000);
    const tokenUri = credentials.token_uri ?? DEFAULT_GOOGLE_OAUTH_TOKEN_URL;

    const assertion = this.signServiceAccountJwt(credentials, tokenUri, nowSec);
    const body = new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }).toString();

    const response = await this.httpFetcher(tokenUri, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body,
      timeoutMs: this.timeoutMs,
    });

    if (!response.ok) {
      throw new ApiError(
        `Google OAuth2 token exchange failed with HTTP ${response.status}`,
        502,
        'TTS_AUTH_ERROR',
      );
    }

    let parsed: unknown;
    try {
      parsed = await response.json();
    } catch {
      throw new ApiError(
        'Google OAuth2 token endpoint returned invalid JSON',
        502,
        'TTS_AUTH_ERROR',
      );
    }

    if (
      !isRecord(parsed) ||
      typeof parsed.access_token !== 'string' ||
      parsed.access_token.trim().length === 0
    ) {
      throw new ApiError(
        'Google OAuth2 token response missing access_token',
        502,
        'TTS_AUTH_ERROR',
      );
    }

    const expiresInSec =
      typeof parsed.expires_in === 'number' &&
      Number.isFinite(parsed.expires_in) &&
      parsed.expires_in > 0
        ? parsed.expires_in
        : JWT_LIFETIME_SEC;

    const effectiveTtlSec = Math.max(
      0,
      expiresInSec - TOKEN_EXPIRY_SAFETY_BUFFER_SEC,
    );

    this.cachedToken = {
      accessToken: parsed.access_token,
      expiresAtMs: now + effectiveTtlSec * 1000,
    };

    return parsed.access_token;
  }

  private signServiceAccountJwt(
    credentials: GoogleServiceAccountCredentials,
    tokenUri: string,
    nowSec: number,
  ): string {
    const header = toBase64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const payload = toBase64Url(
      JSON.stringify({
        iss: credentials.client_email,
        scope: DEFAULT_GOOGLE_TTS_SCOPE,
        aud: tokenUri,
        iat: nowSec,
        exp: nowSec + JWT_LIFETIME_SEC,
      }),
    );

    const signingInput = `${header}.${payload}`;
    const signer = createSign('RSA-SHA256');
    signer.update(signingInput, 'utf8');
    signer.end();

    let signature: Buffer;
    try {
      signature = signer.sign(credentials.private_key);
    } catch {
      throw new ApiError(
        'Failed to sign Google service account JWT',
        500,
        'TTS_CONFIG_ERROR',
      );
    }

    return `${signingInput}.${toBase64Url(signature)}`;
  }

  private computeEstimatedCostFen(charCount: number): number {
    if (charCount <= 0) {
      return 0;
    }
    const rawFen = (charCount * this.fenPer1kChars) / 1000;
    return Math.max(1, Math.round(rawFen));
  }
}
