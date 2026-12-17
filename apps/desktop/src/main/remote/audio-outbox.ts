export const MIN_FRAME_BYTES = 640;
export const MAX_FRAME_BYTES = 32_000;

function even(bytes: number): number {
  return bytes - (bytes % 2);
}

export class AudioOutbox {
  private chunks: Uint8Array[] = [];
  private head = 0;
  private totalBytes = 0;

  append(pcm: Uint8Array): void {
    if (pcm.byteLength === 0) {
      return;
    }
    this.chunks.push(pcm);
    this.totalBytes += pcm.byteLength;
  }

  reset(pcm: Uint8Array): void {
    this.chunks = [];
    this.head = 0;
    this.totalBytes = 0;
    this.append(pcm);
  }

  putBack(frames: readonly Uint8Array[]): void {
    if (frames.length === 0) {
      return;
    }
    const rest = this.head === 0 ? this.chunks : this.chunks.slice(this.head);
    this.chunks = [...frames, ...rest];
    this.head = 0;
    for (const frame of frames) {
      this.totalBytes += frame.byteLength;
    }
  }

  take(final: boolean): Uint8Array[] {
    const frames: Uint8Array[] = [];
    while (this.totalBytes >= MIN_FRAME_BYTES) {
      const size = even(Math.min(MAX_FRAME_BYTES, this.totalBytes));
      frames.push(this.read(size));
    }
    if (!final) {
      this.compact();
      return frames;
    }
    const tailSize = even(this.totalBytes);
    if (tailSize > 0) {
      frames.push(this.read(tailSize));
    }
    this.chunks = [];
    this.head = 0;
    this.totalBytes = 0;
    return frames;
  }

  private read(size: number): Uint8Array {
    const first = this.chunks[this.head]!;
    if (first.byteLength === size) {
      this.head += 1;
      this.totalBytes -= size;
      return first;
    }
    if (first.byteLength > size) {
      const slice = first.subarray(0, size);
      this.chunks[this.head] = first.subarray(size);
      this.totalBytes -= size;
      return slice;
    }
    const out = new Uint8Array(size);
    let offset = 0;
    while (offset < size) {
      const chunk = this.chunks[this.head]!;
      const take = Math.min(chunk.byteLength, size - offset);
      out.set(take === chunk.byteLength ? chunk : chunk.subarray(0, take), offset);
      offset += take;
      if (take === chunk.byteLength) {
        this.head += 1;
        continue;
      }
      this.chunks[this.head] = chunk.subarray(take);
    }
    this.totalBytes -= size;
    return out;
  }

  private compact(): void {
    if (this.head === 0) {
      return;
    }
    if (this.head >= this.chunks.length) {
      this.chunks = [];
      this.head = 0;
      return;
    }
    if (this.head >= 32) {
      this.chunks = this.chunks.slice(this.head);
      this.head = 0;
    }
  }
}
