export const PCM_SAMPLE_RATE = 16_000;
export const PCM_BYTES_PER_SAMPLE = 2;
export const PCM_BYTES_PER_SECOND = PCM_SAMPLE_RATE * PCM_BYTES_PER_SAMPLE;
export const PCM_FRAME_MS = 100;
export const LEVEL_INTERVAL_MS = 50;

const LITTLE_ENDIAN = new Uint16Array(new Uint8Array([1, 0]).buffer)[0] === 1;

function toInt16(sample: number): number {
  const clipped = Math.max(-1, Math.min(1, sample));
  return Math.round(clipped < 0 ? clipped * 0x8000 : clipped * 0x7fff);
}

function windowAverage(input: Float32Array, start: number, end: number): number {
  let sum = 0;
  for (let index = start; index < end; index += 1) {
    sum += input[index] ?? 0;
  }
  return sum / (end - start);
}

export function downsampleFloat32(input: Float32Array, inputRate: number): Int16Array {
  const ratio = inputRate / PCM_SAMPLE_RATE;
  const output = new Int16Array(Math.round(input.length / ratio));
  for (let index = 0; index < output.length; index += 1) {
    const start = Math.floor(index * ratio);
    const end = Math.min(input.length, Math.max(start + 1, Math.floor((index + 1) * ratio)));
    output[index] = toInt16(windowAverage(input, start, end));
  }
  return output;
}

export function encodePcm16le(samples: Int16Array): Uint8Array {
  if (LITTLE_ENDIAN) {
    return new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength);
  }
  const bytes = new Uint8Array(samples.length * PCM_BYTES_PER_SAMPLE);
  const view = new DataView(bytes.buffer);
  for (let index = 0; index < samples.length; index += 1) {
    view.setInt16(index * PCM_BYTES_PER_SAMPLE, samples[index] ?? 0, true);
  }
  return bytes;
}

export function concatPcm(frames: Uint8Array[]): Uint8Array {
  if (frames.length === 0) {
    return new Uint8Array(0);
  }
  if (frames.length === 1) {
    return frames[0]!;
  }
  let total = 0;
  for (let index = 0; index < frames.length; index += 1) {
    total += frames[index]!.byteLength;
  }
  const joined = new Uint8Array(total);
  let offset = 0;
  for (let index = 0; index < frames.length; index += 1) {
    const frame = frames[index]!;
    joined.set(frame, offset);
    offset += frame.byteLength;
  }
  return joined;
}

export function pcmDurationMs(pcm: Uint8Array): number {
  return (pcm.byteLength / PCM_BYTES_PER_SECOND) * 1000;
}
