import { useEffect, useState } from 'react';
import { liveValueOr, useLiveValue } from '../home/live-value';
import type { AudioDevice } from '../../shared/microphones';
import type { MicrophoneSetting } from '../../shared/settings';

const loadMicrophones = () => window.codevo.getMicrophones();

const PEAK_DECAY = 0.85;
const SILENCE_FLOOR = 0.002;
const EMPTY_DEVICES: AudioDevice[] = [];

export function useMicrophones(): AudioDevice[] {
  return liveValueOr(useLiveValue('microphones-changed', loadMicrophones), EMPTY_DEVICES);
}

export type MicrophoneLevel = { level: number; failed: boolean };

export function useMicrophoneLevel(microphones: readonly MicrophoneSetting[]): MicrophoneLevel {
  const key = JSON.stringify(microphones);
  const [level, setLevel] = useState<MicrophoneLevel>({ level: 0, failed: false });

  useEffect(() => {
    let active = true;
    const unsubscribe = window.codevo.on('microphone-level', (rms) =>
      setLevel((current) => {
        const raw = Math.max(rms, current.level * PEAK_DECAY);
        const next = raw < SILENCE_FLOOR ? 0 : raw;
        if (!current.failed && next === current.level) {
          return current;
        }
        return { level: next, failed: false };
      }),
    );
    window.codevo.startMicrophoneMeter(JSON.parse(key) as MicrophoneSetting[]).catch((error: unknown) => {
      console.error('Opening the microphone meter failed', error);
      if (active) {
        setLevel({ level: 0, failed: true });
      }
    });
    return () => {
      active = false;
      unsubscribe();
      window.codevo.stopMicrophoneMeter().catch((error: unknown) => {
        console.error('Closing the microphone meter failed', error);
      });
    };
  }, [key]);

  return level;
}
