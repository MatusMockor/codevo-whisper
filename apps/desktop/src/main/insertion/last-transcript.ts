import type { LastDictation } from '../../shared/ipc-contract';
import { Listeners } from '../helper/listeners';
import { consoleLogger, type Logger } from '../logging/logger';
import { sanitizeInsertionText, type TextSpacing } from './sanitize-insertion-text';

export class LastTranscript {
  private latest: LastDictation | null = null;
  private readonly listeners: Listeners<string>;

  constructor(logger: Logger = consoleLogger) {
    this.listeners = new Listeners(logger, 'A last transcript listener failed');
  }

  set(text: string, options?: TextSpacing, durationMs: number | null = null): void {
    const sanitized = sanitizeInsertionText(text, options);
    if (sanitized === '') {
      return;
    }
    this.latest = { text: sanitized, completedAt: Date.now(), durationMs };
    this.listeners.emit(sanitized);
  }

  get(): string | null {
    return this.latest?.text ?? null;
  }

  snapshot(): LastDictation | null {
    return this.latest;
  }

  onChange(listener: (text: string) => void): () => void {
    return this.listeners.add(listener);
  }
}
