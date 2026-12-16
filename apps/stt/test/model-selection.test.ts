import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadSttConfig } from '../src/config';
import { createEngine, type EngineOptions } from '../src/create-engine';
import type { Engine } from '../src/engine';
import { startSttServer, type SttServer } from '../src/server';
import { catalogOptions } from './support/catalog-options';
import { pcm, send, type Reply } from './support/http-client';

const FAKE_WORKER = fileURLToPath(new URL('../../../packages/stt-runner/test/support/fake-worker.js', import.meta.url));
const TWO_SECONDS = 32_000;
const WHISPER_PATH = '/models/whisper-large-v3-F16.gguf';

type TextReply = { status: number; body: { text: string; language?: string | null; route?: string } };

let scratch: string;
let argsFile: string;
let server: SttServer | undefined;
let engine: Engine | undefined;

beforeEach(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'cw-stt-models-'));
  argsFile = join(scratch, 'args.txt');
  vi.stubEnv('FAKE_WORKER_ARGS_FILE', argsFile);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await server?.stop();
  await engine?.close();
  server = undefined;
  engine = undefined;
  await rm(scratch, { recursive: true, force: true });
});

async function serve(options: EngineOptions = { routing: false, installed: ['whisper-large-v3'] }): Promise<SttServer> {
  engine = createEngine({ ...loadSttConfig({}), workerBinary: FAKE_WORKER, threads: 1 }, options);
  server = await startSttServer({ transcriber: engine.transcriber, router: engine.router, models: engine.models, catalog: engine.catalog, port: 0, host: '127.0.0.1' });
  await engine.transcriber.warmUp();
  return server;
}

async function serveWithWhisper(): Promise<SttServer> {
  const stt = await serve();
  expect((await prepare(stt, 'whisper-large-v3')).status).toBe(200);
  return stt;
}

async function spawnedModels(): Promise<string[]> {
  const text = await readFile(argsFile, 'utf8').catch(() => '');
  return text
    .split('\n')
    .filter((line) => line.length > 0)
    .map((line) => line.split(' ')[1] ?? '');
}

async function whisperSpawns(): Promise<number> {
  return (await spawnedModels()).filter((model) => model === WHISPER_PATH).length;
}

function transcribe(stt: SttServer, query: string, samples = TWO_SECONDS): Promise<TextReply> {
  return send(stt, `/transcribe?${query}`, { body: pcm(samples) }) as Promise<TextReply>;
}

function prepare(stt: SttServer, model: string): Promise<Reply> {
  return send(stt, `/prepare?model=${model}`);
}

async function inferences(file: string): Promise<string[]> {
  const text = await readFile(file, 'utf8').catch(() => '');
  return text.split('\n').filter((line) => line.length > 0);
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function workerOf(reply: Reply): string {
  return ((reply.body as { text?: string }).text ?? '').split(':')[0] ?? '';
}

describe('selectable transcription models', () => {
  it('lists the default and the Whisper model with their availability', async () => {
    const present = await serve();

    expect((await send(present, '/capabilities', { method: 'GET' })).body).toMatchObject({ transcriptionModels: catalogOptions(['whisper-large-v3']) });
    await present.stop();
    await engine?.close();

    const missing = await serve({ routing: false });
    expect((await send(missing, '/capabilities', { method: 'GET' })).body).toMatchObject({ transcriptionModels: catalogOptions() });
  });

  it('serves a request without a model and one naming the default from the resident default worker', async () => {
    const stt = await serve();

    const implicit = await transcribe(stt, 'language=sk');
    const explicit = await transcribe(stt, 'language=sk&model=parakeet-ultra');

    expect(implicit.body.text).toMatch(/^\d+:sk:32000$/);
    expect(workerOf(explicit)).toBe(workerOf(implicit));
    expect(await whisperSpawns()).toBe(0);
  });

  it('answers 400 for an unknown model and 409 for a model whose file is missing', async () => {
    const stt = await serve({ routing: false });

    for (const model of ['whisper', 'Whisper-Large-V3', '', 'canary-1b-v2']) {
      expect(await transcribe(stt, `language=sk&model=${encodeURIComponent(model)}`), model).toEqual({ status: 400, body: { error: 'unknown model' } });
    }
    expect(await transcribe(stt, 'language=sk&model=whisper-large-v3')).toEqual({ status: 409, body: { error: 'model unavailable' } });
    expect(await whisperSpawns()).toBe(0);
    expect((await transcribe(stt, 'language=sk')).status).toBe(200);
  });

  it('answers model loading at once for a Whisper request before the load and starts the load', async () => {
    const stt = await serve();
    vi.stubEnv('FAKE_WORKER_LOAD_DELAY_MS', '300');

    expect(await transcribe(stt, 'language=sk&model=whisper-large-v3')).toEqual({ status: 503, body: { error: 'model loading' } });
    await expect.poll(whisperSpawns, { interval: 10 }).toBe(1);
    expect(await prepare(stt, 'whisper-large-v3')).toEqual({ status: 200, body: { status: 'ready' } });
    expect((await transcribe(stt, 'language=sk&model=whisper-large-v3')).body.text).toMatch(/^\d+:sk:32000$/);
    expect(await whisperSpawns()).toBe(1);
  });

  it('loads Whisper on first use only and keeps it resident beside the default model', async () => {
    const stt = await serve();
    expect(await whisperSpawns()).toBe(0);

    expect(await prepare(stt, 'whisper-large-v3')).toEqual({ status: 200, body: { status: 'ready' } });
    const first = await transcribe(stt, 'language=sk&model=whisper-large-v3');
    const second = await transcribe(stt, 'language=en&model=whisper-large-v3');
    const parakeet = await transcribe(stt, 'language=sk');

    expect(first).toEqual({ status: 200, body: { text: expect.stringMatching(/^\d+:sk:32000$/) as unknown } });
    expect(second.body.text).toBe(`${workerOf(first)}:en:32000`);
    expect(workerOf(parakeet)).not.toBe(workerOf(first));
    expect(await whisperSpawns()).toBe(1);
    expect(await spawnedModels()).toEqual(['/models/parakeet-ultra-F16.gguf', WHISPER_PATH]);
  });

  it('prepares the default model at once and refuses to prepare an unknown or missing model', async () => {
    const stt = await serve({ routing: false });

    expect(await prepare(stt, 'parakeet-ultra')).toEqual({ status: 200, body: { status: 'ready' } });
    expect(await send(stt, '/prepare')).toEqual({ status: 200, body: { status: 'ready' } });
    expect(await prepare(stt, 'whisper')).toEqual({ status: 400, body: { error: 'unknown model' } });
    expect(await prepare(stt, 'whisper-large-v3')).toEqual({ status: 409, body: { error: 'model unavailable' } });
    expect(await whisperSpawns()).toBe(0);
  });

  it('bypasses language routing and hints the single selected language', async () => {
    const stt = await serveWithWhisper();

    expect(await transcribe(stt, 'language=auto&languages=cs&kind=partial&model=whisper-large-v3')).toEqual({
      status: 200,
      body: { text: expect.stringMatching(/^\d+:cs:32000$/) as unknown, language: 'cs', route: 'direct' },
    });
    expect(await transcribe(stt, 'language=sk&languages=sk&model=whisper-large-v3')).toEqual({ status: 400, body: { error: 'invalid PCM or language' } });
    expect(await transcribe(stt, 'language=auto&languages=sk&model=parakeet-ultra')).toEqual({ status: 409, body: { error: 'languages unavailable' } });
  });

  it('uses the first selection when language identification is unavailable', async () => {
    const stt = await serveWithWhisper();

    expect(await transcribe(stt, 'language=auto&languages=sk,en&model=whisper-large-v3')).toEqual({
      status: 200,
      body: { text: expect.stringMatching(/^\d+:sk:32000$/) as unknown, language: 'sk', route: 'direct' },
    });
  });

  it.each([
    ['en', '0.995', TWO_SECONDS, 'en'],
    ['en', '0.995', 4_000, 'sk'],
    ['en', '0.55', TWO_SECONDS, 'sk'],
    ['es', '0.999', TWO_SECONDS, 'sk'],
  ] as const)('constrains Whisper to sk,en for %s at %s with %i samples', async (top, probability, samples, expected) => {
    vi.stubEnv('FAKE_WORKER_LID_TOP', top);
    vi.stubEnv('FAKE_WORKER_LID_P', probability);
    const stt = await serve({ routing: true, installed: ['whisper-large-v3'] });
    await engine?.warmUpLanguageModels();
    await prepare(stt, 'whisper-large-v3');

    const reply = await transcribe(stt, 'language=auto&languages=sk,en&model=whisper-large-v3', samples);
    expect(reply.body).toEqual({ text: expect.stringMatching(new RegExp(`^\\d+:${expected}:${samples}$`)) as unknown, language: expected, route: 'direct' });
  });

  it('passes the vocabulary to Whisper as it does to the default model', async () => {
    vi.stubEnv('FAKE_WORKER_VOCABULARY', '1');
    const stt = await serveWithWhisper();

    expect(await transcribe(stt, 'language=auto&languages=sk,cs&vocabulary=Kumiba&vocabulary=%C5%BDilina&model=whisper-large-v3')).toEqual({
      status: 200,
      body: { text: '["Kumiba","Žilina"]', language: 'sk', route: 'direct' },
    });
    expect((await transcribe(stt, 'language=sk&vocabulary=Kumiba&model=whisper-large-v3')).body).toEqual({ text: '["Kumiba"]' });
  });

  it('shares one Whisper load between concurrent first requests and keeps the sidecar single-flight', async () => {
    const stt = await serve();
    vi.stubEnv('FAKE_WORKER_LOAD_DELAY_MS', '300');
    vi.stubEnv('FAKE_WORKER_DELAY_MS', '200');

    const loads = await Promise.all([prepare(stt, 'whisper-large-v3'), prepare(stt, 'whisper-large-v3'), transcribe(stt, 'language=sk&model=whisper-large-v3')]);
    const replies = await Promise.all([transcribe(stt, 'language=sk&model=whisper-large-v3'), transcribe(stt, 'language=cs&model=whisper-large-v3')]);

    expect(loads.map((reply) => reply.status)).toEqual([200, 200, 503]);
    expect(replies.map((reply) => reply.status).sort()).toEqual([200, 503]);
    expect(await whisperSpawns()).toBe(1);
  });

  it('keeps the default model serving other devices while Whisper loads', async () => {
    const stt = await serve();
    vi.stubEnv('FAKE_WORKER_LOAD_DELAY_MS', '800');
    let loaded = false;

    const load = prepare(stt, 'whisper-large-v3').then((reply) => {
      loaded = true;
      return reply;
    });
    await expect.poll(whisperSpawns, { interval: 10 }).toBe(1);
    const parakeet = await transcribe(stt, 'language=sk');
    const whisper = await transcribe(stt, 'language=sk&model=whisper-large-v3');

    expect(parakeet.status).toBe(200);
    expect(whisper).toEqual({ status: 503, body: { error: 'model loading' } });
    expect(loaded).toBe(false);
    expect((await load).status).toBe(200);
  });

  it('keeps loading Whisper after the client that asked for it left', async () => {
    const stt = await serve();
    vi.stubEnv('FAKE_WORKER_LOAD_DELAY_MS', '300');
    const { port } = stt.address() as AddressInfo;
    const abandoned = request({ host: '127.0.0.1', port, path: '/prepare?model=whisper-large-v3', method: 'POST' });
    abandoned.on('error', () => undefined);
    abandoned.end();

    await expect.poll(whisperSpawns, { interval: 10 }).toBe(1);
    abandoned.destroy();

    await expect.poll(async () => (await transcribe(stt, 'language=sk&model=whisper-large-v3')).status, { interval: 50, timeout: 3000 }).toBe(200);
    expect(await whisperSpawns()).toBe(1);
  });

  it('loads Whisper again outside the inference slot after its worker was killed', async () => {
    const requestsFile = join(scratch, 'requests.txt');
    vi.stubEnv('FAKE_WORKER_SLOW_SAMPLES', String(TWO_SECONDS));
    vi.stubEnv('FAKE_WORKER_REQUESTS_FILE', requestsFile);
    const stt = await serveWithWhisper();
    const pid = Number(workerOf(await transcribe(stt, 'language=sk&model=whisper-large-v3', 1600)));
    const { port } = stt.address() as AddressInfo;
    const abandoned = request({ host: '127.0.0.1', port, path: '/transcribe?language=sk&model=whisper-large-v3', method: 'POST', headers: { 'content-type': 'application/octet-stream' } });
    abandoned.on('error', () => undefined);
    abandoned.end(Buffer.from(pcm(TWO_SECONDS)));
    await expect.poll(() => inferences(requestsFile), { interval: 10, timeout: 3000 }).toContain(`${pid}:${TWO_SECONDS}`);
    abandoned.destroy();

    await expect.poll(() => isAlive(pid), { interval: 20, timeout: 5000 }).toBe(false);

    expect(await transcribe(stt, 'language=sk&model=whisper-large-v3', 1600)).toEqual({ status: 503, body: { error: 'model loading' } });
    expect(await prepare(stt, 'whisper-large-v3')).toEqual({ status: 200, body: { status: 'ready' } });
    expect((await transcribe(stt, 'language=sk&model=whisper-large-v3', 1600)).body.text).toMatch(/^\d+:sk:1600$/);
    expect(await whisperSpawns()).toBe(2);
  }, 10_000);

  it('answers 502 when Whisper fails to load and loads it again on the next request', async () => {
    const errors: string[] = [];
    engine = createEngine({ ...loadSttConfig({}), workerBinary: FAKE_WORKER, threads: 1 }, { routing: false, installed: ['whisper-large-v3'] });
    const { transcriber, router, models, catalog } = engine;
    server = await startSttServer({ transcriber, router, models, catalog, port: 0, host: '127.0.0.1', onError: (code) => errors.push(code) });
    await engine.transcriber.warmUp();
    vi.stubEnv('FAKE_WORKER_LOAD', 'fail');

    expect(await prepare(server, 'whisper-large-v3')).toEqual({ status: 502, body: { error: 'model failed to load' } });
    expect(errors).toEqual(['502']);
    expect((await transcribe(server, 'language=sk')).status).toBe(200);

    vi.stubEnv('FAKE_WORKER_LOAD', '');
    expect(await prepare(server, 'whisper-large-v3')).toEqual({ status: 200, body: { status: 'ready' } });
    expect((await transcribe(server, 'language=sk&model=whisper-large-v3')).body.text).toMatch(/^\d+:sk:32000$/);
    expect(await whisperSpawns()).toBe(2);
  });

  it('keeps the Whisper model available on the per-call CLI engine', () => {
    engine = createEngine(loadSttConfig({ STT_ENGINE: 'cli' }), { routing: false, installed: ['whisper-large-v3'] });

    expect(engine.catalog.report()).toEqual(catalogOptions(['whisper-large-v3']));
  });
});
