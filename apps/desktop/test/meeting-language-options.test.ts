import { expect, it } from 'vitest';
import { defaultMeetingLanguage, languageNote, meetingLanguageOrder, retranscribeLabel, transcriptionLabel } from '../src/renderer/meetings/meeting-language';
import { AUTO_LANGUAGES, LANGUAGE_NAMES, LANGUAGE_ORDER } from '../src/shared/dictation-languages';
import type { MeetingSummary } from '../src/shared/meetings';

const MEETING: MeetingSummary = { id: '20261107-090503-abcdef', title: 'Stretnutie', startedAt: 1, durationMs: 110_000, phase: { kind: 'ready' }, systemAudio: 'recording', systemAudioNote: null, notesPending: false, notesError: null, language: null, transcription: null, speakerNames: {} };

it('offers the dictation languages first, then every other language once', () => {
  const order = meetingLanguageOrder({ mode: 'selected', selected: ['de', 'sk'] });

  expect(order.slice(0, 3)).toEqual(['de', 'sk', 'cs']);
  expect([...order].sort()).toEqual([...LANGUAGE_ORDER].sort());
  expect(meetingLanguageOrder(AUTO_LANGUAGES)).toEqual(LANGUAGE_ORDER);
});

it('preselects the primary dictation language, or automatic when dictation detects the language', () => {
  expect(defaultMeetingLanguage({ mode: 'selected', selected: ['cs', 'sk'] })).toBe('cs');
  expect(defaultMeetingLanguage({ mode: 'auto', selected: ['cs'] })).toBeNull();
  expect(defaultMeetingLanguage(AUTO_LANGUAGES)).toBeNull();
});

it('shows the language and the model the transcript was made with, and nothing for an older meeting', () => {
  expect(transcriptionLabel(MEETING)).toBeNull();
  expect(transcriptionLabel({ ...MEETING, transcription: { language: 'sk', model: 'Canary 1B v2', note: null } })).toBe('Slovenčina · Canary 1B v2');
  expect(transcriptionLabel({ ...MEETING, transcription: { language: null, model: 'Parakeet Ultra', note: null } })).toBe('Automaticky · Parakeet Ultra');
});

it('offers a new transcription in the chosen language only when it differs from the transcript', () => {
  const slovak = { language: 'sk', model: 'Canary 1B v2', note: null } as const;

  expect(retranscribeLabel(MEETING)).toBe('Prepísať znova');
  expect(retranscribeLabel({ ...MEETING, language: 'sk', transcription: slovak })).toBe('Prepísať znova');
  expect(retranscribeLabel({ ...MEETING, language: 'sk' })).toBe('Prepísať znova v slovenčine');
  expect(retranscribeLabel({ ...MEETING, language: 'cs', transcription: slovak })).toBe('Prepísať znova v češtine');
  expect(retranscribeLabel({ ...MEETING, language: null, transcription: slovak })).toBe('Prepísať znova s automatickým jazykom');
  for (const language of LANGUAGE_ORDER) {
    expect(retranscribeLabel({ ...MEETING, language })).toBe(`Prepísať znova v ${LANGUAGE_NAMES[language].toLowerCase().slice(0, -1)}e`);
    expect(LANGUAGE_NAMES[language]).toMatch(/ina$/);
  }
});

it('explains a transcript made without the language pack or without a language the model needs', () => {
  expect(languageNote(MEETING)).toBeNull();
  expect(languageNote({ ...MEETING, transcription: { language: 'sk', model: 'Canary 1B v2', note: null } })).toBeNull();

  const pack = languageNote({ ...MEETING, language: 'sk', transcription: { language: null, model: 'Parakeet Ultra', note: 'pack-missing' } });
  expect(pack?.message).toContain('chýba jazykový balík');
  expect(pack?.remedies.map((remedy) => [remedy.label, remedy.target])).toEqual([
    ['Stiahnuť jazykový balík', { page: 'settings', setting: 'languages' }],
    ['Zvoliť model', { page: 'transcription', section: 'local-model' }],
  ]);

  const required = languageNote({ ...MEETING, transcription: { language: null, model: 'Canary 1B v2', note: 'language-required' } });
  expect(required?.message).toContain('Model Canary 1B v2 potrebuje jazyk');
  expect(required?.remedies.map((remedy) => remedy.target)).toEqual([{ page: 'transcription', section: 'local-model' }]);
});
