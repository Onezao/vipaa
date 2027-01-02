/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError } from '@topeetop/shared-core';

export interface EnglishSsmlParams {
  isSentence: boolean;
  rate: string;
  breakTime: string;
}

const FRICATIVE_OR_AFFRICATE_ENDING_REGEX = /(?:tch|dge|ch|sh)$/;
const PLOSIVE_ENDING_REGEX = /[ptkdgb]$/;

/**
 * Escapes the five XML special characters so arbitrary user text is safe inside SSML.
 */
export function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Resolves empirically tuned Google Cloud TTS prosody rate and trailing break duration
 * to avoid final-consonant clipping on English vocabulary and sentences.
 */
export function getEnglishSsmlParams(text: string): EnglishSsmlParams {
  const trimmed = text.trim();
  if (!trimmed) {
    throw new ApiError('Text is required to determine English SSML parameters', 400, 'EMPTY_TTS_TEXT');
  }

  if (trimmed.includes(' ')) {
    return {
      isSentence: true,
      rate: '85%',
      breakTime: '80ms',
    };
  }

  const normalizedWord = trimmed.toLowerCase().replace(/[^a-z]+$/g, '');

  if (FRICATIVE_OR_AFFRICATE_ENDING_REGEX.test(normalizedWord)) {
    return {
      isSentence: false,
      rate: '85%',
      breakTime: '150ms',
    };
  }

  if (PLOSIVE_ENDING_REGEX.test(normalizedWord)) {
    return {
      isSentence: false,
      rate: '90%',
      breakTime: '120ms',
    };
  }

  return {
    isSentence: false,
    rate: '90%',
    breakTime: '80ms',
  };
}

/**
 * Builds the full SSML document for Google Cloud TTS v1beta1.
 * Single words automatically receive a trailing period unless already punctuated.
 */
export function buildEnglishGoogleSsml(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) {
    throw new ApiError('Text is required to build English Google SSML', 400, 'EMPTY_TTS_TEXT');
  }

  const params = getEnglishSsmlParams(trimmed);
  const escaped = escapeXml(trimmed);
  const content =
    params.isSentence || /[.!?]$/.test(trimmed) ? escaped : `${escaped}.`;

  return `<speak><break time="20ms"/><prosody rate="${params.rate}">${content}</prosody><break time="${params.breakTime}"/></speak>`;
}
