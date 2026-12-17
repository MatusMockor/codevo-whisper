import { assertLanguageSet, type LanguageCode, type LanguageScore } from '../languages';
import { parseProbability, parseRankedScores, type ScoreRow } from '../ranked-scores';
import { boundedAudio } from './worker-frames';

export const LANGUAGE_ID_FRAME = 0xfe;
export const MAX_LANGUAGE_ID_REPLY_BYTES = 2048;

const REPLY_LINE = /^([a-z]{2,3}) (\S+)$/;

function replyRow(line: string): ScoreRow | undefined {
  const match = REPLY_LINE.exec(line);
  if (match === null) {
    return undefined;
  }
  return { code: match[1] ?? '', p: parseProbability(match[2] ?? '') };
}

export function encodeLanguageIdRequestParts(allowed: readonly LanguageCode[], pcm: Uint8Array): readonly Uint8Array[] {
  assertLanguageSet(allowed);
  const { samples, audio } = boundedAudio(pcm);
  let headerBytes = 2 + 4;
  for (const code of allowed) {
    headerBytes += 1 + code.length;
  }
  const header = Buffer.allocUnsafe(headerBytes);
  let offset = 0;
  header[offset++] = LANGUAGE_ID_FRAME;
  header[offset++] = allowed.length;
  for (const code of allowed) {
    header[offset++] = code.length;
    header.write(code, offset, 'ascii');
    offset += code.length;
  }
  header.writeUInt32LE(samples, offset);
  return [header, audio];
}

export function encodeLanguageIdRequest(allowed: readonly LanguageCode[], pcm: Uint8Array): Uint8Array {
  return Buffer.concat(encodeLanguageIdRequestParts(allowed, pcm));
}

export function parseLanguageIdReply(text: string, allowed: readonly LanguageCode[]): LanguageScore[] {
  return parseRankedScores(text, allowed, replyRow, 'language id worker');
}
