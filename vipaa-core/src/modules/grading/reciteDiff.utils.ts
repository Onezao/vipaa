/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import {
  applyFuzzyPinyin,
  getTokenPinyin,
  isAccentOnlyPinyinPair,
} from './pinyinNormalizer.utils.js';

export type ReciteLanguage = 'zh' | 'en';

export type DiffOpType = 'EQUAL' | 'REPLACE' | 'DELETE' | 'INSERT';

export type ReciteToleranceType =
  | 'HOMOPHONE'
  | 'FUZZY_PINYIN'
  | 'ENGLISH_HOMOPHONE'
  | 'CONTRACTION';

export interface DiffOp {
  type: DiffOpType;
  expected?: string;
  actual?: string;
  expectedIndex?: number;
  actualIndex?: number;
  expectedPinyin?: string;
  actualPinyin?: string;
  accentHint?: boolean;
  toleranceType?: ReciteToleranceType | null;
}

export interface AlignTokensResult {
  ops: DiffOp[];
  replaceCount: number;
  deleteCount: number;
  insertCount: number;
}

export interface ComputeReciteScoreParams {
  total: number;
  replaceCount: number;
  deleteCount: number;
  insertCount: number;
}

export interface EvaluateRecitationInput {
  referenceText: string;
  recognizedText: string;
  language: ReciteLanguage;
  passThreshold?: number;
  tokenNormalizer?: (token: string) => string;
  expectedNormalizer?: (token: string) => string;
  actualNormalizer?: (token: string) => string;
}

export interface EvaluateRecitationResult {
  score: number;
  passed: boolean;
  hasMistakes: boolean;
  ops: DiffOp[];
  replaceCount: number;
  deleteCount: number;
  insertCount: number;
  totalTokens: number;
  wrongItems: Array<Record<string, unknown>>;
}

const DEFAULT_PASS_THRESHOLD = 85;
const CJK_TOKEN_PATTERN = /[\u4e00-\u9fff]/;

function isCjkToken(token: string): boolean {
  return CJK_TOKEN_PATTERN.test(token);
}

function resolveToleranceType(
  language: ReciteLanguage,
  expectedToken: string | undefined,
  actualToken: string | undefined,
  expectedPinyin: string | undefined,
  actualPinyin: string | undefined,
): ReciteToleranceType | null {
  if (
    language !== 'zh' ||
    expectedToken === undefined ||
    actualToken === undefined ||
    expectedToken === actualToken ||
    !isCjkToken(expectedToken) ||
    !isCjkToken(actualToken) ||
    !expectedPinyin ||
    !actualPinyin
  ) {
    return null;
  }
  if (expectedPinyin === actualPinyin) {
    return 'HOMOPHONE';
  }
  const fuzzyExpected = applyFuzzyPinyin(expectedPinyin);
  const fuzzyActual = applyFuzzyPinyin(actualPinyin);
  if (fuzzyExpected.length > 0 && fuzzyExpected === fuzzyActual) {
    return 'FUZZY_PINYIN';
  }
  return null;
}

const ONES_WORDS = [
  'zero',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'eleven',
  'twelve',
  'thirteen',
  'fourteen',
  'fifteen',
  'sixteen',
  'seventeen',
  'eighteen',
  'nineteen',
] as const;

const TENS_WORDS = [
  '',
  '',
  'twenty',
  'thirty',
  'forty',
  'fifty',
  'sixty',
  'seventy',
  'eighty',
  'ninety',
] as const;

// Chinese numeral characters are encoded as unicode escapes to keep vipaa-core free of CJK literals.
const CHINESE_DIGITS = [
  '\u96f6',
  '\u4e00',
  '\u4e8c',
  '\u4e09',
  '\u56db',
  '\u4e94',
  '\u516d',
  '\u4e03',
  '\u516b',
  '\u4e5d',
] as const;

const CHINESE_ZERO = CHINESE_DIGITS[0];
const CHINESE_ONE = CHINESE_DIGITS[1];
const CHINESE_TEN = '\u5341';
const CHINESE_HUNDRED = '\u767e';
const CHINESE_THOUSAND = '\u5343';
const CHINESE_TEN_THOUSAND = '\u4e07';
const CHINESE_HUNDRED_MILLION = '\u4ebf';

const CHINESE_SECTION_UNITS = [
  CHINESE_THOUSAND,
  CHINESE_HUNDRED,
  CHINESE_TEN,
  '',
] as const;
const CHINESE_SECTION_DIVISORS = [1000, 100, 10, 1] as const;

const MAX_CHINESE_NUMERAL = 999_999_999_999;

function convertChineseSection(value: number, allowLeadingTenShorthand: boolean): string {
  const parts: string[] = [];
  let remaining = value;
  let zeroPending = false;

  for (let index = 0; index < CHINESE_SECTION_DIVISORS.length; index += 1) {
    const divisor = CHINESE_SECTION_DIVISORS[index];
    const digit = Math.floor(remaining / divisor) % 10;
    if (digit === 0) {
      if (parts.length > 0 && remaining % divisor > 0) {
        zeroPending = true;
      }
      continue;
    }
    if (zeroPending) {
      parts.push(CHINESE_ZERO);
      zeroPending = false;
    }
    // Collapse the leading one of 10-19 only when the section leads the whole
    // number or is immediately followed by wan/yi; trailing remainders keep it.
    const isLeadingTen =
      allowLeadingTenShorthand && index === 2 && parts.length === 0 && digit === 1;
    if (!isLeadingTen) {
      parts.push(CHINESE_DIGITS[digit]);
    }
    parts.push(CHINESE_SECTION_UNITS[index]);
    remaining %= divisor;
  }

  return parts.join('');
}

function convertChineseBelowHundredMillion(
  value: number,
  allowLeadingTenShorthand: boolean,
): string {
  if (value < 10_000) {
    return convertChineseSection(value, allowLeadingTenShorthand);
  }
  const high = Math.floor(value / 10_000);
  const low = value % 10_000;
  let result = `${convertChineseSection(high, true)}${CHINESE_TEN_THOUSAND}`;
  if (low > 0) {
    if (low < 1000) {
      result += CHINESE_ZERO;
    }
    result += convertChineseSection(low, false);
  }
  return result;
}

function isPowerOfTen(value: number): boolean {
  if (value < 10) {
    return false;
  }
  let remaining = value;
  while (remaining % 10 === 0) {
    remaining /= 10;
  }
  return remaining === 1;
}

interface ChineseNumeralOptions {
  omitLeadingOne?: boolean;
}

function convertIntegerToChineseWords(
  rawValue: string,
  options?: ChineseNumeralOptions,
): string {
  const trimmed = rawValue.trim();
  if (!/^\d+$/.test(trimmed)) {
    return rawValue;
  }
  const normalizedDigits = trimmed.replace(/^0+(?=\d)/, '');
  if (normalizedDigits.length > 12) {
    return rawValue;
  }
  const value = Number.parseInt(normalizedDigits, 10);
  if (!Number.isFinite(value) || value < 0 || value > MAX_CHINESE_NUMERAL) {
    return rawValue;
  }
  if (value === 0) {
    return CHINESE_ZERO;
  }

  let result: string;
  if (value >= 100_000_000) {
    const high = Math.floor(value / 100_000_000);
    const low = value % 100_000_000;
    result = `${convertChineseBelowHundredMillion(high, true)}${CHINESE_HUNDRED_MILLION}`;
    if (low > 0) {
      if (low < 10_000_000) {
        result += CHINESE_ZERO;
      }
      result += convertChineseBelowHundredMillion(low, false);
    }
  } else {
    result = convertChineseBelowHundredMillion(value, true);
  }

  if (
    options?.omitLeadingOne === true &&
    isPowerOfTen(value) &&
    result.startsWith(CHINESE_ONE) &&
    result.length > CHINESE_ONE.length
  ) {
    result = result.slice(CHINESE_ONE.length);
  }

  return result;
}

function convertIntegerToEnglishWords(rawValue: string): string {
  const num = Number.parseInt(rawValue, 10);
  if (!Number.isFinite(num) || num < 0 || num > 9999) {
    return rawValue;
  }
  if (num < 20) {
    return ONES_WORDS[num];
  }
  if (num < 100) {
    const tens = Math.floor(num / 10);
    const remainder = num % 10;
    return remainder === 0 ? TENS_WORDS[tens] : `${TENS_WORDS[tens]} ${ONES_WORDS[remainder]}`;
  }
  if (num < 1000) {
    const hundreds = Math.floor(num / 100);
    const remainder = num % 100;
    return remainder === 0
      ? `${ONES_WORDS[hundreds]} hundred`
      : `${ONES_WORDS[hundreds]} hundred ${convertIntegerToEnglishWords(String(remainder))}`;
  }
  const thousands = Math.floor(num / 1000);
  const remainder = num % 1000;
  return remainder === 0
    ? `${ONES_WORDS[thousands]} thousand`
    : `${ONES_WORDS[thousands]} thousand ${convertIntegerToEnglishWords(String(remainder))}`;
}

export function normalizeReciteText(text: string, language: ReciteLanguage): string {
  const withoutPunctuation = text.replace(/[\p{P}\p{S}]+/gu, ' ');
  const collapsed = withoutPunctuation.replace(/\s+/g, ' ').trim();
  if (!collapsed) {
    return '';
  }

  if (language === 'en') {
    const lowercased = collapsed.toLowerCase();
    return lowercased
      .replace(/\b\d+\b/g, (match) => convertIntegerToEnglishWords(match))
      .replace(/\s+/g, ' ')
      .trim();
  }

  return collapsed
    .replace(/\d+/g, (match: string, offset: number, source: string) => {
      const nextChar = source.charAt(offset + match.length);
      const followedByNonWhitespace = nextChar.length > 0 && !/\s/.test(nextChar);
      return convertIntegerToChineseWords(match, {
        omitLeadingOne: followedByNonWhitespace,
      });
    })
    .replace(/\s+/g, ' ')
    .trim();
}

export function tokenizeReciteText(normalizedText: string, language: ReciteLanguage): string[] {
  const trimmed = normalizedText.trim();
  if (!trimmed) {
    return [];
  }
  if (language === 'en') {
    return trimmed.split(/\s+/).filter((token) => token.length > 0);
  }
  return Array.from(trimmed.replace(/\s+/g, ''));
}

export function computeReciteScore(params: ComputeReciteScoreParams): number {
  const { total, replaceCount, deleteCount, insertCount } = params;
  if (total <= 0) {
    return 0;
  }
  const rawScore = Math.round((1 - (replaceCount + deleteCount + 0.5 * insertCount) / total) * 100);
  return Math.max(0, Math.min(100, rawScore));
}

export function alignTokens(
  referenceTokens: string[],
  recognizedTokens: string[],
): AlignTokensResult {
  const m = referenceTokens.length;
  const n = recognizedTokens.length;

  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = 1; i <= m; i += 1) {
    dp[i][0] = i;
  }
  for (let j = 1; j <= n; j += 1) {
    dp[0][j] = j;
  }

  for (let i = 1; i <= m; i += 1) {
    for (let j = 1; j <= n; j += 1) {
      if (referenceTokens[i - 1] === recognizedTokens[j - 1]) {
        dp[i][j] = dp[i - 1][j - 1];
      } else {
        const replaceCost = dp[i - 1][j - 1] + 1;
        const deleteCost = dp[i - 1][j] + 1;
        const insertCost = dp[i][j - 1] + 1;
        dp[i][j] = Math.min(replaceCost, deleteCost, insertCost);
      }
    }
  }

  const reversedOps: DiffOp[] = [];
  let i = m;
  let j = n;

  while (i > 0 || j > 0) {
    if (
      i > 0 &&
      j > 0 &&
      referenceTokens[i - 1] === recognizedTokens[j - 1] &&
      dp[i][j] === dp[i - 1][j - 1]
    ) {
      reversedOps.push({
        type: 'EQUAL',
        expected: referenceTokens[i - 1],
        actual: recognizedTokens[j - 1],
        expectedIndex: i - 1,
        actualIndex: j - 1,
      });
      i -= 1;
      j -= 1;
      continue;
    }

    if (i > 0 && j > 0 && dp[i][j] === dp[i - 1][j - 1] + 1) {
      reversedOps.push({
        type: 'REPLACE',
        expected: referenceTokens[i - 1],
        actual: recognizedTokens[j - 1],
        expectedIndex: i - 1,
        actualIndex: j - 1,
      });
      i -= 1;
      j -= 1;
      continue;
    }

    if (i > 0 && dp[i][j] === dp[i - 1][j] + 1) {
      reversedOps.push({
        type: 'DELETE',
        expected: referenceTokens[i - 1],
        expectedIndex: i - 1,
      });
      i -= 1;
      continue;
    }

    reversedOps.push({
      type: 'INSERT',
      actual: recognizedTokens[j - 1],
      actualIndex: j - 1,
    });
    j -= 1;
  }

  const ops = reversedOps.reverse();
  let replaceCount = 0;
  let deleteCount = 0;
  let insertCount = 0;

  for (const op of ops) {
    if (op.type === 'REPLACE') {
      replaceCount += 1;
    } else if (op.type === 'DELETE') {
      deleteCount += 1;
    } else if (op.type === 'INSERT') {
      insertCount += 1;
    }
  }

  return { ops, replaceCount, deleteCount, insertCount };
}

export function evaluateRecitation(input: EvaluateRecitationInput): EvaluateRecitationResult {
  const passThreshold = input.passThreshold ?? DEFAULT_PASS_THRESHOLD;
  const normalizedRef = normalizeReciteText(input.referenceText, input.language);
  const normalizedRec = normalizeReciteText(input.recognizedText, input.language);

  const referenceTokens = tokenizeReciteText(normalizedRef, input.language);
  const recognizedTokens = tokenizeReciteText(normalizedRec, input.language);

  const refNormalizer = input.expectedNormalizer ?? input.tokenNormalizer;
  const recNormalizer = input.actualNormalizer ?? input.tokenNormalizer;
  const refAlignTokens = refNormalizer
    ? referenceTokens.map((token) => refNormalizer(token))
    : referenceTokens;
  const recAlignTokens = recNormalizer
    ? recognizedTokens.map((token) => recNormalizer(token))
    : recognizedTokens;

  const referencePinyins = referenceTokens.map((token) => getTokenPinyin(token));
  const recognizedPinyins = recognizedTokens.map((token) => getTokenPinyin(token));

  const alignment = alignTokens(refAlignTokens, recAlignTokens);
  const ops: DiffOp[] = alignment.ops.map((op) => {
    const expectedToken =
      op.expectedIndex !== undefined ? referenceTokens[op.expectedIndex] : undefined;
    const actualToken =
      op.actualIndex !== undefined ? recognizedTokens[op.actualIndex] : undefined;
    const expectedPinyin =
      op.expectedIndex !== undefined ? referencePinyins[op.expectedIndex] : undefined;
    const actualPinyin =
      op.actualIndex !== undefined ? recognizedPinyins[op.actualIndex] : undefined;
    const toleranceType =
      op.type === 'EQUAL'
        ? resolveToleranceType(
            input.language,
            expectedToken,
            actualToken,
            expectedPinyin,
            actualPinyin,
          )
        : null;
    const accentHint =
      input.language === 'zh' &&
      expectedToken !== undefined &&
      actualToken !== undefined &&
      isCjkToken(expectedToken) &&
      isCjkToken(actualToken) &&
      expectedPinyin !== undefined &&
      actualPinyin !== undefined &&
      isAccentOnlyPinyinPair(expectedPinyin, actualPinyin);

    return {
      ...op,
      expected: expectedToken,
      actual: actualToken,
      ...(expectedPinyin !== undefined ? { expectedPinyin } : {}),
      ...(actualPinyin !== undefined ? { actualPinyin } : {}),
      accentHint,
      toleranceType,
    };
  });

  const totalTokens = referenceTokens.length;
  const score = computeReciteScore({
    total: totalTokens,
    replaceCount: alignment.replaceCount,
    deleteCount: alignment.deleteCount,
    insertCount: alignment.insertCount,
  });
  const hasMistakes =
    alignment.replaceCount > 0 || alignment.deleteCount > 0 || alignment.insertCount > 0;
  const passed = totalTokens > 0 && score >= passThreshold;
  const wrongItems = ops
    .filter((op) => op.type !== 'EQUAL')
    .map((op) => ({
      type: op.type,
      ...(op.expected !== undefined ? { expected: op.expected } : {}),
      ...(op.actual !== undefined ? { actual: op.actual } : {}),
      ...(op.expectedIndex !== undefined ? { expectedIndex: op.expectedIndex } : {}),
      ...(op.actualIndex !== undefined ? { actualIndex: op.actualIndex } : {}),
    }));

  return {
    score,
    passed,
    hasMistakes,
    ops,
    replaceCount: alignment.replaceCount,
    deleteCount: alignment.deleteCount,
    insertCount: alignment.insertCount,
    totalTokens,
    wrongItems,
  };
}
