import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { encodePng } from '../../apps/desktop/src/main/tray/png.ts';
import { rasterizeAppIcon } from './app-icon-raster.ts';

const DEFAULT_OUTPUT = resolve(import.meta.dirname, '..', '..', 'apps', 'desktop', 'build', 'icon.icns');

// ICNS uses separate element types for standard and Retina representations.
const SIZES = { icp4: 16, ic11: 32, icp5: 32, ic12: 64, ic07: 128, ic13: 256, ic08: 256, ic14: 512, ic09: 512, ic10: 1024 };

function element(type: string, data: Buffer): Buffer {
  const header = Buffer.alloc(8);
  header.write(type, 'ascii');
  header.writeUInt32BE(data.length + header.length, 4);
  return Buffer.concat([header, data]);
}

function generate(output: string): void {
  const icons = new Map<number, Buffer>();
  function png(size: number): Buffer {
    const existing = icons.get(size);
    if (existing) return existing;
    const image = encodePng(size, size, rasterizeAppIcon(size));
    icons.set(size, image);
    return image;
  }
  const images = Object.entries(SIZES).map(([type, size]) => element(type, png(size)));
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, element('icns', Buffer.concat(images)));
  if (output === DEFAULT_OUTPUT) writeFileSync(resolve(dirname(output), 'icon.png'), png(512));
}

generate(resolve(process.argv[2] ?? DEFAULT_OUTPUT));
