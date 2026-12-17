import { canPolish, isAiConfigured } from '../../shared/ai';
import { preferredSpellings } from '../../shared/custom-words';
import type { Polished, PolishRequest } from '../ai/polish';
import type { AudioCapture } from '../audio/audio-capture';
import type { EngineSelector } from '../engines/engine-selector';
import type { DictationOptions, EngineDictation, EngineUnavailableReason, Preparation, PreparedEngine, TranscriptUpdate } from '../engines/transcription-engine';
import { EngineUnavailableError, TranscriptionFailedError } from '../engines/transcription-engine';
import type { AppTarget, FieldContext, InputHelper, TargetCapture } from '../helper/input-helper';
import type { StopReason } from '../hotkey/hotkey-service';
import type { InsertionOutcome, InsertionService } from '../insertion/insertion-service';
import { pcmDurationMs } from '../../shared/pcm';
import type { LastTranscript } from '../insertion/last-transcript';
import { isSameTarget } from '../insertion/same-target';
import { sanitizeInsertionText } from '../insertion/sanitize-insertion-text';
import type { SerialQueue } from '../insertion/serial-queue';
import type { Logger } from '../logging/logger';
import type { SettingsStore } from '../settings/settings-store';
import type { EngineConditions } from '../../shared/engine-routing';
import type { LiveText, OverlayState, OverlayTarget } from '../../shared/overlay-contract';
import type { MicrophoneSetting } from '../../shared/settings';
import type { LanguageSelection } from '../../shared/dictation-languages';
import { sameSelection } from '../engines/local-language';
import type { RecordingAudioLease, RecordingAudioSettings } from '../../shared/recording-audio';
import { FrameRelay } from './frame-relay';
import { LiveTranscript } from './live-transcript';
import { errorState, failureState, insertionState, languageChip, MESSAGES, readinessError, withPolishNotice, withRetry } from './overlay-messages';
import { processFinalTranscript, type TranscriptSettings } from './process-final-transcript';

export type SessionOverlay = {
  owns(session: DictationSession): boolean;
  show(session: DictationSession, state: OverlayState): void;
  flash(session: DictationSession, state: OverlayState): void;
  hide(session: DictationSession): void;
};

export type DictationSessionDeps = {
  capture: AudioCapture;
  engines: Pick<EngineSelector, 'prepare'>;
  capabilities(): Promise<EngineConditions>;
  insertion: Pick<InsertionService, 'insert'>;
  lastTranscript: LastTranscript;
  helper: Pick<InputHelper, 'frontmost' | 'focusedElement' | 'beginRecordingAudio' | 'captureTarget' | 'releaseTarget' | 'targetContext'>;
  appIcon?: (path: string) => Promise<string | null>;
  settings: Pick<SettingsStore, 'get'>;
  overlay: SessionOverlay;
  abandon(session: DictationSession): void;
  uncancellable(session: DictationSession): void;
  transcribed(text: string, pcm: Uint8Array): void;
  failed(pcm: Uint8Array): boolean;
  polish(request: PolishRequest, signal: AbortSignal): Promise<Polished>;
  captureLane: SerialQueue;
  pipeline: SerialQueue;
  clock: () => number;
  logger: Logger;
};

type Phase = 'recording' | 'finishing' | 'delivering' | 'done';
type TerminalState = Extract<OverlayState, { kind: 'inserted' | 'copied' | 'blocked' | 'error' }>;
type ErrorState = Extract<TerminalState, { kind: 'error' }>;
type TransientState = Extract<OverlayState, { kind: 'recording' | 'processing' }>;
type TerminalIntent =
  | { kind: 'result'; state: TerminalState }
  | { kind: 'abandoned'; state: ErrorState }
  | { kind: 'cancelled' }
  | { kind: 'shutdown' };
type Presentation =
  | { kind: 'none' }
  | { kind: 'hide' }
  | { kind: 'show'; state: TransientState }
  | { kind: 'flash'; state: TerminalState };

type ShownTarget = { name: string; icon?: string; lock: { captureId: string; locked: boolean } | null };

type ProcessingNotice = Extract<OverlayState, { kind: 'processing' }>['notice'];

const TRANSCRIBED_REASONS: ReadonlySet<StopReason> = new Set(['released', 'toggled', 'max-duration']);

const NOT_READY: Preparation = { ready: false };

const NO_CAPABILITIES: EngineConditions = Object.freeze({ localReady: false, serverReady: false, serverOffline: false, serverOff: false, serverRepair: false });

export class DictationSession {
  private phase: Phase = 'recording';
  private readonly startedAt: number;
  private readonly languages: LanguageSelection;
  private transcriptSettings: TranscriptSettings;
  private readonly partials: boolean;
  private spoken: LanguageSelection;
  private readonly polishChip: boolean;
  private polishOn: boolean;
  private polishStop: AbortController | null = null;
  private readonly stream = new AbortController();
  private readonly live: LiveTranscript | null;
  private lastLevel = 0;
  private notice: ProcessingNotice;
  private readonly microphones: readonly MicrophoneSetting[];
  private readonly controller = new AbortController();
  private readonly aborted = new Promise<null>((resolve) => this.controller.signal.addEventListener('abort', () => resolve(null), { once: true }));
  private fallbackDevice: string | null = null;
  private target: Promise<AppTarget | null> = Promise.resolve(null);
  private readiness: Promise<Preparation> = Promise.resolve(NOT_READY);
  private opened: Promise<boolean> = Promise.resolve(false);
  private readonly relay = new FrameRelay();
  private dictation: EngineDictation | null = null;
  private prepared: PreparedEngine | null = null;
  private unsubscribeFrames: () => void = () => undefined;
  private readonly audioSettings: RecordingAudioSettings;
  private audio: RecordingAudioLease | null = null;
  private restoreError: ErrorState | null = null;
  private microphoneOpened = false;
  private closing: Promise<Uint8Array> | null = null;
  private intent: TerminalIntent | null = null;
  private cleanupDone = false;
  private flashed: TerminalState | null = null;
  private shownTarget: ShownTarget | null = null;
  private capture: Promise<TargetCapture | null> = Promise.resolve(null);
  private fieldContext: Promise<FieldContext | null> | null = null;
  private delivery: Promise<unknown> = Promise.resolve();
  private released: Promise<void> | null = null;

  constructor(private readonly deps: DictationSessionDeps) {
    this.startedAt = deps.clock();
    const { languages, microphones, overlay, customWords, removeFillerWords, appendTrailingSpace } = deps.settings.get();
    this.languages = languages;
    this.spoken = languages;
    this.transcriptSettings = Object.freeze({ languages, customWords: Object.freeze([...customWords]), removeFillerWords, appendTrailingSpace });
    this.partials = overlay === 'live';
    this.polishChip = isAiConfigured(deps.settings.get());
    this.polishOn = canPolish(deps.settings.get());
    this.live = this.partials ? new LiveTranscript() : null;
    this.microphones = microphones;
    const { muteWhileRecording, audioFeedback, feedbackOutputId, feedbackVolume } = deps.settings.get();
    this.audioSettings = { muteWhileRecording, audioFeedback, feedbackOutputId, feedbackVolume };
  }

  begin(): void {
    this.showRecording();
    this.prepare();
    this.capture = this.target.then(() => this.deps.helper.captureTarget()).catch((error: unknown) => {
      this.deps.logger.error('The dictation target could not be captured', error);
      return null;
    });
    void this.showTarget();
    this.opened = this.openMicrophone();
  }

  async replay(pcm: Uint8Array): Promise<void> {
    this.phase = 'finishing';
    this.closing = Promise.resolve(pcm);
    this.cleanupDone = true;
    this.relay.push(pcm);
    this.showProcessing();
    this.prepare();
    await this.transcribeRecording(pcm);
  }

  level(rms: number): void {
    if (this.phase !== 'recording') {
      return;
    }
    this.lastLevel = Math.max(0, Math.min(1, rms));
    this.showRecording();
  }

  toggleLock(): void {
    const lock = this.shownTarget?.lock ?? null;
    if (this.phase !== 'recording' || lock === null) return;
    lock.locked = !lock.locked;
    this.showRecording();
  }

  async finish(reason: StopReason): Promise<void> {
    if (this.phase !== 'recording') {
      await this.stopCapture();
      return;
    }
    if (!TRANSCRIBED_REASONS.has(reason)) {
      await this.chooseTerminal({ kind: 'cancelled' });
      return;
    }
    this.phase = 'finishing';
    this.transcriptSettings = Object.freeze({ ...this.transcriptSettings, languages: this.spoken });
    this.notice = reason === 'max-duration' ? 'limit-reached' : undefined;
    this.showProcessing();
    const pcm = await this.stopCapture();
    if (!(await this.opened)) {
      await this.chooseTerminal({ kind: 'abandoned', state: errorState(MESSAGES.microphone) });
      return;
    }
    await this.transcribeRecording(pcm);
  }

  private async transcribeRecording(pcm: Uint8Array): Promise<void> {
    const readiness = await Promise.race([this.readiness, this.aborted]);
    if (readiness === null) {
      return;
    }
    if (!readiness.ready) {
      await this.chooseTerminal({ kind: 'result', state: await this.readinessError(readiness.reason) });
      return;
    }
    const dictation = sameSelection(this.spoken, this.languages) ? this.startDictation(readiness.engine) : await this.respoken(pcm);
    if (dictation === null) return;
    const transcription = this.transcribe(dictation, pcm);
    await this.deps.pipeline.run(() => this.transcribeAndInsert(transcription, pcm));
  }

  discard(): void {
    if (this.phase !== 'recording' && this.phase !== 'finishing') return;
    this.chooseTerminal({ kind: 'cancelled' }).catch((error: unknown) => {
      this.deps.logger.error('The cancelled dictation could not be closed', error);
    });
  }

  cancel(): Promise<void> {
    return this.chooseTerminal({ kind: 'shutdown' });
  }

  togglePolish(): void {
    if (!this.polishChip || (this.phase !== 'recording' && this.phase !== 'finishing')) return;
    this.polishOn = !this.polishOn;
    if (!this.polishOn) this.polishStop?.abort();
    if (this.phase === 'recording') {
      this.showRecording();
      return;
    }
    this.showProcessing();
  }

  cycleLanguage(): void {
    if (this.phase !== 'recording') return;
    const options: LanguageSelection[] = [{ mode: 'auto', selected: this.languages.selected }, ...this.languages.selected.map((code) => ({ mode: 'selected' as const, selected: [code] }))];
    const current = options.findIndex((option) => sameSelection(option, this.spoken));
    this.spoken = options[(current + 1) % options.length] ?? this.languages;
    this.showRecording();
  }

  private prepare(): void {
    this.target = this.deps.helper.frontmost().catch((error: unknown) => {
      this.deps.logger.error('The insertion target could not be read', error);
      return null;
    });
    void this.target.then(() => this.deps.helper.focusedElement()).catch(() => undefined);
    this.readiness = this.deps.engines.prepare(this.deps.settings.get().engineOrder).catch((error: unknown) => {
      this.deps.logger.error('The engine readiness check failed', error);
      return NOT_READY;
    });
    void this.readiness.then((readiness) => this.onPrepared(readiness));
  }

  private async openMicrophone(): Promise<boolean> {
    let acquiringAudio = true;
    try {
      const started = await this.deps.captureLane.run(async () => {
        if (this.phase !== 'recording') return null;
        this.audio = await this.deps.helper.beginRecordingAudio(this.audioSettings);
        acquiringAudio = false;
        if (this.phase !== 'recording') {
          await this.finishAudio(false);
          return null;
        }
        this.unsubscribeFrames = this.deps.capture.onFrame((pcm) => this.relay.push(pcm));
        try {
          const started = await this.deps.capture.start(this.microphones);
          this.microphoneOpened = true;
          return started;
        } catch (error) {
          this.unsubscribeFrames();
          await this.finishAudio(false);
          throw error;
        }
      });
      if (started === null) return false;
      this.noteFallback(started.fallback);
      return true;
    } catch (error) {
      this.deps.logger.error('The microphone could not be started', error);
      if (this.phase === 'recording') {
        await this.chooseTerminal({ kind: 'abandoned', state: errorState(acquiringAudio ? MESSAGES.recordingAudio : MESSAGES.microphone) });
      }
      return false;
    }
  }

  private async showTarget(): Promise<void> {
    const target = await this.target;
    const capture = await this.capture;
    const lockable = capture !== null && target !== null && target.name !== '' && isSameTarget(capture.target, target);
    if (!lockable) this.releaseCapture();
    if (target === null || target.name === '') return;
    const shown: ShownTarget = { name: target.name, lock: lockable ? { captureId: capture.captureId, locked: false } : null };
    this.shownTarget = shown;
    this.refreshRecording();
    const iconPath = lockable ? capture.iconPath : null;
    if (iconPath === null || this.deps.appIcon === undefined) return;
    const icon = await this.deps.appIcon(iconPath).catch((error: unknown) => {
      this.deps.logger.error('The target app icon could not be read', error);
      return null;
    });
    if (icon === null) return;
    shown.icon = icon;
    this.refreshRecording();
  }

  private refreshRecording(): void {
    if (this.phase === 'recording') this.showRecording();
  }

  private noteFallback(fallback: boolean): void {
    if (!fallback) {
      return;
    }
    this.fallbackDevice = this.microphones[0]?.label ?? '';
    this.level(0);
  }

  private async onPrepared(readiness: Preparation): Promise<void> {
    if (readiness.ready) {
      try {
        this.adopt(readiness.engine);
      } catch (error) {
        this.deps.logger.error('The prepared engine could not start', error);
        await this.chooseTerminal({ kind: 'abandoned', state: await this.failure(error) });
      }
      return;
    }
    if (this.phase !== 'recording') {
      return;
    }
    const state = await this.readinessError(readiness.reason);
    if (this.phase !== 'recording') {
      return;
    }
    await this.chooseTerminal({ kind: 'abandoned', state });
  }

  private adopt(engine: PreparedEngine): void {
    if (this.controller.signal.aborted || this.phase === 'done') {
      engine.release();
      return;
    }
    this.startDictation(engine);
  }

  private startDictation(engine: PreparedEngine): EngineDictation {
    if (this.dictation !== null) {
      return this.dictation;
    }
    this.prepared = engine;
    const dictation = engine.start(this.dictationOptions());
    this.dictation = dictation;
    this.relay.attach(dictation);
    return dictation;
  }

  private dictationOptions(): DictationOptions {
    const options: DictationOptions = { languages: this.languages, vocabulary: preferredSpellings(this.transcriptSettings.customWords), signal: AbortSignal.any([this.controller.signal, this.stream.signal]), partials: this.partials };
    if (this.live === null) {
      return options;
    }
    return { ...options, onTranscript: (update) => this.onTranscript(update) };
  }

  private onTranscript(update: TranscriptUpdate): void {
    if (this.live === null) {
      return;
    }
    this.live.apply(update);
    if (this.phase === 'recording') {
      this.showRecording();
      return;
    }
    if (this.phase === 'finishing') {
      this.showProcessing();
    }
  }

  private releaseEngine(): void {
    this.relay.drop();
    if (this.dictation !== null || this.prepared === null) {
      return;
    }
    this.prepared.release();
  }

  private chooseTerminal(next: TerminalIntent): Promise<void> {
    if (this.intent !== null && next.kind !== 'shutdown') {
      return this.stopCapture().then(() => undefined);
    }
    this.intent = next;
    this.phase = 'done';
    this.deps.uncancellable(this);
    const closing = this.stopCapture();
    if (next.kind !== 'result') {
      this.controller.abort();
      this.releaseEngine();
    }
    this.present();
    if (next.kind === 'abandoned') this.deps.abandon(this);
    this.releaseCapture();
    return closing.then(() => undefined);
  }

  private releaseCapture(): void {
    this.released ??= Promise.all([this.capture, this.delivery])
      .then(async ([capture]) => {
        if (capture !== null) await this.deps.helper.releaseTarget(capture.captureId);
      })
      .catch((error: unknown) => {
        this.deps.logger.error('The dictation target could not be released', error);
      });
  }

  private stopCapture(): Promise<Uint8Array> {
    return this.closing ??= this.deps.captureLane
      .run(async () => {
        let pcm: Uint8Array = new Uint8Array(0);
        try {
          if (this.microphoneOpened) pcm = await this.deps.capture.stop();
        } catch (error) {
          this.deps.logger.error('The recording could not be stopped', error);
        } finally {
          this.unsubscribeFrames();
          await this.finishAudio(this.microphoneOpened && this.intent?.kind !== 'shutdown');
        }
        this.cleanupDone = true;
        this.present();
        return pcm;
      });
  }

  private async finishAudio(playStop: boolean): Promise<void> {
    const audio = this.audio;
    this.audio = null;
    if (audio === null) return;
    await audio.finish({ playStop }).catch((error: unknown) => {
      this.deps.logger.error('The recording audio could not be restored', error);
      this.restoreError ??= errorState(MESSAGES.recordingAudio);
      this.present();
    });
  }

  private async transcribeAndInsert(transcription: Promise<string | null>, pcm: Uint8Array): Promise<void> {
    const rawText = await transcription;
    if (this.controller.signal.aborted) return;
    if (rawText === null) {
      return;
    }
    const { text, failure } = await this.finalText(rawText);
    if (this.controller.signal.aborted) return;
    if (text === '') {
      await this.chooseTerminal({ kind: 'result', state: errorState(MESSAGES.nothingHeard) });
      return;
    }
    if (!this.cross()) return;
    const target = await this.target;
    const outcome = await this.insert(text, target);
    this.remember(text, pcmDurationMs(pcm));
    this.deps.transcribed(text, pcm);
    await this.chooseTerminal({ kind: 'result', state: withPolishNotice(insertionState(outcome, target?.name ?? ''), failure) });
  }

  private async transcribe(dictation: EngineDictation, pcm: Uint8Array): Promise<string | null> {
    try {
      return await dictation.finish();
    } catch (error) {
      if (this.controller.signal.aborted) {
        return null;
      }
      this.deps.logger.error('The transcription failed', error);
      const state = await this.failure(error);
      if (this.controller.signal.aborted) return null;
      await this.chooseTerminal({ kind: 'result', state: this.deps.failed(pcm) ? withRetry(state) : state });
      return null;
    }
  }

  private async readinessError(reason: EngineUnavailableReason | undefined): Promise<ErrorState> {
    const capabilities = await this.deps.capabilities().catch((error: unknown) => {
      this.deps.logger.error('The transcription engine capabilities could not be read', error);
      return NO_CAPABILITIES;
    });
    return readinessError(reason, capabilities);
  }

  private async failure(error: unknown): Promise<ErrorState> {
    if (error instanceof EngineUnavailableError) {
      return this.readinessError(error.reason);
    }
    if (!(error instanceof TranscriptionFailedError)) {
      return errorState(MESSAGES.transcriptionFailed);
    }
    const textSoFar = this.finalize(error.textSoFar);
    return failureState(error.reason, textSoFar !== '');
  }

  private async respoken(pcm: Uint8Array): Promise<EngineDictation | null> {
    this.stream.abort();
    this.releaseEngine();
    const preparing = this.deps.engines.prepare(this.deps.settings.get().engineOrder, this.spoken).catch((error: unknown) => {
      this.deps.logger.error('The engine readiness check failed', error);
      return NOT_READY;
    });
    const readiness = await Promise.race([preparing, this.aborted]);
    if (readiness === null) {
      void preparing.then((late) => late.ready && late.engine.release());
      return null;
    }
    if (!readiness.ready) {
      await this.chooseTerminal({ kind: 'result', state: await this.readinessError(readiness.reason) });
      return null;
    }
    try {
      const dictation = readiness.engine.start({ languages: this.spoken, vocabulary: preferredSpellings(this.transcriptSettings.customWords), signal: this.controller.signal });
      dictation.push(pcm);
      return dictation;
    } catch (error) {
      this.deps.logger.error('The chosen language could not be transcribed', error);
      await this.chooseTerminal({ kind: 'result', state: await this.failure(error) });
      return null;
    }
  }

  private async finalText(rawText: string): Promise<Polished> {
    while (this.polishOn) {
      const stop = new AbortController();
      this.polishStop = stop;
      const result = await this.polished(rawText, AbortSignal.any([this.controller.signal, stop.signal]));
      if (!stop.signal.aborted) return result;
    }
    return { text: processFinalTranscript({ text: rawText, settings: this.transcriptSettings }), failure: null };
  }

  private async polished(rawText: string, signal: AbortSignal): Promise<Polished> {
    const processed = processFinalTranscript({ text: rawText, settings: { ...this.transcriptSettings, appendTrailingSpace: false } });
    if (processed === '') return { text: '', failure: null };
    const context = await this.readFieldContext();
    const { text, failure } = await this.deps.polish({ text: processed, words: preferredSpellings(this.transcriptSettings.customWords), context }, signal);
    return { text: sanitizeInsertionText(text, this.transcriptSettings), failure };
  }

  private readFieldContext(): Promise<FieldContext | null> {
    return this.fieldContext ??= this.capture
      .then((capture) => capture && this.deps.helper.targetContext(capture.captureId))
      .catch((error: unknown) => {
        this.deps.logger.error('The text around the cursor could not be read', error);
        return null;
      });
  }

  private finalize(text: string): string {
    return this.remember(processFinalTranscript({ text, settings: this.transcriptSettings }));
  }

  private remember(text: string, durationMs: number | null = null): string {
    if (text !== '') this.deps.lastTranscript.set(text, this.transcriptSettings, durationMs);
    return text;
  }

  private cross(): boolean {
    if (this.controller.signal.aborted || this.phase !== 'finishing') return false;
    this.phase = 'delivering';
    this.deps.uncancellable(this);
    this.showProcessing();
    return true;
  }

  private insert(text: string, target: AppTarget | null): Promise<InsertionOutcome | null> {
    if (this.controller.signal.aborted) {
      return Promise.resolve(null);
    }
    const lock = this.shownTarget?.lock;
    const delivery = this.deps.insertion.insert(text, target, this.transcriptSettings, lock?.locked === true ? lock.captureId : undefined).catch((error: unknown) => {
      this.deps.logger.error('The transcript could not be inserted', error);
      return null;
    });
    this.delivery = delivery;
    return delivery;
  }

  private decision(transient: TransientState | null): Presentation {
    const intent = this.intent;
    if (intent?.kind === 'shutdown') return { kind: 'none' };
    if (this.restoreError !== null) return { kind: 'flash', state: this.restoreError };
    if (intent?.kind === 'result' || intent?.kind === 'abandoned') {
      return { kind: 'flash', state: intent.state };
    }
    if (intent?.kind === 'cancelled') return { kind: this.cleanupDone ? 'hide' : 'none' };
    return transient === null ? { kind: 'none' } : { kind: 'show', state: transient };
  }

  private present(transient: TransientState | null = null): void {
    const decision = this.decision(transient);
    if (decision.kind === 'none' || !this.deps.overlay.owns(this)) return;
    if (decision.kind === 'flash') {
      if (this.flashed === decision.state) return;
      this.flashed = decision.state;
      this.deps.overlay.flash(this, decision.state);
      return;
    }
    if (decision.kind === 'hide') {
      this.deps.overlay.hide(this);
      return;
    }
    this.deps.overlay.show(this, decision.state);
  }

  private showRecording(): void {
    const state = { kind: 'recording', elapsedMs: this.deps.clock() - this.startedAt, level: this.lastLevel, languageChip: languageChip(this.spoken), ...this.polishState() } as const;
    const withDevice = this.fallbackDevice === null ? state : { ...state, fallbackDevice: this.fallbackDevice };
    const target = this.overlayTarget();
    this.present(this.withLive(target === null ? withDevice : { ...withDevice, target }));
  }

  private overlayTarget(): OverlayTarget | null {
    if (this.shownTarget === null) return null;
    const { name, icon, lock } = this.shownTarget;
    const view: OverlayTarget = { name, lock: lock === null ? 'unavailable' : lock.locked ? 'locked' : 'unlocked' };
    return icon === undefined ? view : { ...view, icon };
  }

  private showProcessing(): void {
    const state = { kind: 'processing', ...(this.notice === undefined ? {} : { notice: this.notice }), ...this.polishState() } as const;
    this.present(this.withLive(this.phase === 'delivering' ? { ...state, delivering: true as const } : state));
  }

  private polishState(): { polish?: boolean } {
    return this.polishChip ? { polish: this.polishOn } : {};
  }

  private withLive<T extends OverlayState>(state: T): T | (T & { live: LiveText }) {
    if (this.live === null) {
      return state;
    }
    return { ...state, live: sameSelection(this.spoken, this.languages) ? this.live.view() : { confirmed: '', tentative: '' } };
  }
}
