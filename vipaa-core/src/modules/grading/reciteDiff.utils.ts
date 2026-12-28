/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

export type ReciteLanguage = 'zh' | 'en';

export type DiffOpType = 'EQUAL' | 'REPLACE' | 'DELETE' | 'INSERT';

export interface DiffOp {
  type: DiffOpType;
  expected?: string;
  actual?: string;
  expectedIndex?: number;
  actualIndex?: number;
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
    .replace(/\d+/g, (match) => convertIntegerToEnglishWords(match))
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

  const refAlignTokens = input.tokenNormalizer
    ? referenceTokens.map((token) => input.tokenNormalizer!(token))
    : referenceTokens;
  const recAlignTokens = input.tokenNormalizer
    ? recognizedTokens.map((token) => input.tokenNormalizer!(token))
    : recognizedTokens;

  const alignment = alignTokens(refAlignTokens, recAlignTokens);
  const ops: DiffOp[] = alignment.ops.map((op) => ({
    ...op,
    expected: op.expectedIndex !== undefined ? referenceTokens[op.expectedIndex] : undefined,
    actual: op.actualIndex !== undefined ? recognizedTokens[op.actualIndex] : undefined,
  }));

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
