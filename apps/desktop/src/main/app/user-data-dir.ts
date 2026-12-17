import { join } from 'node:path';

export const STORAGE_NAME = 'Codevo Whisper';

export type UserDataDirInput = { isPackaged: boolean; appDataDir: string; override: string | undefined };

export function resolveUserDataDir({ isPackaged, appDataDir, override }: UserDataDirInput): string {
  if (isPackaged) {
    return join(appDataDir, STORAGE_NAME);
  }
  if (override !== undefined && override !== '') {
    return override;
  }
  return join(appDataDir, `${STORAGE_NAME} Dev`);
}
