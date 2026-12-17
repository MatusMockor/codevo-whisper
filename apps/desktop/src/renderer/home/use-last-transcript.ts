import type { LastDictation } from '../../shared/ipc-contract';
import { useLiveValue, type Live } from './live-value';

const loadLastTranscript = () => window.codevo.getLastTranscript();

export function useLastTranscript(): Live<LastDictation | null> {
  return useLiveValue('last-transcript-changed', loadLastTranscript);
}
