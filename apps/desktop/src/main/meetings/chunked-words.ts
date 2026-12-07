import { AdaptiveVad, decodePcm16le, DEFAULT_MS_PER_OVERLAP_WORD, isWorthTranscribing, PCM_BYTES_PER_SAMPLE, samplesToMs, Segmenter, TranscriptAssembler, type Segment } from '@codevo-whisper/audio';
import type { Word } from '../../shared/meetings';

function segments(samples: Int16Array): Segment[] {
  const segmenter = new Segmenter();
  const cut = new AdaptiveVad().process(samples).flatMap((frame) => segmenter.onFrame(frame) ?? []);
  const last = segmenter.finish(samples.length);
  return last === undefined ? cut : [...cut, last];
}

function spread(text: string, { startSample, leadInSamples, endSample }: Segment): Word[] {
  const texts = text.split(/\s+/).filter((word) => word !== '');
  const t0Ms = samplesToMs(startSample + leadInSamples);
  const step = (samplesToMs(endSample) - t0Ms) / texts.length;
  return texts.map((word, index) => ({ t0Ms: Math.round(t0Ms + index * step), t1Ms: Math.round(t0Ms + (index + 1) * step), text: word }));
}

export async function chunkedWords(pcm: Uint8Array, transcribe: (chunk: Uint8Array) => Promise<string>): Promise<Word[]> {
  const assembler = new TranscriptAssembler(DEFAULT_MS_PER_OVERLAP_WORD);
  const words: Word[] = [];
  for (const segment of segments(decodePcm16le(pcm))) {
    assembler.commit(segment);
    const text = isWorthTranscribing(segment) ? await transcribe(pcm.subarray(segment.startSample * PCM_BYTES_PER_SAMPLE, segment.endSample * PCM_BYTES_PER_SAMPLE)) : '';
    for (const final of assembler.acceptFinal(segment.id, text)) {
      words.push(...spread(final.text, segment));
    }
  }
  return words;
}
