import { inWave } from '../../shared/vesper-mark';

export type Rgba = readonly [number, number, number, number];

export type MarkSpec = { color: Rgba; rotationDeg: number; badge: boolean };

const CENTER = 15;
const VIEW_SIZE = 30;
const BADGE = Object.freeze({ x: 25, y: 5, radius: 4, gap: 1.5 });
const SAMPLES = 4;

function inMark(x: number, y: number, rotationDeg: number): boolean {
  const angle = rotationDeg * Math.PI / 180;
  const dx = x - CENTER;
  const dy = y - CENTER;
  return inWave(CENTER + dx * Math.cos(angle) + dy * Math.sin(angle), CENTER + dy * Math.cos(angle) - dx * Math.sin(angle));
}

function badgeDistance(x: number, y: number): number {
  return Math.hypot(x - BADGE.x, y - BADGE.y);
}

function shapeAt(x: number, y: number, spec: MarkSpec): boolean {
  if (spec.badge && badgeDistance(x, y) <= BADGE.radius) {
    return true;
  }
  if (spec.badge && badgeDistance(x, y) <= BADGE.radius + BADGE.gap) {
    return false;
  }
  return inMark(x, y, spec.rotationDeg);
}

function coverage(column: number, row: number, size: number, spec: MarkSpec): number {
  let hits = 0;
  for (let sy = 0; sy < SAMPLES; sy += 1) {
    for (let sx = 0; sx < SAMPLES; sx += 1) {
      const x = ((column + (sx + 0.5) / SAMPLES) * VIEW_SIZE) / size;
      const y = ((row + (sy + 0.5) / SAMPLES) * VIEW_SIZE) / size;
      hits += shapeAt(x, y, spec) ? 1 : 0;
    }
  }
  return hits / (SAMPLES * SAMPLES);
}

export function rasterizeMark(size: number, spec: MarkSpec): Uint8Array {
  const pixels = new Uint8Array(size * size * 4);
  const [red, green, blue, alpha] = spec.color;
  for (let row = 0; row < size; row += 1) {
    for (let column = 0; column < size; column += 1) {
      const offset = (row * size + column) * 4;
      pixels[offset] = red;
      pixels[offset + 1] = green;
      pixels[offset + 2] = blue;
      pixels[offset + 3] = Math.round(coverage(column, row, size, spec) * alpha * 255);
    }
  }
  return pixels;
}
