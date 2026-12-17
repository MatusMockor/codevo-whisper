import { createHash, type Hash } from 'node:crypto';
import { createReadStream } from 'node:fs';

const HASH_BUFFER_BYTES = 1024 * 1024;

export async function hashFile(file: string, hash: Hash = createHash('sha256')): Promise<Hash> {
  for await (const chunk of createReadStream(file, { highWaterMark: HASH_BUFFER_BYTES })) {
    hash.update(chunk as Buffer);
  }
  return hash;
}
