/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

export {
  CapabilityRegistry,
  type CapabilityEvaluationContext,
  type CapabilityEvaluationMediaItem,
  type CapabilityHandler,
  type StandardGradedResult,
  type StandardGradingResult,
  type UnreadableBlurryResult,
} from './CapabilityRegistry.js';
export {
  alignTokens,
  computeReciteScore,
  evaluateRecitation,
  normalizeReciteText,
  tokenizeReciteText,
  type DiffOp,
  type DiffOpType,
  type EvaluateRecitationInput,
  type EvaluateRecitationResult,
  type ReciteLanguage,
  type ReciteToleranceType,
} from './reciteDiff.utils.js';
export {
  inspectAudioContainer,
  detectAudioContainerFormat,
  parseAudioContainerDurationSec,
  type AudioContainerFormat,
  type AudioContainerInfo,
} from './audioContainer.utils.js';
export {
  VoiceReciteCapabilityHandler,
  type AsrGateway,
  type AsrTranscriptionRequest,
  type AsrTranscriptionResponse,
  type VoiceReciteCapabilityHandlerOptions,
  type VoiceRecitePrompt,
  type VoiceRecitePromptBuilder,
  type VoiceRecitePromptInput,
  type VoiceTranscriptionGateway,
  type VoiceTranscriptionRequest,
  type VoiceTranscriptionResponse,
} from './VoiceReciteCapabilityHandler.js';
export {
  ANTI_PROMPT_INJECTION_SYSTEM_PROMPT,
  VisionBlanksCapabilityHandler,
  VisionDictationCapabilityHandler,
  recomputeVisionScore,
  type VisionCapabilityHandlerOptions,
  type VisionHandwritingAssessment,
  type VisionHandwritingGrade,
  type VisionMode,
  type VisionModelGateway,
  type VisionModelItem,
  type VisionModelRequest,
  type VisionModelResponse,
  type VisionScoreSummary,
} from './VisionGradingCapabilityHandler.js';
export { GradingOrchestratorService } from './GradingOrchestratorService.js';
export {
  applyFuzzyPinyin,
  createPinyinTokenNormalizer,
  getTokenPinyin,
  isAccentOnlyPinyinPair,
  type PinyinTokenNormalizerOptions,
} from './pinyinNormalizer.utils.js';
export {
  DEFAULT_DASHSCOPE_ASR_MODEL,
  DEFAULT_DASHSCOPE_BASE_URL,
  DashScopeAsrGateway,
  type DashScopeAsrGatewayOptions,
} from './dashscopeAsr.adapter.js';
export {
  DEFAULT_DASHSCOPE_UNDERSTANDING_MODEL,
  DashScopeUnderstandingGateway,
  type DashScopeUnderstandingGatewayOptions,
} from './dashscopeUnderstanding.adapter.js';
export {
  DEFAULT_DASHSCOPE_VLM_MODEL,
  DashScopeVisionGateway,
  type DashScopeVisionGatewayOptions,
} from './dashscopeVision.adapter.js';
