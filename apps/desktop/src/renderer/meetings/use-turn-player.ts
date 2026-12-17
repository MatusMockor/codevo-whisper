import { useEffect, useRef, useState } from 'react';
import type { Turn } from '../../shared/meetings';
import { PCM_BYTES_PER_SAMPLE, PCM_SAMPLE_RATE } from '../../shared/pcm';

export type TurnPlayer = { playing: string | null; failed: boolean; toggle: (key: string, turn: Turn) => void };

function samples(pcm: Uint8Array): Float32Array<ArrayBuffer> {
  const view = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  const output = new Float32Array(Math.floor(pcm.byteLength / PCM_BYTES_PER_SAMPLE));
  for (let index = 0; index < output.length; index += 1) output[index] = view.getInt16(index * PCM_BYTES_PER_SAMPLE, true) / 0x8000;
  return output;
}

export function useTurnPlayer(meetingId: string): TurnPlayer {
  const [playing, setPlaying] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const context = useRef<AudioContext | null>(null);
  const source = useRef<AudioBufferSourceNode | null>(null);
  const wanted = useRef<string | null>(null);

  function stop(): void {
    wanted.current = null;
    const current = source.current;
    source.current = null;
    if (current === null) return;
    current.onended = null;
    current.stop();
    if (context.current?.state === 'running') {
      void context.current.suspend().catch(() => undefined);
    }
  }

  useEffect(
    () => () => {
      stop();
      setPlaying(null);
      void context.current?.close();
      context.current = null;
    },
    [meetingId],
  );

  async function play(key: string, turn: Turn): Promise<void> {
    const data = samples(await window.codevo.getMeetingTurnAudio(meetingId, turn.t0Ms, turn.speaker));
    if (wanted.current !== key) return;
    if (data.length === 0) throw new Error('The turn has no recorded audio');
    context.current ??= new AudioContext();
    if (context.current.state === 'suspended') {
      await context.current.resume();
    }
    const buffer = context.current.createBuffer(1, data.length, PCM_SAMPLE_RATE);
    buffer.copyToChannel(data, 0);
    const node = context.current.createBufferSource();
    node.buffer = buffer;
    node.connect(context.current.destination);
    node.onended = () => {
      source.current = null;
      wanted.current = null;
      setPlaying(null);
      if (context.current?.state === 'running') {
        void context.current.suspend().catch(() => undefined);
      }
    };
    source.current = node;
    node.start();
  }

  function toggle(key: string, turn: Turn): void {
    const same = wanted.current === key;
    stop();
    setFailed(false);
    setPlaying(same ? null : key);
    if (same) return;
    wanted.current = key;
    play(key, turn).catch((error: unknown) => {
      console.error('Playing the meeting turn failed', error);
      if (wanted.current !== key) return;
      wanted.current = null;
      setPlaying(null);
      setFailed(true);
    });
  }

  return { playing, failed, toggle };
}
