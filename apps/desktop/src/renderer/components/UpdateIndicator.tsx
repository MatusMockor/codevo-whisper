import { useUpdateStatus } from '../settings/use-update-status';
import { Glyph } from './Glyph';
import { updateLabel } from './update-indicator';

export function UpdateIndicator({ onOpen }: { onOpen: () => void }) {
  const status = useUpdateStatus();
  const label = status.kind === 'ready' ? updateLabel(status.value) : null;
  if (label === null) return null;
  return (
    <button className="rail-update" type="button" onClick={onOpen} title="Otvoriť aktualizácie v Nastaveniach">
      <Glyph name="update" size="lg" />
      {label}
    </button>
  );
}
