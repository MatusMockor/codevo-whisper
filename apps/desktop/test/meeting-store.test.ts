import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { MeetingStore } from '../src/main/meetings/meeting-store';
import { MEETING_ID } from '../src/shared/meetings';
import { RecordingLogger } from './recording-logger';

let dir: string;

beforeEach(async () => {
  dir = join(await mkdtemp(join(tmpdir(), 'cw-meetings-')), 'meetings');
});

afterEach(async () => {
  await rm(join(dir, '..'), { recursive: true, force: true });
});

async function loaded(): Promise<MeetingStore> {
  const store = new MeetingStore(dir, new RecordingLogger());
  await store.load();
  return store;
}

it('creates a private meeting directory with a validated id and lists newest first', async () => {
  const store = await loaded();
  const older = await store.create({ startedAt: new Date(2026, 10, 7, 9, 5, 3).getTime(), systemAudio: 'recording', systemAudioNote: null });
  const newer = await store.create({ startedAt: new Date(2026, 10, 7, 10, 0, 0).getTime(), systemAudio: 'unsupported', systemAudioNote: 'Zvuk systému vyžaduje macOS 14.2 alebo novší.' });

  expect(older.id).toMatch(MEETING_ID);
  expect(older.id.startsWith('20261107-090503-')).toBe(true);
  expect(store.list().map((meeting) => meeting.id)).toEqual([newer.id, older.id]);
  expect(store.list()[0]).toMatchObject({ phase: { kind: 'recording' }, systemAudio: 'unsupported', durationMs: 0 });
  expect((await stat(dir)).mode & 0o777).toBe(0o700);
  expect((await stat(join(dir, older.id))).mode & 0o777).toBe(0o700);
  expect((await stat(join(dir, older.id, 'meeting.json'))).mode & 0o777).toBe(0o600);
  expect(store.trackPath(older.id, 'mic')).toBe(join(dir, older.id, 'mic.pcm'));
});

it('persists updates and turns across a reload', async () => {
  const store = await loaded();
  const meeting = await store.create({ startedAt: Date.now(), systemAudio: 'recording', systemAudioNote: null });
  await store.update(meeting.id, { durationMs: 61_000, tracks: { mic: { startOffsetMs: 12 }, system: null } });
  await store.finishTranscript(meeting.id, [{ speaker: 'Ja', t0Ms: 0, t1Ms: 500, text: 'Ahoj' }]);

  const reloaded = await loaded();

  expect(reloaded.get(meeting.id)).toMatchObject({ phase: { kind: 'ready' }, durationMs: 61_000, tracks: { mic: { startOffsetMs: 12 }, system: null } });
  await expect(reloaded.meeting(meeting.id)).resolves.toMatchObject({ id: meeting.id, turns: [{ speaker: 'Ja', text: 'Ahoj' }], notes: null, notesError: null });
});

it('recovers a meeting left recording as stopped with the duration of its longest track', async () => {
  const store = await loaded();
  const meeting = await store.create({ startedAt: Date.now(), systemAudio: 'recording', systemAudioNote: null });
  await store.update(meeting.id, { tracks: { mic: { startOffsetMs: 0 }, system: { startOffsetMs: 500 } } });
  await writeFile(store.trackPath(meeting.id, 'mic'), new Uint8Array(32_000 * 2));
  await writeFile(store.trackPath(meeting.id, 'system'), new Uint8Array(32_000 * 3));

  const recovered = await loaded();

  expect(recovered.get(meeting.id)).toMatchObject({ phase: { kind: 'stopped' }, durationMs: 3500 });
  expect(JSON.parse(await readFile(join(dir, meeting.id, 'meeting.json'), 'utf8'))).toMatchObject({ phase: { kind: 'stopped' } });
});

it('recovers an interrupted transcription as stopped', async () => {
  const store = await loaded();
  const meeting = await store.create({ startedAt: Date.now(), systemAudio: 'recording', systemAudioNote: null });
  await store.update(meeting.id, { phase: { kind: 'transcribing', step: 'system' } });

  expect((await loaded()).get(meeting.id)?.phase).toEqual({ kind: 'stopped' });
});

it('deletes the whole meeting directory', async () => {
  const store = await loaded();
  const meeting = await store.create({ startedAt: Date.now(), systemAudio: 'recording', systemAudioNote: null });
  await writeFile(store.trackPath(meeting.id, 'mic'), new Uint8Array(10));

  await store.delete(meeting.id);

  expect(store.list()).toEqual([]);
  expect(await readdir(dir)).toEqual([]);
});

it('skips directories that are not valid meetings', async () => {
  await mkdir(join(dir, '../meetings/not-a-meeting'), { recursive: true });
  await mkdir(join(dir, '20261107-090503-abcdef'), { recursive: true });
  await writeFile(join(dir, '20261107-090503-abcdef', 'meeting.json'), '{"broken":');

  expect((await loaded()).list()).toEqual([]);
});

it('notifies listeners with the list after every change', async () => {
  const store = await loaded();
  const seen: number[] = [];
  store.onChange((list) => seen.push(list.length));

  const meeting = await store.create({ startedAt: Date.now(), systemAudio: 'recording', systemAudioNote: null });
  await store.update(meeting.id, { phase: { kind: 'stopped' } });
  await store.delete(meeting.id);

  expect(seen).toEqual([1, 1, 0]);
});

it('keeps private notes and the last notes failure across a reload, but never a generation in progress', async () => {
  const store = await loaded();
  const meeting = await store.create({ startedAt: Date.now(), systemAudio: 'recording', systemAudioNote: null });
  await store.writeNotes(meeting.id, '## Zhrnutie\n\nDohodli sme termín.');
  await store.update(meeting.id, { notesPending: true, notesError: 'timeout' });

  const reloaded = await loaded();

  expect(reloaded.list()[0]).toMatchObject({ notesPending: false, notesError: 'timeout' });
  await expect(reloaded.meeting(meeting.id)).resolves.toMatchObject({ notes: '## Zhrnutie\n\nDohodli sme termín.', notesPending: false, notesError: 'timeout' });
  expect((await stat(join(dir, meeting.id, 'notes.md'))).mode & 0o777).toBe(0o600);
});

it('loads a meeting saved before notes existed', async () => {
  const id = '20261107-090503-abcdef';
  await mkdir(join(dir, id), { recursive: true });
  const record = { id, title: 'Stretnutie', startedAt: 1, durationMs: 2, phase: { kind: 'ready' }, systemAudio: 'recording', systemAudioNote: null, tracks: { mic: null, system: null } };
  await writeFile(join(dir, id, 'meeting.json'), JSON.stringify(record));

  expect((await loaded()).list()).toEqual([expect.objectContaining({ id, notesPending: false, notesError: null })]);
});

it('opens a meeting saved before meetings had a language as automatic and leaves its file alone', async () => {
  const id = '20261107-090503-abcdef';
  await mkdir(join(dir, id), { recursive: true });
  const saved = JSON.stringify({ id, title: 'Stretnutie', startedAt: 1, durationMs: 2, phase: { kind: 'ready' }, systemAudio: 'recording', systemAudioNote: null, tracks: { mic: null, system: null } });
  await writeFile(join(dir, id, 'meeting.json'), saved);

  expect((await loaded()).list()).toEqual([expect.objectContaining({ id, language: null, transcription: null })]);
  expect(await readFile(join(dir, id, 'meeting.json'), 'utf8')).toBe(saved);
});

it('keeps the meeting language and what the transcript was made with across a reload', async () => {
  const store = await loaded();
  const meeting = await store.create({ startedAt: Date.now(), systemAudio: 'recording', systemAudioNote: null, language: 'sk' });
  await store.finishTranscript(meeting.id, [{ speaker: 'Ja', t0Ms: 0, t1Ms: 500, text: 'Ahoj' }], { language: 'sk', model: 'Canary 1B v2', note: null });
  await store.update(meeting.id, { language: 'cs' });

  expect((await loaded()).list()[0]).toMatchObject({ language: 'cs', transcription: { language: 'sk', model: 'Canary 1B v2', note: null } });
});

it('reads an unknown language or a malformed transcription entry as automatic', async () => {
  const id = '20261107-090503-abcdef';
  await mkdir(join(dir, id), { recursive: true });
  const record = { id, title: 'Stretnutie', startedAt: 1, durationMs: 2, phase: { kind: 'ready' }, systemAudio: 'recording', systemAudioNote: null, tracks: { mic: null, system: null }, language: 'xx', transcription: { language: 'sk' } };
  await writeFile(join(dir, id, 'meeting.json'), JSON.stringify(record));

  expect((await loaded()).list()).toEqual([expect.objectContaining({ language: null, transcription: null })]);
});

it('drops the notes and their failure when a new transcript replaces the old one', async () => {
  const store = await loaded();
  const meeting = await store.create({ startedAt: Date.now(), systemAudio: 'recording', systemAudioNote: null });
  await store.finishTranscript(meeting.id, [{ speaker: 'Ja', t0Ms: 0, t1Ms: 500, text: 'Vydanie bude v piatok.' }]);
  await store.writeNotes(meeting.id, '## Zhrnutie\n\nVydanie bude v piatok.');
  await store.update(meeting.id, { notesError: 'timeout' });

  await store.finishTranscript(meeting.id, [{ speaker: 'Ja', t0Ms: 0, t1Ms: 500, text: 'Vydanie bude v pondelok.' }]);

  for (const current of [store, await loaded()]) {
    await expect(current.meeting(meeting.id)).resolves.toMatchObject({ phase: { kind: 'ready' }, turns: [{ text: 'Vydanie bude v pondelok.' }], notes: null, notesError: null });
  }
});

const SPOKEN = [
  { speaker: 'Ja', t0Ms: 0, t1Ms: 500, text: 'Ahoj' },
  { speaker: 'Hovoriaci 1', t0Ms: 600, t1Ms: 900, text: 'Dobrý deň' },
];

async function transcribed(): Promise<{ store: MeetingStore; id: string }> {
  const store = await loaded();
  const { id } = await store.create({ startedAt: Date.now(), systemAudio: 'recording', systemAudioNote: null });
  await store.finishTranscript(id, SPOKEN);
  return { store, id };
}

it('renames a speaker of a finished meeting, tells listeners and keeps the name across a reload', async () => {
  const { store, id } = await transcribed();
  const seen: unknown[] = [];
  store.onChange((list) => seen.push(list[0]?.speakerNames));
  const transcript = await readFile(join(dir, id, 'transcript.json'), 'utf8');

  await store.renameSpeaker(id, 'Hovoriaci 1', 'Peter');
  await store.renameSpeaker(id, 'Ja', 'Matúš');

  expect(seen).toEqual([{ 'Hovoriaci 1': 'Peter' }, { 'Hovoriaci 1': 'Peter', Ja: 'Matúš' }]);
  const reloaded = await loaded();
  await expect(reloaded.meeting(id)).resolves.toMatchObject({ speakerNames: { 'Hovoriaci 1': 'Peter', Ja: 'Matúš' }, turns: SPOKEN });
  expect(await readFile(join(dir, id, 'transcript.json'), 'utf8')).toBe(transcript);
});

it('gives a speaker the original label back for an empty name or the label itself', async () => {
  const { store, id } = await transcribed();
  await store.renameSpeaker(id, 'Hovoriaci 1', 'Peter');
  await store.renameSpeaker(id, 'Ja', 'Matúš');

  await store.renameSpeaker(id, 'Hovoriaci 1', '');
  await store.renameSpeaker(id, 'Ja', 'Ja');

  expect(store.get(id)?.speakerNames).toEqual({});
  expect((await loaded()).get(id)?.speakerNames).toEqual({});
});

it('refuses to rename in an unknown or unfinished meeting, or a label the transcript does not have', async () => {
  const { store, id } = await transcribed();
  const recording = await store.create({ startedAt: Date.now() + 1000, systemAudio: 'recording', systemAudioNote: null });

  await expect(store.renameSpeaker('20261107-090503-abcdef', 'Ja', 'Matúš')).rejects.toThrow('Unknown meeting');
  await expect(store.renameSpeaker(recording.id, 'Ja', 'Matúš')).rejects.toThrow();
  await expect(store.renameSpeaker(id, 'Hovoriaci 2', 'Peter')).rejects.toThrow();
  await expect(store.renameSpeaker(id, 'toString', 'Peter')).rejects.toThrow();

  expect(store.list().map((meeting) => meeting.speakerNames)).toEqual([{}, {}]);
});

it('forgets the names when the meeting is transcribed again', async () => {
  const { store, id } = await transcribed();
  await store.renameSpeaker(id, 'Hovoriaci 1', 'Peter');

  await store.finishTranscript(id, SPOKEN);

  expect(store.get(id)?.speakerNames).toEqual({});
});

it('opens a meeting saved before speakers had names, and drops names that are not text', async () => {
  const id = '20261107-090503-abcdef';
  const other = '20261107-090504-abcdef';
  const record = { title: 'Stretnutie', startedAt: 1, durationMs: 2, phase: { kind: 'ready' }, systemAudio: 'recording', systemAudioNote: null, tracks: { mic: null, system: null } };
  await mkdir(join(dir, id), { recursive: true });
  await mkdir(join(dir, other), { recursive: true });
  const saved = JSON.stringify({ id, ...record });
  await writeFile(join(dir, id, 'meeting.json'), saved);
  await writeFile(join(dir, other, 'meeting.json'), JSON.stringify({ id: other, ...record, speakerNames: { Ja: 'Matúš', Ostatní: '', 'Hovoriaci 1': 7 } }));

  const store = await loaded();

  expect(store.get(id)?.speakerNames).toEqual({});
  expect(store.get(other)?.speakerNames).toEqual({ Ja: 'Matúš' });
  expect(await readFile(join(dir, id, 'meeting.json'), 'utf8')).toBe(saved);
});

it('reads a meeting with the name of a rename that was requested just before', async () => {
  const store = await loaded();
  const meeting = await store.create({ startedAt: Date.now(), systemAudio: 'recording', systemAudioNote: null });
  await store.finishTranscript(meeting.id, [{ speaker: 'Hovoriaci 1', t0Ms: 0, t1Ms: 500, text: 'Ahoj' }]);

  const renamed = store.renameSpeaker(meeting.id, 'Hovoriaci 1', 'Peter');
  const read = store.meeting(meeting.id);
  await renamed;

  await expect(read).resolves.toMatchObject({ speakerNames: { 'Hovoriaci 1': 'Peter' } });
});

async function recorded(): Promise<{ store: MeetingStore; id: string; mic: Buffer }> {
  const store = await loaded();
  const { id } = await store.create({ startedAt: Date.now(), systemAudio: 'recording', systemAudioNote: null });
  const mic = Buffer.from(Array.from({ length: 5 * 32_000 }, (_, index) => index % 251));
  await writeFile(store.trackPath(id, 'mic'), mic);
  await writeFile(store.trackPath(id, 'system'), Buffer.alloc(2 * 32_000, 7));
  await store.update(id, { tracks: { mic: { startOffsetMs: 1000 }, system: { startOffsetMs: 0 } } });
  await store.finishTranscript(id, [
    { speaker: 'Ja', t0Ms: 2000, t1Ms: 3000, text: 'Ahoj' },
    { speaker: 'Hovoriaci 1', t0Ms: 100, t1Ms: 60_000, text: 'Dobrý deň' },
  ]);
  return { store, id, mic };
}

it('returns the recorded audio of one turn from its own track, with a little room around it', async () => {
  const { store, id, mic } = await recorded();

  const own = await store.turnAudio(id, 2000, 'Ja');
  const other = await store.turnAudio(id, 100, 'Hovoriaci 1');

  expect(Buffer.from(own).equals(mic.subarray(700 * 32, 2300 * 32))).toBe(true);
  expect(other.byteLength).toBe(2 * 32_000);
  expect(other.every((byte) => byte === 7)).toBe(true);
});

it('refuses the audio of a turn the transcript does not have or whose recording is gone', async () => {
  const { store, id } = await recorded();
  await rm(store.trackPath(id, 'system'));

  await expect(store.turnAudio('20261107-090503-abcdef', 2000, 'Ja')).rejects.toThrow('Unknown meeting');
  await expect(store.turnAudio(id, 2001, 'Ja')).rejects.toThrow();
  await expect(store.turnAudio(id, 2000, 'Hovoriaci 1')).rejects.toThrow();
  await expect(store.turnAudio(id, 100, 'Hovoriaci 1')).rejects.toThrow();
});
