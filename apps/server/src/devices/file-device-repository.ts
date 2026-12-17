import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { equalBytes } from '../encoding';
import { ensurePrivateDir, readPrivateFile, writePrivateFileAtomic } from '../storage/private-file';
import { deviceIdOf } from './device-id';
import { decodeRegistry, encodeRegistry } from './device-file-format';
import type { Device, DeviceRepository } from './device-repository';

const FILE_NAME = 'devices.json';

type CachedRegistry = { mtimeMs: number; size: number; ino: number; devices: Device[] };

function copy(device: Device): Device {
  return { ...device, publicKey: Uint8Array.from(device.publicKey) };
}

function isMissing(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}

export class FileDeviceRepository implements DeviceRepository {
  private readonly file: string;
  private queue: Promise<unknown> = Promise.resolve();
  private cache: CachedRegistry | null = null;
  private dirEnsured = false;

  constructor(private readonly dataDir: string) {
    this.file = join(dataDir, FILE_NAME);
  }

  add(name: string, publicKey: Uint8Array): Promise<Device> {
    return this.mutate((devices) => {
      const existing = devices.find((device) => equalBytes(device.publicKey, publicKey));
      if (existing !== undefined) {
        return { devices, result: copy(existing) };
      }
      const id = deviceIdOf(publicKey);
      if (devices.some((device) => device.id === id)) {
        throw new Error(`device id ${id} is already used by another key`);
      }
      const device: Device = { id, name, publicKey: Uint8Array.from(publicKey), pairedAt: new Date().toISOString(), lastSeenAt: null, manageModels: false };
      return { devices: [...devices, device], result: copy(device) };
    });
  }

  async findByPublicKey(publicKey: Uint8Array): Promise<Device | null> {
    const devices = await this.loaded();
    const device = devices.find((candidate) => equalBytes(candidate.publicKey, publicKey));
    return device === undefined ? null : copy(device);
  }

  async findById(id: string): Promise<Device | null> {
    const devices = await this.loaded();
    const device = devices.find((candidate) => candidate.id === id);
    return device === undefined ? null : copy(device);
  }

  async list(): Promise<Device[]> {
    const devices = await this.loaded();
    return devices.map(copy);
  }

  remove(id: string): Promise<boolean> {
    return this.mutate((devices) => {
      const remaining = devices.filter((device) => device.id !== id);
      return { devices: remaining, result: remaining.length !== devices.length };
    });
  }

  removeAll(): Promise<void> {
    return this.mutate(() => ({ devices: [], result: undefined }));
  }

  touch(id: string, at: Date): Promise<void> {
    return this.mutate((devices) => ({
      devices: devices.map((device) => (device.id === id ? { ...device, lastSeenAt: at.toISOString() } : device)),
      result: undefined,
    }));
  }

  allowModelManagement(id: string, allowed: boolean): Promise<boolean> {
    return this.mutate((devices) => ({
      devices: devices.map((device) => (device.id === id ? { ...device, manageModels: allowed } : device)),
      result: devices.some((device) => device.id === id),
    }));
  }

  private async loaded(): Promise<Device[]> {
    const cached = this.cache;
    if (cached !== null) {
      try {
        const info = await stat(this.file);
        if (info.mtimeMs === cached.mtimeMs && info.size === cached.size && info.ino === cached.ino) {
          return cached.devices;
        }
      } catch (error) {
        if (isMissing(error)) {
          this.cache = null;
          return [];
        }
        throw error;
      }
    }
    return this.serialized(() => this.read());
  }

  private mutate<T>(change: (devices: Device[]) => { devices: Device[]; result: T }): Promise<T> {
    return this.serialized(async () => {
      const { devices, result } = change(await this.read());
      if (!this.dirEnsured) {
        await ensurePrivateDir(this.dataDir);
        this.dirEnsured = true;
      }
      await writePrivateFileAtomic(this.file, encodeRegistry(devices));
      const info = await stat(this.file);
      this.cache = { mtimeMs: info.mtimeMs, size: info.size, ino: info.ino, devices };
      return result;
    });
  }

  private serialized<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work, work);
    this.queue = next.catch(() => undefined);
    return next;
  }

  private async read(): Promise<Device[]> {
    const cached = this.cache;
    try {
      const info = await stat(this.file);
      if (cached !== null && info.mtimeMs === cached.mtimeMs && info.size === cached.size && info.ino === cached.ino) {
        return cached.devices;
      }
      const text = await readPrivateFile(this.file, { requirePrivateMode: false });
      if (text === null) {
        this.cache = null;
        return [];
      }
      const devices = decodeRegistry(text);
      this.cache = { mtimeMs: info.mtimeMs, size: info.size, ino: info.ino, devices };
      return devices;
    } catch (error) {
      if (isMissing(error)) {
        this.cache = null;
        return [];
      }
      this.cache = null;
      throw error;
    }
  }
}
