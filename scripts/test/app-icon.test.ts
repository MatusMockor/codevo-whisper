import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { rasterizeAppIcon } from '../icon/app-icon-raster.ts';

const SIZE = 256;

function pixel(rgba: Uint8Array, x: number, y: number): number[] {
  const offset = (y * SIZE + x) * 4;
  return Array.from(rgba.subarray(offset, offset + 4));
}

function at(rgba: Uint8Array, viewX: number, viewY: number): number[] {
  const toPixel = (value: number): number => Math.floor(((value - 12) / 64) * 0.8046875 * SIZE + 0.09765625 * SIZE);
  return pixel(rgba, toPixel(viewX), toPixel(viewY));
}

describe('rasterizeAppIcon', () => {
  const rgba = rasterizeAppIcon(SIZE);

  it('produces RGBA pixels for the requested size', () => {
    expect(rgba.byteLength).toBe(SIZE * SIZE * 4);
  });

  it('leaves the margin and the rounded corners transparent', () => {
    expect(pixel(rgba, 2, 2)[3]).toBe(0);
    expect(at(rgba, 13, 13)[3]).toBe(0);
  });

  it('draws six lavender strokes with dark gaps across the Vesper tile', () => {
    const lavender = [0xbc, 0xad, 0xff, 255];
    const background = [0x10, 0x10, 0x15, 255];
    for (const [x, y] of [[22, 42], [31, 39], [40, 50], [48, 50], [57, 40], [66, 31]] as const) {
      expect(at(rgba, x, y)).toEqual(lavender);
    }
    expect(at(rgba, 44, 44)).toEqual(background);
    expect(at(rgba, 15, 44)).toEqual(background);
  });
});

describe('packaged icons', () => {
  it('ships the same Vesper artwork for macOS and Linux', () => {
    const build = new URL('../../apps/desktop/build/', import.meta.url);
    const icns = readFileSync(new URL('icon.icns', build));
    expect(icns.toString('ascii', 0, 4)).toBe('icns');
    expect(icns.readUInt32BE(4)).toBe(icns.length);
    const images = new Map<string, Buffer>();
    for (let offset = 8; offset < icns.length;) {
      const length = icns.readUInt32BE(offset + 4);
      expect(length).toBeGreaterThan(8);
      images.set(icns.toString('ascii', offset, offset + 4), icns.subarray(offset + 8, offset + length));
      offset += length;
    }
    expect([...images.values()].map((png) => png.readUInt32BE(16)).sort((a, b) => a - b))
      .toEqual([16, 32, 32, 64, 128, 256, 256, 512, 512, 1024]);
    const small = images.get('ic11') ?? Buffer.alloc(0);
    // Compare the scanlines rather than the zlib encoding across Node versions.
    const decoded = inflateSync(small.subarray(41, 41 + small.readUInt32BE(33)));
    const expected = rasterizeAppIcon(32);
    for (let row = 0; row < 32; row += 1) {
      expect(decoded.subarray(row * 129 + 1, (row + 1) * 129).equals(expected.subarray(row * 128, (row + 1) * 128))).toBe(true);
    }
    expect(images.get('ic09')?.equals(readFileSync(new URL('icon.png', build)))).toBe(true);
  });
});
