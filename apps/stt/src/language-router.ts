import {
  RoutedTranscriber,
  SUPPORTED_LANGUAGES,
  type ConditionedRequest,
  type RoutedRequest,
  type RoutedTranscript,
  type SupportedLanguage,
  type VerbatimRequest,
} from '@codevo-whisper/language-routing';
import type { LanguageIdRunner } from './language-id-runner';
import type { Transcriber } from './transcriber';

export interface LanguageRouter {
  languages(): readonly SupportedLanguage[];
  transcribe(request: RoutedRequest, vocabulary: readonly string[]): Promise<RoutedTranscript>;
}

export type RoutingWorkers = { identifier: LanguageIdRunner; conditioned: Transcriber; verbatim: Transcriber };

export class UnavailableLanguageRouter implements LanguageRouter {
  languages(): readonly SupportedLanguage[] {
    return [];
  }

  transcribe(): Promise<RoutedTranscript> {
    return Promise.reject(new Error('language routing is unavailable'));
  }
}

export class ModelLanguageRouter implements LanguageRouter {
  private warmedUp = false;
  private readonly routed: RoutedTranscriber;

  constructor(private readonly workers: RoutingWorkers) {
    const { identifier, conditioned, verbatim } = workers;
    this.routed = new RoutedTranscriber({
      identifier,
      conditioned: { transcribe: (request: ConditionedRequest) => conditioned.transcribe({ ...request, vocabulary: request.vocabulary ?? [] }) },
      verbatim: { transcribe: (request: VerbatimRequest) => verbatim.transcribe({ ...request, vocabulary: request.vocabulary ?? [] }) },
    });
  }

  languages(): readonly SupportedLanguage[] {
    const { identifier, conditioned, verbatim } = this.workers;
    this.warmedUp ||= [verbatim, conditioned, identifier].every((worker) => worker.ready());
    if (!this.warmedUp) {
      return [];
    }
    return SUPPORTED_LANGUAGES;
  }

  transcribe(request: RoutedRequest, vocabulary: readonly string[]): Promise<RoutedTranscript> {
    return this.routed.transcribe({ ...request, vocabulary });
  }
}
