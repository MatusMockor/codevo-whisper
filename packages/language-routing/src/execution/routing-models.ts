import type { SupportedLanguage } from '../languages';
import type { ConditionedTranscriber, VerbatimTranscriber } from '../ports';
import type { Route, RoutedTranscript } from '../route';

export type ParallelOutcome = { conditioned: PromiseSettledResult<string>; verbatim: PromiseSettledResult<string> };

export class RoutingModels {
  constructor(
    private readonly conditionedModel: ConditionedTranscriber,
    private readonly verbatimModel: VerbatimTranscriber,
  ) {}

  verbatimText(pcm: Uint8Array, signal: AbortSignal, vocabulary?: readonly string[]): Promise<string> {
    return this.verbatimModel.transcribe({ pcm, language: 'auto', ...(vocabulary === undefined ? {} : { vocabulary }), signal });
  }

  async verbatim(pcm: Uint8Array, route: Route, signal: AbortSignal, vocabulary?: readonly string[], inFlight?: Promise<string>): Promise<RoutedTranscript> {
    const text = await (inFlight ?? this.verbatimText(pcm, signal, vocabulary));
    return { text, language: null, route };
  }

  async conditioned(pcm: Uint8Array, language: SupportedLanguage, route: Route, signal: AbortSignal, vocabulary?: readonly string[]): Promise<RoutedTranscript> {
    const text = await this.conditionedModel.transcribe({ pcm, language, ...(vocabulary === undefined ? {} : { vocabulary }), signal });
    return { text, language, route };
  }

  verbatimFallback(pcm: Uint8Array, signal: AbortSignal, conditionedError: unknown, vocabulary?: readonly string[]): Promise<RoutedTranscript> {
    return this.verbatim(pcm, 'verbatim-fallback', signal, vocabulary).catch((error: unknown) => {
      throw signal.aborted ? error : conditionedError;
    });
  }

  async both(pcm: Uint8Array, language: SupportedLanguage, signal: AbortSignal, vocabulary?: readonly string[], inFlightVerbatim?: Promise<string>): Promise<ParallelOutcome> {
    const [conditioned, verbatim] = await Promise.allSettled([
      this.conditionedModel.transcribe({ pcm, language, ...(vocabulary === undefined ? {} : { vocabulary }), signal }),
      inFlightVerbatim ?? this.verbatimText(pcm, signal, vocabulary),
    ]);
    return { conditioned, verbatim };
  }
}
