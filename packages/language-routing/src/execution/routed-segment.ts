import type { LanguageSelection } from '../language-selection';
import type { SupportedLanguage } from '../languages';
import type { RoutedTranscript } from '../route';

export type RoutedSegment = {
  pcm: Uint8Array;
  selection: LanguageSelection;
  language: SupportedLanguage;
  signal: AbortSignal;
  vocabulary?: readonly string[];
  verbatim?: Promise<string>;
};

export interface DecisionExecutor {
  unsure(segment: RoutedSegment): Promise<RoutedTranscript>;
  confident(segment: RoutedSegment): Promise<RoutedTranscript>;
}
