import { TranscriptionDispatcher, type Clock } from '@codevo-whisper/audio';
import type { ResidentLanguageIdentifier, ResidentTranscriber, TranscribeBackend } from '@codevo-whisper/stt-runner';
import { LocalDictation } from './local-dictation';
import { vocabularyOf, warmUpSilence, type GenerationSession, type GenerationSpec, type LocalGeneration } from './local-generation';
import type { LocalResidents } from './local-residents';
import type { ReadyLanguagePlan } from './local-language';
import { ResidentSegmentTranscriber, type LocalContext } from './resident-segment-transcriber';
import type { EngineDictation } from './transcription-engine';

export class DirectGeneration implements LocalGeneration {
  readonly spec: GenerationSpec;
  readonly backend: TranscribeBackend;
  readonly retired = new AbortController();
  readonly startup: Promise<void>;
  warmed = false;
  private readonly resident: ResidentTranscriber;
  private readonly identifier: ResidentLanguageIdentifier | null;
  private readonly dispatcher: TranscriptionDispatcher<LocalContext>;

  constructor(spec: Extract<GenerationSpec, { kind: 'direct' }>, residents: LocalResidents, clock: Clock) {
    this.spec = spec;
    this.backend = residents.backend;
    this.resident = residents.transcriber(spec.model);
    this.identifier = spec.languageId === undefined ? null : residents.identifier(spec.languageId);
    this.startup = this.resident.warmUp();
    this.dispatcher = new TranscriptionDispatcher<LocalContext>({ transcriber: new ResidentSegmentTranscriber(this.resident, this.startup, this.identifier), clock });
  }

  dictation(plan: ReadyLanguagePlan, session: GenerationSession): EngineDictation | null {
    if (plan.kind !== 'direct') {
      return null;
    }
    return new LocalDictation({ ...session, dispatcher: this.dispatcher, context: { hint: plan.hint, ...vocabularyOf(session.options) } });
  }

  async warmUp(): Promise<void> {
    await this.startup;
    await this.resident.transcribe({ pcm: warmUpSilence(), language: 'en', signal: this.retired.signal });
  }

  async close(): Promise<void> {
    await Promise.all([this.resident.close(), this.identifier?.close()]);
  }
}
