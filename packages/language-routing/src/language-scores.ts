import type { LanguageSelection } from './language-selection';
import { SUPPORTED_LANGUAGES, type LanguageScore, type SupportedLanguage } from './languages';

function renormalised(rows: readonly LanguageScore[], order: readonly SupportedLanguage[]): LanguageScore[] {
  const byCode = new Map<SupportedLanguage, number>();
  for (const row of rows) {
    if (!byCode.has(row.code)) {
      byCode.set(row.code, Number.isFinite(row.p) && row.p > 0 ? row.p : 0);
    }
  }
  let mass = 0;
  const raw: LanguageScore[] = new Array<LanguageScore>(order.length);
  for (let index = 0; index < order.length; index += 1) {
    const code = order[index]!;
    const p = byCode.get(code) ?? 0;
    mass += p;
    raw[index] = { code, p };
  }
  if (mass === 0) {
    const uniform = 1 / raw.length;
    return raw.map((row) => ({ code: row.code, p: uniform }));
  }
  return raw.map((row) => ({ code: row.code, p: row.p / mass }));
}

export class LanguageScores {
  private constructor(readonly rows: readonly LanguageScore[]) {}

  static from(rows: readonly LanguageScore[]): LanguageScores {
    return new LanguageScores(renormalised(rows, SUPPORTED_LANGUAGES));
  }

  restrictedTo(selection: LanguageSelection): LanguageScores {
    return new LanguageScores(renormalised(this.rows, selection.codes));
  }

  top(): LanguageScore {
    return this.rows.reduce((best, row) => (row.p > best.p ? row : best));
  }

  foreignWinner(selection: LanguageSelection, threshold: number): LanguageScore | null {
    const winner = this.top();
    if (selection.has(winner.code) || winner.p < threshold) {
      return null;
    }
    return winner;
  }
}
