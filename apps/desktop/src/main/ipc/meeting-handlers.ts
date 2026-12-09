import { isDictationLanguage, type DictationLanguage } from '../../shared/dictation-languages';
import { isMeetingId, speakerNameInput } from '../../shared/meetings';
import type { MeetingNotes } from '../meetings/meeting-notes';
import type { MeetingRecorder } from '../meetings/meeting-recorder';
import type { MeetingStore } from '../meetings/meeting-store';
import type { MeetingTranscriber } from '../meetings/meeting-transcriber';
import type { Diarizer } from '../models/diarizer';
import type { HandlerGroup } from './invoke-handlers';
import { IpcValidationError, rejectArguments } from './validate';
import { withoutArguments } from './without-arguments';

export type MeetingHandlerDeps = {
  meetings: {
    store: Pick<MeetingStore, 'list' | 'get' | 'meeting' | 'delete' | 'update' | 'renameSpeaker' | 'turnAudio'>;
    recorder: Pick<MeetingRecorder, 'start' | 'stop'>;
    transcriber: Pick<MeetingTranscriber, 'transcribe' | 'isTranscribing'>;
    diarizer: Pick<Diarizer, 'view' | 'download' | 'pause' | 'delete'>;
    notes: Pick<MeetingNotes, 'generate' | 'isGenerating'>;
    exportMeeting: (id: string) => Promise<boolean>;
    modelReady: () => boolean;
  };
};

const BUSY_LANGUAGE = 'Jazyk sa nedá zmeniť počas nahrávania alebo prepisu.';
const NO_MODEL = 'Stretnutia sa prepisujú lokálnym modelom. Najprv ho stiahnite na stránke Prepis.';

function meetingId(id: unknown, extra: readonly unknown[]): string {
  rejectArguments(extra);
  if (!isMeetingId(id)) throw new IpcValidationError('Invalid meeting id');
  return id;
}

function meetingLanguage(language: unknown): DictationLanguage | null {
  if (language !== null && !isDictationLanguage(language)) throw new IpcValidationError('Invalid meeting language');
  return language;
}

export function meetingHandlers({ meetings }: MeetingHandlerDeps): HandlerGroup<
  | 'getMeetings'
  | 'getMeeting'
  | 'startMeeting'
  | 'stopMeeting'
  | 'retranscribeMeeting'
  | 'setMeetingLanguage'
  | 'renameMeetingSpeaker'
  | 'getMeetingTurnAudio'
  | 'deleteMeeting'
  | 'generateMeetingNotes'
  | 'exportMeeting'
  | 'getDiarizer'
  | 'downloadDiarizer'
  | 'pauseDiarizer'
  | 'deleteDiarizer'
> {
  const { store, recorder, transcriber, diarizer, notes } = meetings;
  return {
    getMeetings: withoutArguments(() => store.list()),
    getMeeting: async (id, ...extra) => store.meeting(meetingId(id, extra)),
    startMeeting: async (language, ...extra) => {
      rejectArguments(extra);
      const valid = meetingLanguage(language);
      if (!meetings.modelReady()) throw new Error(NO_MODEL);
      return recorder.start(valid);
    },
    stopMeeting: withoutArguments(async () => {
      const id = await recorder.stop();
      if (id !== null) void transcriber.transcribe(id);
    }),
    retranscribeMeeting: (id, ...extra) =>
      new Promise<void>((resolve) => {
        const valid = meetingId(id, extra);
        if (notes.isGenerating(valid)) throw new Error('Stretnutie sa nedá prepísať počas vytvárania poznámok.');
        void transcriber.transcribe(valid);
        resolve();
      }),
    setMeetingLanguage: async (id, language, ...extra) => {
      const valid = meetingId(id, extra);
      const next = meetingLanguage(language);
      const phase = store.get(valid)?.phase.kind;
      if (phase === 'recording' || phase === 'transcribing') throw new Error(BUSY_LANGUAGE);
      await store.update(valid, { language: next });
    },
    renameMeetingSpeaker: async (id, label, name, ...extra) => {
      const valid = meetingId(id, extra);
      const given = typeof name === 'string' ? speakerNameInput(name) : null;
      if (typeof label !== 'string' || given === null) throw new IpcValidationError('Invalid speaker name');
      await store.renameSpeaker(valid, label, given);
    },
    getMeetingTurnAudio: async (id, t0Ms, speaker, ...extra) => {
      const valid = meetingId(id, extra);
      if (typeof t0Ms !== 'number' || !Number.isFinite(t0Ms) || typeof speaker !== 'string') throw new IpcValidationError('Invalid meeting turn');
      return store.turnAudio(valid, t0Ms, speaker);
    },
    deleteMeeting: async (id, ...extra) => {
      const valid = meetingId(id, extra);
      const record = store.get(valid);
      if (record?.phase.kind === 'recording' || record?.phase.kind === 'transcribing' || record?.notesPending === true) throw new Error('Stretnutie sa nedá zmazať počas nahrávania, prepisu alebo vytvárania poznámok.');
      await store.delete(valid);
    },
    generateMeetingNotes: (id, ...extra) =>
      new Promise<void>((resolve) => {
        const valid = meetingId(id, extra);
        if (transcriber.isTranscribing(valid)) throw new Error('Poznámky sa nedajú vytvoriť počas prepisu.');
        void notes.generate(valid);
        resolve();
      }),
    exportMeeting: async (id, ...extra) => meetings.exportMeeting(meetingId(id, extra)),
    getDiarizer: withoutArguments(() => diarizer.view()),
    downloadDiarizer: withoutArguments(() => diarizer.download()),
    pauseDiarizer: withoutArguments(() => diarizer.pause()),
    deleteDiarizer: withoutArguments(() => diarizer.delete()),
  };
}
