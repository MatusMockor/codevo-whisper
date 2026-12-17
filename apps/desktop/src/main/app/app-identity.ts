import { app } from 'electron';
import { productName } from '../../../package.json';
import { STORAGE_NAME, resolveUserDataDir } from './user-data-dir';

export function configureAppIdentity(): void {
  // Electron 45 derives the Keychain and Linux secret store names before ready.
  // Keep the existing pairing and API keys accessible across the rename.
  app.setName(STORAGE_NAME);
  app.prependOnceListener('ready', () => app.setName(productName));
  app.setPath(
    'userData',
    resolveUserDataDir({ isPackaged: app.isPackaged, appDataDir: app.getPath('appData'), override: process.env['CW_USER_DATA_DIR'] }),
  );
}
