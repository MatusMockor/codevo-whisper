import { isDictationLanguage, LANGUAGE_NAMES, type DictationLanguage, type LanguageSelection } from '../../shared/dictation-languages';
import { AUTO_LANGUAGE_LABEL, meetingLanguageOrder } from './meeting-language';

type LanguageSelectProps = { value: DictationLanguage | null; dictation: LanguageSelection; disabled: boolean; onChange: (language: DictationLanguage | null) => void };

export function LanguageSelect({ value, dictation, disabled, onChange }: LanguageSelectProps) {
  return (
    <select className="select" aria-label="Jazyk stretnutia" value={value ?? ''} disabled={disabled} onChange={(event) => onChange(isDictationLanguage(event.target.value) ? event.target.value : null)}>
      <option value="">{AUTO_LANGUAGE_LABEL}</option>
      {meetingLanguageOrder(dictation).map((language) => (
        <option key={language} value={language}>
          {LANGUAGE_NAMES[language]}
        </option>
      ))}
    </select>
  );
}
