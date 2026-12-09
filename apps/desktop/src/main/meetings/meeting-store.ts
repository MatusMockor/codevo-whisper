import { randomBytes } from 'node:crypto';
import { mkdir, open, readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { isDictationLanguage, type DictationLanguage } from '../../shared/dictation-languages';
import { isMeetingId, MEETING_DATE, OWN_SPEAKER, MEETING_LANGUAGE_NOTES, type Meeting, type MeetingPhase, type MeetingSummary, type MeetingTrack, type MeetingTranscription, type NotesFailure, type SpeakerNames, type SystemAudio, type Turn } from '../../shared/meetings';
import { PCM_BYTES_PER_SAMPLE, PCM_BYTES_PER_SECOND } from '../../shared/pcm';
import { writeFileAtomic } from '../fs/atomic-write';
import { readOptionalFile } from '../fs/read-optional-file';
import { Listeners } from '../helper/listeners';
import { SerialQueue } from '../insertion/serial-queue';
import type { Logger } from '../logging/logger';
import { isPlainRecord } from '../settings/settings-fields';

export type TrackInfo = { startOffsetMs: number };

export type MeetingRecord = MeetingSummary & { tracks: Record<MeetingTrack, TrackInfo | null> };

export type MeetingPatch = Partial<Pick<MeetingRecord, 'phase' | 'durationMs' | 'systemAudio' | 'systemAudioNote' | 'tracks' | 'notesPending' | 'notesError' | 'language'>>;

export type NewMeeting = { startedAt: number; systemAudio: SystemAudio; systemAudioNote: string | null; language?: DictationLanguage | null };

const RECORD_FILE = 'meeting.json';
const TURNS_FILE = 'transcript.json';
const NOTES_FILE = 'notes.md';
const TRACKS: readonly MeetingTrack[] = ['mic', 'system'];
const TURN_AUDIO_PADDING_MS = 300;
const SYSTEM_AUDIO: readonly SystemAudio[] = ['recording', 'unsupported', 'failed'];
const NOTES_FAILURES: Readonly<Record<NotesFailure, true>> = {
  timeout: true,
  aborted: true,
  unreachable: true,
  unauthorized: true,
  http: true,
  'too-large': true,
  'bad-response': true,
  'codex-not-found': true,
  'codex-logged-out': true,
  'codex-failed': true,
  'not-configured': true,
  'too-long': true,
  empty: true,
  unexpected: true,
};

function pcmOffset(ms: number): number {
  return Math.max(0, Math.round((ms * PCM_BYTES_PER_SECOND) / 1000 / PCM_BYTES_PER_SAMPLE)) * PCM_BYTES_PER_SAMPLE;
}

function twoDigits(value: number): string {
  return String(value).padStart(2, '0');
}

function meetingId(startedAt: number): string {
  const at = new Date(startedAt);
  const date = `${at.getFullYear()}${twoDigits(at.getMonth() + 1)}${twoDigits(at.getDate())}`;
  const time = `${twoDigits(at.getHours())}${twoDigits(at.getMinutes())}${twoDigits(at.getSeconds())}`;
  return `${date}-${time}-${randomBytes(3).toString('hex')}`;
}

function isPhase(value: unknown): value is MeetingPhase {
  if (!isPlainRecord(value)) return false;
  if (value['kind'] === 'transcribing') return value['step'] === 'mic' || value['step'] === 'system' || value['step'] === 'speakers';
  if (value['kind'] === 'failed') return typeof value['error'] === 'string';
  return value['kind'] === 'recording' || value['kind'] === 'stopped' || value['kind'] === 'ready';
}

function isSystemAudio(value: unknown): value is SystemAudio {
  return SYSTEM_AUDIO.some((known) => known === value);
}

function isNotesFailure(value: unknown): value is NotesFailure {
  return typeof value === 'string' && Object.hasOwn(NOTES_FAILURES, value);
}

function isTrackInfo(value: unknown): value is TrackInfo | null {
  return value === null || (isPlainRecord(value) && typeof value['startOffsetMs'] === 'number' && Number.isFinite(value['startOffsetMs']));
}

function isTranscription(value: unknown): value is MeetingTranscription {
  return isPlainRecord(value) && (value['language'] === null || isDictationLanguage(value['language'])) && typeof value['model'] === 'string' && (value['note'] === null || MEETING_LANGUAGE_NOTES.some((note) => note === value['note']));
}

function parseSpeakerNames(value: unknown): SpeakerNames {
  if (!isPlainRecord(value)) return {};
  return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1] !== ''));
}

function parseRecord(text: string, id: string): MeetingRecord | null {
  const value: unknown = JSON.parse(text);
  if (!isPlainRecord(value) || value['id'] !== id || typeof value['title'] !== 'string' || !Number.isFinite(value['startedAt']) || !Number.isFinite(value['durationMs'])) return null;
  const { phase, systemAudio, systemAudioNote, tracks } = value;
  if (!isPhase(phase) || !isSystemAudio(systemAudio) || (systemAudioNote !== null && typeof systemAudioNote !== 'string')) return null;
  if (!isPlainRecord(tracks) || !isTrackInfo(tracks['mic']) || !isTrackInfo(tracks['system'])) return null;
  return {
    id,
    title: value['title'],
    startedAt: Number(value['startedAt']),
    durationMs: Number(value['durationMs']),
    phase,
    systemAudio,
    systemAudioNote,
    tracks: { mic: tracks['mic'], system: tracks['system'] },
    notesPending: false,
    notesError: isNotesFailure(value['notesError']) ? value['notesError'] : null,
    language: isDictationLanguage(value['language']) ? value['language'] : null,
    transcription: isTranscription(value['transcription']) ? value['transcription'] : null,
    speakerNames: parseSpeakerNames(value['speakerNames']),
  };
}

function summary({ id, title, startedAt, durationMs, phase, systemAudio, systemAudioNote, notesPending, notesError, language, transcription, speakerNames }: MeetingRecord): MeetingSummary {
  return { id, title, startedAt, durationMs, phase, systemAudio, systemAudioNote, notesPending, notesError, language, transcription, speakerNames };
}

export class MeetingStore {
  private readonly records = new Map<string, MeetingRecord>();
  private readonly queue = new SerialQueue();
  private readonly listeners: Listeners<MeetingSummary[]>;

  constructor(
    private readonly dir: string,
    private readonly logger: Logger,
  ) {
    this.listeners = new Listeners(logger, 'A meeting listener failed');
  }

  async load(): Promise<void> {
    await mkdir(this.dir, { recursive: true, mode: 0o700 });
    for (const id of (await readdir(this.dir)).filter(isMeetingId)) {
      const record = await this.read(id);
      if (record === null) continue;
      this.records.set(id, record);
      if (record.phase.kind === 'recording' || record.phase.kind === 'transcribing') {
        await this.update(id, { phase: { kind: 'stopped' }, durationMs: await this.recordedMs(record) });
      }
    }
  }

  list(): MeetingSummary[] {
    return [...this.records.values()].sort((a, b) => b.startedAt - a.startedAt).map(summary);
  }

  get(id: string): MeetingRecord | null {
    return this.records.get(id) ?? null;
  }

  meeting(id: string): Promise<Meeting | null> {
    return this.queue.run(async () => {
      const record = this.get(id);
      if (record === null) return null;
      return { ...summary(record), turns: await this.turns(id), notes: await readOptionalFile(join(this.dir, id, NOTES_FILE)) };
    });
  }

  trackPath(id: string, track: MeetingTrack): string {
    return join(this.dir, id, `${track}.pcm`);
  }

  create(meeting: NewMeeting): Promise<MeetingRecord> {
    return this.queue.run(async () => {
      const id = meetingId(meeting.startedAt);
      await mkdir(join(this.dir, id), { recursive: true, mode: 0o700 });
      const record: MeetingRecord = { id, title: `Stretnutie ${MEETING_DATE.format(meeting.startedAt)}`, durationMs: 0, phase: { kind: 'recording' }, tracks: { mic: null, system: null }, notesPending: false, notesError: null, language: null, transcription: null, speakerNames: {}, ...meeting };
      await this.commit(record);
      return record;
    });
  }

  update(id: string, patch: MeetingPatch): Promise<MeetingRecord> {
    return this.queue.run(async () => {
      const current = this.records.get(id);
      if (current === undefined) throw new Error(`Unknown meeting ${id}`);
      const next = { ...current, ...patch };
      await this.commit(next);
      return next;
    });
  }

  finishTranscript(id: string, turns: Turn[], transcription: MeetingTranscription | null = null): Promise<void> {
    return this.queue.run(async () => {
      const current = this.records.get(id);
      if (current === undefined) throw new Error(`Unknown meeting ${id}`);
      await rm(join(this.dir, id, NOTES_FILE), { force: true });
      await writeFileAtomic(join(this.dir, id, TURNS_FILE), JSON.stringify(turns));
      await this.commit({ ...current, phase: { kind: 'ready' }, notesError: null, transcription, speakerNames: {} });
    });
  }

  renameSpeaker(id: string, label: string, name: string): Promise<void> {
    return this.queue.run(async () => {
      const current = this.records.get(id);
      if (current === undefined) throw new Error(`Unknown meeting ${id}`);
      if (current.phase.kind !== 'ready') throw new Error(`Meeting ${id} has no finished transcript`);
      if (!(await this.turns(id)).some((turn) => turn.speaker === label)) throw new Error(`Meeting ${id} has no such speaker`);
      const others = Object.fromEntries(Object.entries(current.speakerNames).filter(([known]) => known !== label));
      await this.commit({ ...current, speakerNames: name === '' || name === label ? others : { ...others, [label]: name } });
    });
  }

  turnAudio(id: string, t0Ms: number, speaker: string): Promise<Uint8Array> {
    return this.queue.run(async () => {
      const record = this.records.get(id);
      if (record === undefined) throw new Error(`Unknown meeting ${id}`);
      const turn = (await this.turns(id)).find((known) => known.t0Ms === t0Ms && known.speaker === speaker);
      if (turn === undefined) throw new Error(`Meeting ${id} has no such turn`);
      const track: MeetingTrack = speaker === OWN_SPEAKER ? 'mic' : 'system';
      const info = record.tracks[track];
      if (info === null) throw new Error(`Meeting ${id} has no ${track} recording`);
      const start = pcmOffset(turn.t0Ms - info.startOffsetMs - TURN_AUDIO_PADDING_MS);
      const end = pcmOffset(turn.t1Ms - info.startOffsetMs + TURN_AUDIO_PADDING_MS);
      const file = await open(this.trackPath(id, track), 'r');
      try {
        const { bytesRead, buffer } = await file.read(Buffer.alloc(Math.max(0, end - start)), 0, Math.max(0, end - start), start);
        return buffer.subarray(0, bytesRead - (bytesRead % PCM_BYTES_PER_SAMPLE));
      } finally {
        await file.close();
      }
    });
  }

  writeNotes(id: string, notes: string): Promise<void> {
    return this.queue.run(() => writeFileAtomic(join(this.dir, id, NOTES_FILE), notes));
  }

  delete(id: string): Promise<void> {
    return this.queue.run(async () => {
      await rm(join(this.dir, id), { recursive: true, force: true });
      this.records.delete(id);
      this.listeners.emit(this.list());
    });
  }

  onChange(listener: (meetings: MeetingSummary[]) => void): () => void {
    return this.listeners.add(listener);
  }

  private async read(id: string): Promise<MeetingRecord | null> {
    try {
      const text = await readOptionalFile(join(this.dir, id, RECORD_FILE));
      return text === null ? null : parseRecord(text, id);
    } catch (error) {
      this.logger.error(`Meeting ${id} could not be read`, error);
      return null;
    }
  }

  private async turns(id: string): Promise<Turn[]> {
    const turns = await readOptionalFile(join(this.dir, id, TURNS_FILE));
    return turns === null ? [] : (JSON.parse(turns) as Turn[]);
  }

  private async recordedMs(record: MeetingRecord): Promise<number> {
    let longest = 0;
    for (const track of TRACKS) {
      const info = record.tracks[track];
      const size = (await stat(this.trackPath(record.id, track)).catch(() => null))?.size ?? 0;
      if (info !== null) longest = Math.max(longest, info.startOffsetMs + Math.round((size / PCM_BYTES_PER_SECOND) * 1000));
    }
    return longest;
  }

  private async commit(record: MeetingRecord): Promise<void> {
    await writeFileAtomic(join(this.dir, record.id, RECORD_FILE), JSON.stringify(record));
    this.records.set(record.id, record);
    this.listeners.emit(this.list());
  }
}
