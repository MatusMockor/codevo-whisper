import { describe, expect, it } from 'vitest';
import { updateLabel } from '../src/renderer/components/update-indicator';
import type { UpdateMode, UpdatePhase } from '../src/shared/updates';

function label(phase: UpdatePhase, mode: UpdateMode = 'in-app') {
  return updateLabel({ currentVersion: '1.1.0', mode, phase });
}

describe('sidebar update shortcut', () => {
  it('only offers a manual download for manual packages', () => {
    const available = { kind: 'available', version: '1.2.0' } as const;
    expect(label(available, 'manual')).toBe('Aktualizovať');
    expect(label(available)).toBeNull();
    expect(label(available, 'unsupported')).toBeNull();
  });

  it('uses a single short label independent of version length', () => {
    const version = '1.2.0-beta.20261217';
    expect(label({ kind: 'downloading', version, percent: 100 })).toBe('Sťahujem 100 %');
    expect(label({ kind: 'ready', version })).toBe('Aktualizovať');
    expect(label({ kind: 'installing', version })).toBe('Reštartujem…');
    expect(label({ kind: 'ready', version }, 'unsupported')).toBeNull();
  });

  it('leaves background checks and diagnostics in Settings', () => {
    const quiet: UpdatePhase[] = [
      { kind: 'idle', checked: false }, { kind: 'idle', checked: true }, { kind: 'checking' },
      { kind: 'stalled', version: '1.2.0' }, { kind: 'error', failed: 'check' },
      { kind: 'error', failed: 'download' }, { kind: 'error', failed: 'install' },
    ];
    for (const phase of quiet) expect(label(phase)).toBeNull();
  });
});
