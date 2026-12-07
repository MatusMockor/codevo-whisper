import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MeetingStore, type MeetingRecord } from '../src/main/meetings/meeting-store';
import { MeetingTranscriber } from '../src/main/meetings/meeting-transcriber';
import type { ModelVerification } from '../src/main/engines/active-model';
import type { DictationLanguage } from '../src/shared/dictation-languages';
import { RecordingLogger } from './recording-logger';
import type { LanguageHint } from '../src/shared/models';

const FAKE_CLI = fileURLToPath(new URL('../../../packages/stt-runner/test/support/fake-transcribe-cli.sh', import.meta.url));

let dir: string;
let cliDir: string;
let store: MeetingStore;
let verification: ModelVerification;
let languageHint: LanguageHint | null;
let pack: boolean;
let diarizer: string | null;
let logger: RecordingLogger;

function transcriber(): MeetingTranscriber {
  return new MeetingTranscriber({
    store,
    binary: FAKE_CLI,
    models: { activeModelPath: () => Promise.resolve('/models/parakeet.gguf'), verifyActive: () => Promise.resolve(verification), activeLanguageHint: () => languageHint },
    activeModelName: () => 'Parakeet Ultra',
    conditioned: () => Promise.resolve(pack ? { path: '/models/canary.gguf', name: 'Canary 1B v2' } : null),
    backend: () => 'cpu',
    diarizer: () => Promise.resolve(diarizer),
    threads: 3,
    logger,
  });
}

async function stoppedMeeting(tracks: MeetingRecord['tracks'], audio: { mic?: number; system?: number }, language: DictationLanguage | null = null): Promise<string> {
  const meeting = await store.create({ startedAt: Date.now(), systemAudio: 'recording', systemAudioNote: null, language });
  await store.update(meeting.id, { phase: { kind: 'stopped' }, tracks });
  for (const track of ['mic', 'system'] as const) {
    const bytes = audio[track];
    if (bytes !== undefined) await writeFile(store.trackPath(meeting.id, track), new Uint8Array(bytes).fill(1));
  }
  return meeting.id;
}

async function cliPrints(track: 'mic' | 'system', words: string[], speakers: string[] = []): Promise<void> {
  await writeFile(
    join(cliDir, `${track}.txt`),
    `segments: 1\n  [   0.00 ->    9.00] ignored\nwords: ${words.length}\n${words.join('\n')}\nspeaker segments: ${speakers.length}\n${speakers.join('\n')}\n  realtime:   4x\n`,
  );
}

async function cliCalls(): Promise<string[][]> {
  return (await readFile(join(dir, 'args.txt'), 'utf8'))
    .split('--\n')
    .filter((call) => call !== '')
    .map((call) => call.trim().split('\n'));
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'cw-transcriber-'));
  cliDir = join(dir, 'cli');
  await mkdir(cliDir);
  store = new MeetingStore(join(dir, 'meetings'), new RecordingLogger());
  await store.load();
  verification = 'ok';
  languageHint = 'ignored';
  pack = false;
  diarizer = null;
  logger = new RecordingLogger();
  vi.stubEnv('FAKE_CLI_MODE', 'words-per-wav');
  vi.stubEnv('FAKE_CLI_STDOUT_DIR', cliDir);
  vi.stubEnv('FAKE_CLI_ARGS_FILE', join(dir, 'args.txt'));
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(dir, { recursive: true, force: true });
});

it('transcribes each track with word timestamps and stores a speaker-attributed transcript', async () => {
  const id = await stoppedMeeting({ mic: { startOffsetMs: 0 }, system: { startOffsetMs: 1000 } }, { mic: 3201, system: 6400 });
  await cliPrints('mic', ['  [   0.00 ->    0.40] Ahoj', '  [   0.40 ->    0.80] všetci']);
  await cliPrints('system', ['  [   0.50 ->    0.90] fellow', '  [   0.90 ->    1.30] Americans']);
  const phases: string[] = [];
  store.onChange((list) => phases.push(JSON.stringify(list[0]?.phase)));

  await transcriber().transcribe(id);

  await expect(store.meeting(id)).resolves.toMatchObject({
    phase: { kind: 'ready' },
    turns: [
      { speaker: 'Ja', t0Ms: 0, t1Ms: 800, text: 'Ahoj všetci' },
      { speaker: 'Ostatní', t0Ms: 1500, t1Ms: 2300, text: 'fellow Americans' },
    ],
  });
  expect(phases).toEqual(['{"kind":"transcribing","step":"mic"}', '{"kind":"transcribing","step":"system"}', '{"kind":"ready"}']);
  const micWav = await readFile(join(cliDir, 'mic.seen.wav'));
  expect(micWav.toString('ascii', 0, 4)).toBe('RIFF');
  expect(micWav.readUInt32LE(40)).toBe(3200);
  expect(micWav.byteLength).toBe(44 + 3200);
  const args = (await readFile(join(dir, 'args.txt'), 'utf8')).split('--\n')[0]?.trim().split('\n');
  expect(args?.slice(0, -1)).toEqual(['--model', '/models/parakeet.gguf', '--backend', 'cpu', '--threads', '3', '--timestamps', 'word', '--quiet']);
  expect(await readdir(join(dir, 'meetings', id))).not.toContain('mic.wav');
});

function option(args: readonly string[], name: string): string | null {
  const at = args.indexOf(name);
  return at < 0 ? null : (args[at + 1] ?? null);
}

it('keeps the language of the transcription start for every track when the meeting language changes midway', async () => {
  languageHint = 'required';
  const id = await stoppedMeeting({ mic: { startOffsetMs: 0 }, system: { startOffsetMs: 0 } }, { mic: 3201, system: 3201 }, 'cs');
  await cliPrints('mic', ['  [   0.00 ->    0.40] Ahoj']);
  await cliPrints('system', ['  [   0.00 ->    0.40] Ahoj']);
  store.onChange((list) => {
    if (JSON.stringify(list[0]?.phase) === '{"kind":"transcribing","step":"system"}' && list[0]?.language === 'cs') void store.update(id, { language: 'en' });
  });

  await transcriber().transcribe(id);

  const calls = await cliCalls();
  expect(calls.map((args) => option(args, '--language'))).toEqual(['cs', 'cs']);
  expect(store.get(id)).toMatchObject({ language: 'en', transcription: { language: 'cs' } });
});

it.each([
  ['ignored', 'sk', true, '/models/canary.gguf', 'sk', { language: 'sk', model: 'Canary 1B v2', note: null }],
  ['optional', 'sk', true, '/models/canary.gguf', 'sk', { language: 'sk', model: 'Canary 1B v2', note: null }],
  ['required', 'sk', false, '/models/parakeet.gguf', 'sk', { language: 'sk', model: 'Parakeet Ultra', note: null }],
  ['ignored', null, true, '/models/parakeet.gguf', null, { language: null, model: 'Parakeet Ultra', note: null }],
  ['optional', null, false, '/models/parakeet.gguf', null, { language: null, model: 'Parakeet Ultra', note: null }],
  ['ignored', 'sk', false, '/models/parakeet.gguf', null, { language: null, model: 'Parakeet Ultra', note: 'pack-missing' }],
  ['optional', 'sk', false, '/models/parakeet.gguf', 'sk', { language: 'sk', model: 'Parakeet Ultra', note: 'pack-missing' }],
  ['required', null, false, '/models/parakeet.gguf', null, { language: null, model: 'Parakeet Ultra', note: 'language-required' }],
] as const)('transcribes with the dictation language plan: %s model, language %s, language pack %s', async (hint, language, packReady, model, cliLanguage, transcription) => {
  languageHint = hint;
  pack = packReady;
  const id = await stoppedMeeting({ mic: { startOffsetMs: 0 }, system: null }, { mic: 3201 }, language);
  await cliPrints('mic', ['  [   0.00 ->    0.40] Ahoj']);

  await transcriber().transcribe(id);

  const [args = []] = await cliCalls();
  expect([option(args, '--model'), option(args, '--language')]).toEqual([model, cliLanguage]);
  expect(store.get(id)).toMatchObject({ phase: { kind: 'ready' }, language, transcription });
});

function speech(seconds: number): Uint8Array {
  const samples = new Int16Array(16_000 * seconds).map((_, index) => (index % 2 === 0 ? 12_000 : -12_000));
  return new Uint8Array(samples.buffer);
}

it('transcribes in chunks with a model that has no word timestamps and spreads each chunk over its time', async () => {
  const id = await stoppedMeeting({ mic: { startOffsetMs: 500 }, system: null }, {});
  await writeFile(store.trackPath(id, 'mic'), speech(2));
  vi.stubEnv('FAKE_CLI_NO_WORDS_MODEL', '/models/parakeet.gguf');
  vi.stubEnv('FAKE_CLI_MODE', 'text');
  vi.stubEnv('FAKE_CLI_TEXT', 'dobrý deň');

  await transcriber().transcribe(id);

  await expect(store.meeting(id)).resolves.toMatchObject({ phase: { kind: 'ready' }, turns: [{ speaker: 'Ja', t0Ms: 500, t1Ms: 2500, text: 'dobrý deň' }] });
  const calls = await cliCalls();
  expect(calls.map((args) => option(args, '--timestamps'))).toEqual(['word', 'none']);
});

function unbrokenSpeech(seconds: number): Uint8Array {
  const samples = new Int16Array(16_000 * seconds).map((_, index) => (index % 3200 < 2560 ? 12_000 : 400) * (index % 2 === 0 ? 1 : -1));
  return new Uint8Array(samples.buffer);
}

function tone(seconds: number, amplitude: number): Uint8Array {
  const samples = new Int16Array(16_000 * seconds).map((_, index) => (index % 2 === 0 ? amplitude : -amplitude));
  return new Uint8Array(samples.buffer);
}

async function chunkedMeeting(audio: Uint8Array[], chunkTexts: string[]): Promise<{ id: string; chunkSeconds: () => Promise<number[]> }> {
  const id = await stoppedMeeting({ mic: { startOffsetMs: 0 }, system: null }, {});
  await writeFile(store.trackPath(id, 'mic'), Buffer.concat(audio));
  await writeFile(join(dir, 'lines.txt'), `${chunkTexts.join('\n')}\n`);
  vi.stubEnv('FAKE_CLI_NO_WORDS_MODEL', '/models/parakeet.gguf');
  vi.stubEnv('FAKE_CLI_MODE', 'text-lines');
  vi.stubEnv('FAKE_CLI_TEXT_LINES', join(dir, 'lines.txt'));
  vi.stubEnv('FAKE_CLI_WAV_BYTES_FILE', join(dir, 'bytes.txt'));
  const chunkSeconds = async () => (await readFile(join(dir, 'bytes.txt'), 'utf8')).trim().split('\n').slice(1).map((bytes) => Number(bytes) / 32_000);
  return { id, chunkSeconds };
}

it('splits speech without a pause so that no chunk passes 25 seconds', async () => {
  const { id, chunkSeconds } = await chunkedMeeting([unbrokenSpeech(60)], ['jeden dva', 'tri štyri', 'päť šesť']);

  await transcriber().transcribe(id);

  const seconds = await chunkSeconds();
  expect(seconds).toHaveLength(3);
  expect(Math.max(...seconds)).toBeLessThanOrEqual(25);
  await expect(store.meeting(id)).resolves.toMatchObject({ turns: [{ t0Ms: 0, t1Ms: 60_000, text: 'jeden dva tri štyri päť šesť' }] });
});

it('keeps a quieter continuation after speech that was cut at the chunk limit', async () => {
  const { id, chunkSeconds } = await chunkedMeeting([unbrokenSpeech(25), tone(3, 200)], ['jeden dva', 'tri štyri']);

  await transcriber().transcribe(id);

  expect((await chunkSeconds()).reduce((sum, seconds) => sum + seconds, 0)).toBeGreaterThanOrEqual(28);
  await expect(store.meeting(id)).resolves.toMatchObject({ turns: [{ t0Ms: 0, t1Ms: 28_000, text: 'jeden dva tri štyri' }] });
});

it('says a word that straddles the chunk limit once', async () => {
  const { id } = await chunkedMeeting([unbrokenSpeech(28)], ['jeden dva tri', 'tri štyri']);

  await transcriber().transcribe(id);

  await expect(store.meeting(id)).resolves.toMatchObject({ phase: { kind: 'ready' }, turns: [{ speaker: 'Ja', t0Ms: 0, t1Ms: 28_000, text: 'jeden dva tri štyri' }] });
});

it('transcribes a short track even when no speech is detected in it', async () => {
  const { id } = await chunkedMeeting([tone(2, 20)], ['tichý hlas']);

  await transcriber().transcribe(id);

  await expect(store.meeting(id)).resolves.toMatchObject({ phase: { kind: 'ready' }, turns: [{ speaker: 'Ja', text: 'tichý hlas' }] });
});

it('skips a long silence before speech in a track transcribed in chunks', async () => {
  const { id, chunkSeconds } = await chunkedMeeting([new Uint8Array(32_000 * 30), unbrokenSpeech(3)], ['dobrý deň']);

  await transcriber().transcribe(id);

  const seconds = await chunkSeconds();
  expect(seconds).toHaveLength(1);
  expect(seconds[0]).toBeLessThan(30);
  await expect(store.meeting(id)).resolves.toMatchObject({ turns: [{ t1Ms: 33_000, text: 'dobrý deň' }] });
});

it('labels remote speakers with the diarizer on the system track once it is downloaded', async () => {
  const id = await stoppedMeeting({ mic: { startOffsetMs: 0 }, system: { startOffsetMs: 1000 } }, { mic: 3201, system: 6400 });
  await cliPrints('mic', ['  [   0.00 ->    0.40] Ahoj']);
  await cliPrints('system', ['  [   0.50 ->    0.90] Dobrý', '  [   4.00 ->    4.40] Hello'], ['  [   0.32 ->    2.40] S1', '  [   3.90 ->    6.00] S2']);
  diarizer = '/models/sortformer.gguf';
  const phases: string[] = [];
  store.onChange((list) => phases.push(JSON.stringify(list[0]?.phase)));

  await transcriber().transcribe(id);

  await expect(store.meeting(id)).resolves.toMatchObject({
    phase: { kind: 'ready' },
    turns: [
      { speaker: 'Ja', t0Ms: 0, t1Ms: 400, text: 'Ahoj' },
      { speaker: 'Hovoriaci 1', t0Ms: 1500, t1Ms: 1900, text: 'Dobrý' },
      { speaker: 'Hovoriaci 2', t0Ms: 5000, t1Ms: 5400, text: 'Hello' },
    ],
  });
  expect(phases.slice(-3)).toEqual(['{"kind":"transcribing","step":"system"}', '{"kind":"transcribing","step":"speakers"}', '{"kind":"ready"}']);
  const calls = await cliCalls();
  expect(calls).toHaveLength(3);
  expect(calls[2]?.slice(0, -1)).toEqual(['--model', '/models/sortformer.gguf', '--backend', 'cpu', '--threads', '3', '--quiet']);
  expect(calls[2]?.at(-1)).toBe(join(dir, 'meetings', id, 'system.wav'));
  expect(await readdir(join(dir, 'meetings', id))).not.toContain('system.wav');
});

it('keeps the track labels and logs it when the diarizer fails', async () => {
  const id = await stoppedMeeting({ mic: null, system: { startOffsetMs: 0 } }, { system: 6400 });
  await cliPrints('system', ['  [   0.50 ->    0.90] Dobrý'], ['  [   0.32 ->    2.40] S1']);
  diarizer = '/models/sortformer.gguf';
  vi.stubEnv('FAKE_CLI_FAIL_MODEL', diarizer);

  await transcriber().transcribe(id);

  await expect(store.meeting(id)).resolves.toMatchObject({ phase: { kind: 'ready' }, turns: [{ speaker: 'Ostatní', text: 'Dobrý' }] });
  expect(logger.errors.map((entry) => entry.message)).toEqual([`Speakers of meeting ${id} could not be recognized`]);
});

it('does not run the diarizer when the system track has no words', async () => {
  const id = await stoppedMeeting({ mic: null, system: { startOffsetMs: 0 } }, { system: 6400 });
  await cliPrints('system', []);
  diarizer = '/models/sortformer.gguf';

  await transcriber().transcribe(id);

  expect(store.get(id)?.phase).toEqual({ kind: 'ready' });
  expect(await cliCalls()).toHaveLength(1);
});

it('skips a track that recorded nothing', async () => {
  const id = await stoppedMeeting({ mic: { startOffsetMs: 0 }, system: null }, { mic: 6400 });
  await cliPrints('mic', ['  [   0.00 ->    0.40] Ahoj']);

  await transcriber().transcribe(id);

  await expect(store.meeting(id)).resolves.toMatchObject({ phase: { kind: 'ready' }, turns: [{ speaker: 'Ja', text: 'Ahoj' }] });
  expect((await readFile(join(dir, 'args.txt'), 'utf8')).split('--\n').filter((call) => call !== '')).toHaveLength(1);
});

it('fails the meeting with a Slovak message when the CLI fails and can run again', async () => {
  const id = await stoppedMeeting({ mic: { startOffsetMs: 0 }, system: null }, { mic: 6400 });
  vi.stubEnv('FAKE_CLI_MODE', 'fail');
  const meetings = transcriber();

  await meetings.transcribe(id);

  expect(store.get(id)?.phase).toMatchObject({ kind: 'failed', error: expect.stringContaining('Prepis zlyhal') as unknown });
  vi.stubEnv('FAKE_CLI_MODE', 'words-per-wav');
  await cliPrints('mic', ['  [   0.00 ->    0.40] Znova']);
  await meetings.transcribe(id);
  await expect(store.meeting(id)).resolves.toMatchObject({ phase: { kind: 'ready' }, turns: [{ text: 'Znova' }] });
});

it('fails without a verified local model', async () => {
  const id = await stoppedMeeting({ mic: { startOffsetMs: 0 }, system: null }, { mic: 6400 });
  verification = 'missing';

  await transcriber().transcribe(id);

  expect(store.get(id)?.phase).toEqual({ kind: 'failed', error: 'Lokálny model nie je stiahnutý. Stiahnite ho na stránke Prepis a skúste prepis znova.' });
});

it('refuses a meeting that is still recording or unknown', async () => {
  const meeting = await store.create({ startedAt: Date.now(), systemAudio: 'recording', systemAudioNote: null });

  expect(() => transcriber().transcribe(meeting.id)).toThrow('Toto stretnutie sa teraz nedá prepísať.');
  expect(() => transcriber().transcribe('20261107-090503-abcdef')).toThrow('Toto stretnutie sa teraz nedá prepísať.');
});

it('runs one transcription at a time', async () => {
  const first = await stoppedMeeting({ mic: { startOffsetMs: 0 }, system: null }, { mic: 6400 });
  const second = await stoppedMeeting({ mic: { startOffsetMs: 0 }, system: null }, { mic: 6400 });
  await cliPrints('mic', ['  [   0.00 ->    0.40] Ahoj']);
  vi.stubEnv('FAKE_CLI_DELAY_S', '0.3');
  const meetings = transcriber();

  const both = Promise.all([meetings.transcribe(first), meetings.transcribe(second)]);
  await vi.waitFor(() => expect(store.get(first)?.phase.kind).toBe('transcribing'));
  expect(store.get(second)?.phase.kind).toBe('stopped');
  expect([meetings.isTranscribing(first), meetings.isTranscribing(second)]).toEqual([true, true]);
  await both;

  expect(store.get(second)?.phase.kind).toBe('ready');
  expect([meetings.isTranscribing(first), meetings.isTranscribing(second)]).toEqual([false, false]);
});
