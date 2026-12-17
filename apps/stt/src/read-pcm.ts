import type { IncomingMessage } from 'node:http';

export const MIN_PCM_BYTES = 640;
export const MAX_PCM_BYTES = 960_000;

export type PcmBody = { kind: 'ok'; pcm: Uint8Array } | { kind: 'too-long' } | { kind: 'invalid' } | { kind: 'aborted' };

async function collectKnownLength(request: IncomingMessage, expected: number): Promise<PcmBody> {
  const buffer = Buffer.allocUnsafe(expected);
  let offset = 0;
  for await (const chunk of request) {
    const bytes = chunk as Buffer;
    if (offset + bytes.length > MAX_PCM_BYTES) {
      return { kind: 'too-long' };
    }
    if (offset + bytes.length > expected) {
      const rest: Buffer[] = [buffer.subarray(0, offset), bytes];
      let total = offset + bytes.length;
      for await (const more of request) {
        const next = more as Buffer;
        total += next.length;
        if (total > MAX_PCM_BYTES) {
          return { kind: 'too-long' };
        }
        rest.push(next);
      }
      if (total < MIN_PCM_BYTES || total % 2 !== 0) {
        return { kind: 'invalid' };
      }
      return { kind: 'ok', pcm: Buffer.concat(rest, total) };
    }
    bytes.copy(buffer, offset);
    offset += bytes.length;
  }
  if (offset < MIN_PCM_BYTES || offset % 2 !== 0) {
    return { kind: 'invalid' };
  }
  return { kind: 'ok', pcm: offset === expected ? buffer : buffer.subarray(0, offset) };
}

async function collect(request: IncomingMessage): Promise<PcmBody> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of request) {
    const buffer = chunk as Buffer;
    total += buffer.length;
    if (total > MAX_PCM_BYTES) {
      return { kind: 'too-long' };
    }
    chunks.push(buffer);
  }
  if (total < MIN_PCM_BYTES || total % 2 !== 0) {
    return { kind: 'invalid' };
  }
  return { kind: 'ok', pcm: chunks.length === 1 ? chunks[0]! : Buffer.concat(chunks, total) };
}

export async function readPcm(request: IncomingMessage): Promise<PcmBody> {
  const rawLength = request.headers['content-length'];
  const declared = rawLength === undefined ? Number.NaN : Number(rawLength);
  if (Number.isFinite(declared)) {
    if (declared > MAX_PCM_BYTES) {
      return { kind: 'too-long' };
    }
    if (declared < MIN_PCM_BYTES || declared % 2 !== 0) {
      return { kind: 'invalid' };
    }
  }
  try {
    return Number.isInteger(declared) && declared >= MIN_PCM_BYTES ? await collectKnownLength(request, declared) : await collect(request);
  } catch {
    return { kind: 'aborted' };
  }
}
