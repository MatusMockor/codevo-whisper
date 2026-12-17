export const PCM_SAMPLE_RATE = 16_000;
export const PCM_BYTES_PER_SAMPLE = 2;

const LITTLE_ENDIAN = new Uint16Array(new Uint8Array([1, 0]).buffer)[0] === 1;

export function msToSamples(ms: number): number {
  return Math.round((ms * PCM_SAMPLE_RATE) / 1000);
}

export function samplesToMs(samples: number): number {
  return (samples * 1000) / PCM_SAMPLE_RATE;
}

export function decodePcm16le(bytes: Uint8Array): Int16Array {
  const sampleCount = Math.floor(bytes.byteLength / PCM_BYTES_PER_SAMPLE);
  if (LITTLE_ENDIAN) {
    if ((bytes.byteOffset & 1) === 0) {
      return new Int16Array(bytes.buffer, bytes.byteOffset, sampleCount).slice();
    }
    const aligned = new Uint8Array(sampleCount * PCM_BYTES_PER_SAMPLE);
    aligned.set(bytes.subarray(0, aligned.byteLength));
    return new Int16Array(aligned.buffer);
  }
  const samples = new Int16Array(sampleCount);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let index = 0; index < sampleCount; index += 1) {
    samples[index] = view.getInt16(index * PCM_BYTES_PER_SAMPLE, true);
  }
  return samples;
}
