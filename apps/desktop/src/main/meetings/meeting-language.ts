import { languagesOf, type DictationLanguage } from '../../shared/dictation-languages';
import type { MeetingLanguageNote } from '../../shared/meetings';
import type { LanguageHint } from '../../shared/models';
import { localLanguagePlan } from '../engines/local-language';

export type MeetingModel = { path: string; name: string };

export type MeetingRun = { model: MeetingModel; language: DictationLanguage | null; note: MeetingLanguageNote | null };

export function meetingRun(language: DictationLanguage | null, hint: LanguageHint | null, active: MeetingModel, conditioned: MeetingModel | null): MeetingRun {
  const plan = localLanguagePlan(languagesOf(language === null ? [] : [language]), hint, conditioned !== null);
  if (plan.kind === 'routed') {
    return { model: conditioned ?? active, language, note: null };
  }
  if (plan.kind === 'direct') {
    return { model: active, language: plan.hint === 'auto' ? null : language, note: null };
  }
  if (plan.reason === 'languages-pack-missing') {
    return { model: active, language: hint === 'optional' ? language : null, note: 'pack-missing' };
  }
  return { model: active, language: null, note: 'language-required' };
}
