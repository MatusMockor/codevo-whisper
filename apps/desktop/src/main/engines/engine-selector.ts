import { stopsRoute, type EngineAvailability } from '../../shared/engine-routing';
import type { LanguageSelection } from '../../shared/dictation-languages';
import type { EngineId } from '../../shared/settings';
import type { EngineUnavailableReason, Preparation, TranscriptionEngine } from './transcription-engine';

const NOT_READY: Preparation = { ready: false };

const TERMINAL_REASONS: ReadonlySet<EngineUnavailableReason> = new Set(['server-repair-needed']);

const EAGER_ENGINES: ReadonlySet<EngineId> = new Set(['local']);
const EAGER_FALLBACK_GRACE_MS = 100;

function availability(preparation: Preparation): EngineAvailability {
  if (preparation.ready) {
    return 'ready';
  }
  return preparation.reason !== undefined && TERMINAL_REASONS.has(preparation.reason) ? 'blocked' : 'unavailable';
}

type DeferredPreparation = {
  get(): Promise<Preparation>;
  cancel(): void;
};

type Candidate = { engine: TranscriptionEngine; deferred: DeferredPreparation | null };

function releaseReady(preparation: Promise<Preparation> | null): void {
  void preparation?.then(
    (settled) => {
      if (settled.ready) {
        settled.engine.release();
      }
    },
    () => undefined,
  );
}

function scheduleEager(engine: TranscriptionEngine, selection: LanguageSelection | undefined): DeferredPreparation {
  let started: Promise<Preparation> | null = null;
  let cancelled = false;
  const start = (): Promise<Preparation> => {
    if (started === null) {
      started = engine.prepare(selection);
      started.catch(() => undefined);
    }
    return started;
  };
  const timer = setTimeout(() => {
    if (!cancelled) {
      void start();
    }
  }, EAGER_FALLBACK_GRACE_MS);
  timer.unref();
  return {
    get: () => {
      clearTimeout(timer);
      return start();
    },
    cancel: () => {
      cancelled = true;
      clearTimeout(timer);
      releaseReady(started);
    },
  };
}

export class EngineSelector {
  constructor(private readonly engines: readonly TranscriptionEngine[]) {}

  async prepare(order: readonly EngineId[], selection?: LanguageSelection): Promise<Preparation> {
    const candidates = this.candidates(order, selection);
    let primary: Preparation | null = null;
    for (const [index, candidate] of candidates.entries()) {
      const preparation = await (candidate.deferred !== null ? candidate.deferred.get() : candidate.engine.prepare(selection));
      if (stopsRoute(availability(preparation))) {
        candidates.slice(index + 1).forEach((rest) => rest.deferred?.cancel());
        return preparation;
      }
      primary ??= preparation;
    }
    return primary ?? NOT_READY;
  }

  private candidates(order: readonly EngineId[], selection: LanguageSelection | undefined): Candidate[] {
    return order.flatMap((id, index): Candidate[] => {
      const engine = this.engines.find((candidate) => candidate.id === id);
      if (engine === undefined) {
        return [];
      }
      if (index === 0 || !EAGER_ENGINES.has(id)) {
        return [{ engine, deferred: null }];
      }
      return [{ engine, deferred: scheduleEager(engine, selection) }];
    });
  }
}
