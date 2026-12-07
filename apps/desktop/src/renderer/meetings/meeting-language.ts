import { LANGUAGE_NAMES, LANGUAGE_ORDER, primaryLanguage, type DictationLanguage, type LanguageSelection } from '../../shared/dictation-languages';
import type { MeetingLanguageNote, MeetingSummary } from '../../shared/meetings';
import { MODEL_SECTION, type NavTarget } from '../navigation';
import type { MeetingRemedy } from './meeting-remedies';

export const AUTO_LANGUAGE_LABEL = 'Automaticky';

const CHOOSE_MODEL: MeetingRemedy = Object.freeze({ id: 'choose-model', label: 'Zvoliť model', target: MODEL_SECTION });

const LANGUAGES_SETTING: NavTarget = Object.freeze({ page: 'settings', setting: 'languages' });

const DOWNLOAD_LANGUAGE_PACK: MeetingRemedy = Object.freeze({ id: 'download-language-pack', label: 'Stiahnuť jazykový balík', target: LANGUAGES_SETTING });

const NOTE_REMEDIES: Readonly<Record<MeetingLanguageNote, readonly MeetingRemedy[]>> = Object.freeze({
  'pack-missing': [DOWNLOAD_LANGUAGE_PACK, CHOOSE_MODEL],
  'language-required': [CHOOSE_MODEL],
});

export function meetingLanguageOrder(selection: LanguageSelection): DictationLanguage[] {
  return [...selection.selected, ...LANGUAGE_ORDER.filter((language) => !selection.selected.includes(language))];
}

export function defaultMeetingLanguage(selection: LanguageSelection): DictationLanguage | null {
  return selection.mode === 'selected' ? primaryLanguage(selection) : null;
}

export function languageLabel(language: DictationLanguage | null): string {
  return language === null ? AUTO_LANGUAGE_LABEL : LANGUAGE_NAMES[language];
}

export function transcriptionLabel({ transcription }: MeetingSummary): string | null {
  return transcription === null ? null : `${languageLabel(transcription.language)} · ${transcription.model}`;
}

export function retranscribeLabel({ language, transcription }: MeetingSummary): string {
  if (language === (transcription?.language ?? null)) return 'Prepísať znova';
  if (language === null) return 'Prepísať znova s automatickým jazykom';
  return `Prepísať znova v ${LANGUAGE_NAMES[language].toLowerCase().replace(/a$/, 'e')}`;
}

export function languageNote({ transcription }: MeetingSummary): { message: string; remedies: readonly MeetingRemedy[] } | null {
  if (transcription === null || transcription.note === null) return null;
  const message =
    transcription.note === 'pack-missing'
      ? 'Na prepis vo zvolenom jazyku chýba jazykový balík, preto sa stretnutie prepísalo bez neho. Stiahnite balík pri jazykoch diktovania alebo zvoľte iný model a stretnutie prepíšte znova.'
      : `Model ${transcription.model} potrebuje jazyk a s možnosťou ${AUTO_LANGUAGE_LABEL} prepisuje nespoľahlivo. Vyberte jazyk stretnutia a prepíšte ho znova, alebo zvoľte iný model.`;
  return { message, remedies: NOTE_REMEDIES[transcription.note] };
}
