// [x, top, bottom] in the 30 × 30 logo view box.
export const WAVE_BARS = [
  [2, 11, 15],
  [7, 6, 19],
  [12, 11, 24],
  [17, 14, 21],
  [22, 8, 16],
  [27, 4, 9],
] as const;
export const WAVE_STROKE = 3.3;

export function inWave(x: number, y: number): boolean {
  const bar = WAVE_BARS[Math.round((x - 2) / 5)];
  if (!bar) return false;
  const [center, top, bottom] = bar;
  const dy = y - Math.max(top, Math.min(bottom, y));
  return (x - center) ** 2 + dy ** 2 <= (WAVE_STROKE / 2) ** 2;
}
