import type { LanguageSelection } from '../language-selection';
import type { SupportedLanguage } from '../languages';
import { ALPHABETS } from './alphabets';

const LETTER = /[\p{L}\p{M}]/u;

export class OrthographyCheck {
  private readonly singleSets = new Map<SupportedLanguage, ReadonlySet<string>>();
  private readonly mergedSets = new Map<string, ReadonlySet<string>>();

  constructor(private readonly alphabets: Readonly<Record<SupportedLanguage, string>> = ALPHABETS) {
    for (const [code, chars] of Object.entries(alphabets) as Array<[SupportedLanguage, string]>) {
      this.singleSets.set(code, new Set(chars));
    }
  }

  isConsistent(text: string, selection: LanguageSelection): boolean {
    const allowed = this.allowedFor(selection);
    for (const char of text.toLowerCase().normalize('NFC')) {
      if (!allowed.has(char) && LETTER.test(char)) {
        return false;
      }
    }
    return true;
  }

  private allowedFor(selection: LanguageSelection): ReadonlySet<string> {
    if (selection.codes.length === 1) {
      const code = selection.codes[0]!;
      return this.singleSets.get(code) ?? new Set(this.alphabets[code]);
    }
    const key = selection.codes.join(',');
    const cached = this.mergedSets.get(key);
    if (cached !== undefined) {
      return cached;
    }
    const merged = new Set<string>();
    for (const code of selection.codes) {
      const source = this.singleSets.get(code) ?? this.alphabets[code];
      for (const ch of source) {
        merged.add(ch);
      }
    }
    if (this.mergedSets.size < 128) {
      this.mergedSets.set(key, merged);
    }
    return merged;
  }
}
