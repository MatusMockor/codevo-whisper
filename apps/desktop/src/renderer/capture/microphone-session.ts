import { PCM_PROCESSOR_NAME, type CaptureMode } from '../../shared/capture-contract';
import type { PcmSink } from '../../shared/pcm-framer';
import { openWithFallback } from './open-with-fallback';
import workletUrl from './pcm-worklet.ts?worker&url';

const FLUSH_TIMEOUT_MS = 1000;

const SINKLESS_CONTEXT: AudioContextOptions & { sinkId: { type: 'none' } } = { sinkId: { type: 'none' } };

type WorkletMessage = { type: 'frame'; pcm: Uint8Array } | { type: 'level'; rms: number } | { type: 'flushed'; pcm: Uint8Array };

type SharedAudioPool = {
  context: AudioContext;
  loaded: Promise<void>;
  active: number;
};

let sharedPool: SharedAudioPool | null = null;
let pendingRelease: Promise<void> = Promise.resolve();

async function acquireSharedContext(): Promise<AudioContext> {
  await pendingRelease;
  if (sharedPool === null || sharedPool.context.state === 'closed') {
    const context = new AudioContext(SINKLESS_CONTEXT);
    const loaded = context.audioWorklet.addModule(workletUrl).catch((error: unknown) => {
      if (sharedPool?.context === context) {
        sharedPool = null;
      }
      void context.close().catch(() => undefined);
      throw error;
    });
    sharedPool = { context, loaded, active: 0 };
  }
  const pool = sharedPool;
  pool.active += 1;
  try {
    await pool.loaded;
    if (pool.context.state !== 'running') {
      await pool.context.resume();
    }
    return pool.context;
  } catch (error) {
    pool.active = Math.max(0, pool.active - 1);
    throw error;
  }
}

async function releaseSharedContext(context: AudioContext): Promise<void> {
  if (sharedPool !== null && sharedPool.context === context) {
    sharedPool.active = Math.max(0, sharedPool.active - 1);
    if (sharedPool.active === 0 && context.state === 'running') {
      await context.suspend().catch(() => undefined);
    }
    return;
  }
  await context.close().catch(() => undefined);
}

function audioConstraints(deviceId: string | null): MediaTrackConstraints {
  const processing = { echoCancellation: false, noiseSuppression: false, autoGainControl: true };
  if (deviceId === null) {
    return processing;
  }
  return { ...processing, deviceId: { exact: deviceId } };
}

function stopTracks(stream: MediaStream): void {
  for (const track of stream.getTracks()) {
    track.stop();
  }
}

function connect(stream: MediaStream, context: AudioContext, mode: CaptureMode, emitLevels: boolean): { source: MediaStreamAudioSourceNode; node: AudioWorkletNode } {
  const node = new AudioWorkletNode(context, PCM_PROCESSOR_NAME, {
    numberOfInputs: 1,
    numberOfOutputs: 1,
    channelCount: 1,
    channelCountMode: 'explicit',
    channelInterpretation: 'speakers',
    processorOptions: { emitFrames: mode === 'record', emitLevels },
  });
  const source = context.createMediaStreamSource(stream);
  source.connect(node);
  node.connect(context.destination);
  return { source, node };
}

export class MicrophoneSession {
  private onFlushed: ((pcm: Uint8Array) => void) | null = null;

  private constructor(
    private readonly stream: MediaStream,
    private readonly context: AudioContext,
    private readonly source: MediaStreamAudioSourceNode,
    private readonly node: AudioWorkletNode,
    private readonly sink: PcmSink,
    readonly fallback: boolean,
  ) {
    node.port.onmessage = (event: MessageEvent<WorkletMessage>) => {
      this.receive(event.data);
    };
  }

  static async open(deviceId: string | null, mode: CaptureMode, sink: PcmSink, emitLevels = true): Promise<MicrophoneSession> {
    const { value: stream, fallback } = await openWithFallback(
      (id) => navigator.mediaDevices.getUserMedia({ audio: audioConstraints(id), video: false }),
      deviceId,
    );
    return MicrophoneSession.attach(stream, mode, sink, fallback, emitLevels);
  }

  static async attach(stream: MediaStream, mode: CaptureMode, sink: PcmSink, fallback = false, emitLevels = true): Promise<MicrophoneSession> {
    let context: AudioContext;
    try {
      context = await acquireSharedContext();
    } catch (error) {
      stopTracks(stream);
      throw error;
    }
    try {
      const { source, node } = connect(stream, context, mode, emitLevels);
      return new MicrophoneSession(stream, context, source, node, sink, fallback);
    } catch (error) {
      stopTracks(stream);
      await releaseSharedContext(context);
      throw error;
    }
  }

  get label(): string {
    return this.stream.getAudioTracks()[0]?.label ?? '';
  }

  async close(): Promise<void> {
    try {
      const rest = await this.flush();
      if (rest.byteLength > 0) {
        this.sink.frame(rest);
      }
    } finally {
      this.node.port.onmessage = null;
      this.source.disconnect();
      this.node.disconnect();
      stopTracks(this.stream);
      pendingRelease = releaseSharedContext(this.context);
    }
  }

  private flush(): Promise<Uint8Array> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.onFlushed = null;
        resolve(new Uint8Array(0));
      }, FLUSH_TIMEOUT_MS);
      this.onFlushed = (pcm) => {
        clearTimeout(timer);
        this.onFlushed = null;
        resolve(pcm);
      };
      this.node.port.postMessage({ type: 'flush' });
    });
  }

  private receive(message: WorkletMessage): void {
    if (message.type === 'level') {
      this.sink.level(message.rms);
      return;
    }
    if (message.type === 'frame') {
      this.sink.frame(message.pcm);
      return;
    }
    this.onFlushed?.(message.pcm);
  }
}
