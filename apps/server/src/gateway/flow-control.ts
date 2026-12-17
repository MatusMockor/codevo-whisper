import type { IngestionLimits } from './ingestion-limiter';
import type { SecureChannel } from './secure-channel';

export const FLOW_CHECK_MS = 250;
const MAX_FLOW_CHECK_MS = 1_000;

export class FlowControl {
  private paused = false;
  private timer: NodeJS.Timeout | undefined;

  constructor(
    private readonly channel: SecureChannel,
    private readonly availableSeconds: () => number,
    private readonly limits: IngestionLimits,
  ) {}

  update(): void {
    if (this.paused || this.availableSeconds() >= this.limits.pauseBelowSeconds) {
      return;
    }
    this.paused = true;
    this.channel.send({ type: 'flow', paused: true });
    this.schedule();
  }

  dispose(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  private schedule(): void {
    const deficit = Math.max(0, this.limits.resumeAboveSeconds - this.availableSeconds());
    const delayMs = Math.min(MAX_FLOW_CHECK_MS, Math.max(FLOW_CHECK_MS, Math.ceil((deficit / this.limits.realTimeFactor) * 1000)));
    this.timer = setTimeout(() => this.check(), delayMs);
    this.timer.unref();
  }

  private check(): void {
    if (this.availableSeconds() < this.limits.resumeAboveSeconds) {
      this.schedule();
      return;
    }
    this.paused = false;
    this.timer = undefined;
    this.channel.send({ type: 'flow', paused: false });
  }
}
