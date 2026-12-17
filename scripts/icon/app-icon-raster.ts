import { inWave } from '../../apps/desktop/src/shared/vesper-mark.ts';

type Rgb = readonly [number, number, number];

const VIEW_MIN = 12;
const VIEW_SIZE = 64;
const TILE_SCALE = 824 / 1024;
const TILE_OFFSET = 100 / 1024;
const TILE_RADIUS = 15;
const CENTER = 44;
const WAVE_SCALE = 1.75;
const SAMPLES = 4;

const BACKGROUND: Rgb = [0x10, 0x10, 0x15];
const LAVENDER: Rgb = [0xbc, 0xad, 0xff];

function inTile(x: number, y: number): boolean {
  const nearestX = Math.min(Math.max(x, VIEW_MIN + TILE_RADIUS), VIEW_MIN + VIEW_SIZE - TILE_RADIUS);
  const nearestY = Math.min(Math.max(y, VIEW_MIN + TILE_RADIUS), VIEW_MIN + VIEW_SIZE - TILE_RADIUS);
  const insideBox = x >= VIEW_MIN && x <= VIEW_MIN + VIEW_SIZE && y >= VIEW_MIN && y <= VIEW_MIN + VIEW_SIZE;
  return insideBox && Math.hypot(x - nearestX, y - nearestY) <= TILE_RADIUS;
}

function colorAt(x: number, y: number): Rgb | null {
  if (!inTile(x, y)) return null;
  // Center the visible bounds of the mark in the rounded tile.
  return inWave((x - CENTER) / WAVE_SCALE + 14.5, (y - CENTER) / WAVE_SCALE + 14) ? LAVENDER : BACKGROUND;
}

function toView(pixel: number, size: number): number {
  return VIEW_MIN + ((pixel / size - TILE_OFFSET) / TILE_SCALE) * VIEW_SIZE;
}

function samplePixel(column: number, row: number, size: number): [number, number, number, number] {
  const sum = { red: 0, green: 0, blue: 0, hits: 0 };
  for (let sy = 0; sy < SAMPLES; sy += 1) {
    for (let sx = 0; sx < SAMPLES; sx += 1) {
      const color = colorAt(toView(column + (sx + 0.5) / SAMPLES, size), toView(row + (sy + 0.5) / SAMPLES, size));
      if (color === null) {
        continue;
      }
      sum.red += color[0];
      sum.green += color[1];
      sum.blue += color[2];
      sum.hits += 1;
    }
  }
  if (sum.hits === 0) {
    return [0, 0, 0, 0];
  }
  return [Math.round(sum.red / sum.hits), Math.round(sum.green / sum.hits), Math.round(sum.blue / sum.hits), Math.round((sum.hits / (SAMPLES * SAMPLES)) * 255)];
}

export function rasterizeAppIcon(size: number): Uint8Array {
  const pixels = new Uint8Array(size * size * 4);
  for (let row = 0; row < size; row += 1) {
    for (let column = 0; column < size; column += 1) {
      pixels.set(samplePixel(column, row, size), (row * size + column) * 4);
    }
  }
  return pixels;
}
