/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { MediaHubTtsService } from '../services/MediaHubTtsService.js';
import type { VoiceRoutingService } from '../services/VoiceRoutingService.js';
import type {
  ClientAppRow,
  GetTtsJobResponse,
  MatchBatchItemInput,
  MatchBatchResponse,
  SubmitTtsJobRequest,
  SubmitTtsJobResponse,
  VoiceCatalogItem,
} from '../types/index.js';

export interface TtsHubControllerDeps {
  voiceRoutingService: Pick<VoiceRoutingService, 'listPublicVoices'>;
  mediaHubTtsService: Pick<
    MediaHubTtsService,
    'matchBatch' | 'submitTtsJob' | 'getJobStatus' | 'executeAsyncTtsJob'
  >;
}

export interface ListVoicesResponse {
  voices: VoiceCatalogItem[];
}

export interface SubmitJobControllerResult {
  statusCode: 200 | 202;
  body: SubmitTtsJobResponse;
}

export interface ExecuteInternalTtsTaskInput {
  jobId: string;
  text?: string;
}

export interface ExecuteInternalTtsTaskResponse {
  ok: boolean;
  job_id: string;
  status: 'SUCCEEDED' | 'CACHE_HIT' | 'FAILED' | 'ALREADY_FINALIZED';
  asset_id?: string;
  audio_url?: string;
  error_code?: string;
  callback_delivered?: boolean;
}

export class TtsHubController {
  private readonly voiceRoutingService: TtsHubControllerDeps['voiceRoutingService'];
  private readonly mediaHubTtsService: TtsHubControllerDeps['mediaHubTtsService'];

  constructor(deps: TtsHubControllerDeps) {
    this.voiceRoutingService = deps.voiceRoutingService;
    this.mediaHubTtsService = deps.mediaHubTtsService;
  }

  async listVoices(query: { locale?: string }): Promise<ListVoicesResponse> {
    const voices = await this.voiceRoutingService.listPublicVoices(
      query.locale,
    );
    return { voices };
  }

  async matchBatch(
    app: ClientAppRow,
    body: { items: MatchBatchItemInput[] },
  ): Promise<MatchBatchResponse> {
    return this.mediaHubTtsService.matchBatch(app, body.items);
  }

  async submitJob(
    app: ClientAppRow,
    body: SubmitTtsJobRequest,
  ): Promise<SubmitJobControllerResult> {
    const result = await this.mediaHubTtsService.submitTtsJob(app, body);
    return {
      statusCode: result.status === 'CACHE_HIT' ? 200 : 202,
      body: result,
    };
  }

  async getJobStatus(
    app: ClientAppRow,
    jobId: string,
  ): Promise<GetTtsJobResponse> {
    return this.mediaHubTtsService.getJobStatus(app, jobId);
  }

  /**
   * Executes an async TTS task dispatched by TaskRelay.
   * All terminal states (including FAILED and ALREADY_FINALIZED) map to HTTP 200
   * at the route layer to terminate silent TaskRelay retries.
   */
  async executeInternalTtsTask(
    input: ExecuteInternalTtsTaskInput,
  ): Promise<ExecuteInternalTtsTaskResponse> {
    const result = await this.mediaHubTtsService.executeAsyncTtsJob(
      input.jobId,
      input.text,
    );

    return {
      ok: result.status !== 'FAILED',
      job_id: result.jobId,
      status: result.status,
      ...(result.assetId !== undefined ? { asset_id: result.assetId } : {}),
      ...(result.audioUrl !== undefined ? { audio_url: result.audioUrl } : {}),
      ...(result.errorCode !== undefined
        ? { error_code: result.errorCode }
        : {}),
      ...(result.callbackDelivered !== undefined
        ? { callback_delivered: result.callbackDelivered }
        : {}),
    };
  }
}
