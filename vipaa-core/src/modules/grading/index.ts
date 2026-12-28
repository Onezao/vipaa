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
  type EvaluateRecitationResult,
} from './reciteDiff.utils.js';
export {
  VoiceReciteCapabilityHandler,
  type AsrGateway,
  type AsrTranscriptionRequest,
  type AsrTranscriptionResponse,
  type VoiceReciteCapabilityHandlerOptions,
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
