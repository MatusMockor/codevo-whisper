import type { UpdateStatus } from '../../shared/updates';

export function updateLabel({ phase, mode }: UpdateStatus): string | null {
  if (mode === 'unsupported') return null;
  if (phase.kind === 'downloading') return `Sťahujem ${phase.percent} %`;
  if (phase.kind === 'installing') return 'Reštartujem…';
  if (phase.kind === 'ready' || (phase.kind === 'available' && mode === 'manual')) return 'Aktualizovať';
  return null;
}
