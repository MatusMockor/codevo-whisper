import { WAVE_BARS, WAVE_STROKE } from '../../shared/vesper-mark';

export function Logo() {
  return (
    <svg width="29" height="29" viewBox="0 0 30 30" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth={WAVE_STROKE} strokeLinecap="round">
      {WAVE_BARS.map(([x, top, bottom]) => <line key={x} x1={x} x2={x} y1={top} y2={bottom} />)}
    </svg>
  );
}
