import type { SegmentTranscriber, TranscriptionJob } from '@codevo-whisper/audio';
import { selectedLanguage, type LanguageIdentifier, type LanguageSelection } from '@codevo-whisper/language-routing';
import type { ResidentTranscriber, TranscribeLanguage } from '@codevo-whisper/stt-runner';

export const MIN_JOB_BYTES = 640;
export type LocalContext = { hint: TranscribeLanguage | LanguageSelection; vocabulary?: readonly string[] };

export function skippedJob(pcm: Uint8Array, signal: AbortSignal): Promise<string> | null {
  if (signal.aborted) {
    return Promise.reject(new DOMException('The dictation was cancelled', 'AbortError'));
  }
  if (pcm.byteLength < MIN_JOB_BYTES) {
    return Promise.resolve('');
  }
  return null;
}

export class ResidentSegmentTranscriber implements SegmentTranscriber<LocalContext> {
  constructor(
    private readonly resident: ResidentTranscriber,
    private readonly startup: Promise<void> = Promise.resolve(),
    private readonly identifier: LanguageIdentifier | null = null,
  ) {}

  async transcribe(job: TranscriptionJob<LocalContext>, signal: AbortSignal): Promise<string> {
    const skipped = skippedJob(job.pcm, signal);
    if (skipped !== null) {
      return skipped;
    }
    await this.startup;
    const { hint, vocabulary } = job.context;
    const language = typeof hint === 'string' ? hint : await selectedLanguage(hint, this.identifier, job.pcm, signal);
    return this.resident.transcribe({ pcm: job.pcm, language, ...(vocabulary === undefined ? {} : { vocabulary }), signal });
  }
}
