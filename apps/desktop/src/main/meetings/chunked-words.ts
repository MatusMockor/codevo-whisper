import { AdaptiveVad, decodePcm16le, mayHoldSpeech, PCM_BYTES_PER_SAMPLE, samplesToMs, Segmenter, type Segment } from '@codevo-whisper/audio';
import type { Word } from '../../shared/meetings';

const CHUNK_LEAD_IN = { overlapMs: 20, preRollMs: 20 };

function speechChunks(samples: Int16Array): Segment[] {
  const segmenter = new Segmenter(CHUNK_LEAD_IN);
  const chunks = new AdaptiveVad().process(samples).flatMap((frame) => segmenter.onFrame(frame) ?? []);
  const last = segmenter.finish(samples.length);
  return (last === undefined ? chunks : [...chunks, last]).filter(mayHoldSpeech);
}

function spread(text: string, t0Ms: number, t1Ms: number): Word[] {
  const texts = text.split(/\s+/).filter((word) => word !== '');
  const step = (t1Ms - t0Ms) / texts.length;
  return texts.map((word, index) => ({ t0Ms: Math.round(t0Ms + index * step), t1Ms: Math.round(t0Ms + (index + 1) * step), text: word }));
}

export async function chunkedWords(pcm: Uint8Array, transcribe: (chunk: Uint8Array) => Promise<string>): Promise<Word[]> {
  const words: Word[] = [];
  for (const { startSample, endSample } of speechChunks(decodePcm16le(pcm))) {
    const text = await transcribe(pcm.subarray(startSample * PCM_BYTES_PER_SAMPLE, endSample * PCM_BYTES_PER_SAMPLE));
    words.push(...spread(text, samplesToMs(startSample), samplesToMs(endSample)));
  }
  return words;
}
