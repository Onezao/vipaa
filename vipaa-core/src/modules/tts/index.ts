/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

export {
  DEFAULT_TTS_PROVIDER_MODEL,
  TTS_VOICE_CATALOG,
  getDefaultVoice,
  listEnabledVoices,
  resolveVoice,
  type TtsVoiceCatalogEntry,
} from './voiceCatalog.js';

export {
  buildSharedTtsAudioKey,
  computeTtsContentHash,
  normalizeTtsStatus,
  normalizeTtsText,
} from './ttsHash.utils.js';

export {
  SharedTtsService,
  TTS_JOB_LEASE_MS,
  TTS_MAX_TEXT_LENGTH,
  TTS_OBJECT_HOURLY_MANUAL_LIMIT,
  TTS_OBJECT_RATE_WINDOW_MS,
  TTS_PLAYBACK_URL_EXPIRES_IN_SEC,
  type AutoMatchTtsItemInput,
  type CompleteSynthesisJobInput,
  type FailSynthesisJobInput,
  type ManualSynthesisResult,
  type MatchedTtsAsset,
  type ReclaimExpiredJobResult,
  type RequestManualSynthesisInput,
  type SharedTtsServiceDeps,
  type TtsEnqueuePayload,
  type TtsJobCompletionHook,
  type TtsJobEnqueuer,
  type TtsJobFailedContext,
  type TtsJobSucceededContext,
} from './SharedTtsService.js';
