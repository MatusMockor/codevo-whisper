import { LanguageScores } from './language-scores';
import type { LanguageSelection } from './language-selection';
import { SUPPORTED_LANGUAGES, type SupportedLanguage } from './languages';
import { ConfidentRoutePolicy } from './policy/confident-route-policy';
import type { LanguageIdentifier } from './ports';
import { segmentMs } from './segment-duration';

const policy = new ConfidentRoutePolicy();

// A model that accepts a language hint must never fall back to unrestricted detection.
export async function selectedLanguage(selection: LanguageSelection, identifier: LanguageIdentifier | null, pcm: Uint8Array, signal: AbortSignal): Promise<SupportedLanguage> {
  signal.throwIfAborted();
  const primary = selection.primary();
  if (selection.size === 1 || identifier === null || policy.screen(selection, segmentMs(pcm)).kind !== 'identify') {
    return primary;
  }
  // Score outside languages too so a strong foreign result cannot look confident after normalisation.
  const rows = await identifier.identify({ pcm, allowed: SUPPORTED_LANGUAGES, signal }).catch(() => null);
  signal.throwIfAborted();
  if (rows === null) return primary;
  const decision = policy.decide(selection, LanguageScores.from(rows));
  return decision.kind === 'confident' ? decision.language : primary;
}
