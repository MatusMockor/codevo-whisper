import { isLanguageCode } from '../languages';
import type { TranscribeLanguage } from '../run-transcribe-cli';
import { TranscribeCliError } from '../transcribe-cli-error';

export type WorkerReplyStatus = 'ok' | 'failed' | 'ready';

export type WorkerReply = { status: WorkerReplyStatus; text: string };

const STATUSES: readonly WorkerReplyStatus[] = ['ok', 'failed', 'ready'];
const HEADER_BYTES = 5;
const MAX_SAMPLES = 30 * 16_000;
const utf8 = new TextDecoder('utf-8', { fatal: true });

export const MAX_VOCABULARY_TERMS = 100;

export function isVocabularyTerm(term: string): boolean {
  return term.length > 0 && [...term].length <= 64 && Buffer.byteLength(term, 'utf8') <= 256 && !/[\p{Cc}\p{Cf}\p{Cs}]/u.test(term);
}

export type BoundedAudio = { samples: number; audio: Uint8Array };

function languageTag(language: TranscribeLanguage): Buffer {
  if (language === 'auto') {
    return Buffer.alloc(0);
  }
  if (!isLanguageCode(language)) {
    throw new RangeError(`unsupported worker language ${JSON.stringify(language)}`);
  }
  return Buffer.from(language, 'ascii');
}

export function boundedAudio(pcm: Uint8Array): BoundedAudio {
  const samples = Math.floor(pcm.length / 2);
  if (samples > MAX_SAMPLES) {
    throw new RangeError(`a worker request holds at most ${MAX_SAMPLES} samples`);
  }
  return { samples, audio: pcm.subarray(0, samples * 2) };
}

function decodeText(bytes: Uint8Array): string {
  try {
    return utf8.decode(bytes);
  } catch {
    throw new TranscribeCliError('exit', 'transcribe worker sent invalid UTF-8');
  }
}

export function encodeWorkerRequestParts(
  language: TranscribeLanguage,
  pcm: Uint8Array,
  vocabulary: readonly string[] = [],
): readonly Uint8Array[] {
  const tag = languageTag(language);
  const { samples, audio } = boundedAudio(pcm);
  if (vocabulary.length === 0) {
    const header = Buffer.allocUnsafe(1 + tag.length + 4);
    header[0] = tag.length;
    tag.copy(header, 1);
    header.writeUInt32LE(samples, 1 + tag.length);
    return [header, audio];
  }
  if (vocabulary.length > MAX_VOCABULARY_TERMS) {
    throw new RangeError('a worker request holds at most 100 vocabulary terms');
  }
  let termsBytes = 0;
  const encodedTerms: Buffer[] = new Array<Buffer>(vocabulary.length);
  for (let index = 0; index < vocabulary.length; index += 1) {
    const term = vocabulary[index]!;
    if (!isVocabularyTerm(term)) {
      throw new RangeError('invalid worker vocabulary term');
    }
    const bytes = Buffer.from(term, 'utf8');
    encodedTerms[index] = bytes;
    termsBytes += 2 + bytes.length;
  }
  const header = Buffer.allocUnsafe(1 + 1 + tag.length + 4 + 1 + termsBytes);
  let offset = 0;
  header[offset++] = 255;
  header[offset++] = tag.length;
  tag.copy(header, offset);
  offset += tag.length;
  header.writeUInt32LE(samples, offset);
  offset += 4;
  header[offset++] = encodedTerms.length;
  for (const bytes of encodedTerms) {
    header.writeUInt16LE(bytes.length, offset);
    offset += 2;
    bytes.copy(header, offset);
    offset += bytes.length;
  }
  return [header, audio];
}

export function encodeWorkerRequest(language: TranscribeLanguage, pcm: Uint8Array, vocabulary: readonly string[] = []): Uint8Array {
  return Buffer.concat(encodeWorkerRequestParts(language, pcm, vocabulary));
}

export class WorkerReplyReader {
  private buffer: Buffer = Buffer.alloc(0);

  constructor(private readonly maxTextBytes: number) {}

  push(chunk: Buffer): WorkerReply[] {
    this.buffer = this.buffer.length === 0 ? chunk : Buffer.concat([this.buffer, chunk]);
    const replies: WorkerReply[] = [];
    for (let reply = this.next(); reply !== null; reply = this.next()) {
      replies.push(reply);
    }
    return replies;
  }

  private next(): WorkerReply | null {
    if (this.buffer.length < HEADER_BYTES) {
      return null;
    }
    const status = STATUSES[this.buffer[0] ?? -1];
    const length = this.buffer.readUInt32LE(1);
    if (status === undefined) {
      throw new TranscribeCliError('exit', 'transcribe worker sent an unknown reply');
    }
    if (length > this.maxTextBytes) {
      throw new TranscribeCliError('output-too-large', `transcript has ${length} bytes, limit is ${this.maxTextBytes}`);
    }
    if (this.buffer.length < HEADER_BYTES + length) {
      return null;
    }
    const text = decodeText(this.buffer.subarray(HEADER_BYTES, HEADER_BYTES + length));
    const remaining = HEADER_BYTES + length;
    this.buffer = remaining === this.buffer.length ? Buffer.alloc(0) : this.buffer.subarray(remaining);
    return { status, text };
  }
}
