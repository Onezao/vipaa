/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

export {
  createMapSecretResolver,
  defaultHttpFetcher,
  type AudioStorageUploader,
  type AudioStorageUploadInput,
  type AudioStorageUploadResult,
  type HttpFetcher,
  type HttpRequestInit,
  type HttpResponseLike,
  type MediaTaskEnqueuer,
  type MediaTaskEnqueueInput,
  type MediaTaskEnqueueResult,
  type SecretResolver,
  type TtsProviderAdapter,
  type TtsProviderSynthesisInput,
  type TtsProviderSynthesisOutput,
} from './types.js';
export {
  DashScopeTtsAdapter,
  DEFAULT_DASHSCOPE_TTS_FORMAT,
  DEFAULT_DASHSCOPE_TTS_MODEL,
  DEFAULT_DASHSCOPE_TTS_SAMPLE_RATE,
  DEFAULT_DASHSCOPE_TTS_VOICE,
  DEFAULT_DASHSCOPE_TTS_WS_URL,
  splitTextIntoTtsChunks,
  type DashScopeTtsAdapterOptions,
  type WebSocketFactory,
  type WebSocketLike,
} from './dashscopeTts.adapter.js';
export {
  DEFAULT_GOOGLE_FEN_PER_1K_CHARS,
  DEFAULT_GOOGLE_OAUTH_TOKEN_URL,
  DEFAULT_GOOGLE_TTS_SAMPLE_RATE,
  DEFAULT_GOOGLE_TTS_SCOPE,
  DEFAULT_GOOGLE_TTS_SYNTHESIZE_URL,
  GoogleTtsAdapter,
  type GoogleServiceAccountCredentials,
  type GoogleTtsAdapterOptions,
} from './googleTts.adapter.js';
export {
  DEFAULT_AUDIO_CACHE_CONTROL,
  DEFAULT_AUDIO_CONTENT_TYPE,
  S3AudioStorageUploader,
  type S3AudioStorageUploaderOptions,
  type S3ClientLike,
} from './s3Uploader.adapter.js';
export {
  DEFAULT_MEDIA_HUB_QUEUE_NAME,
  INTERNAL_TTS_TASK_PATH,
  TaskRelayMediaEnqueuer,
  type TaskRelayClientLike,
  type TaskRelayMediaEnqueuerOptions,
} from './taskRelay.adapter.js';
