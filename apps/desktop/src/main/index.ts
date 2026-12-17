import { setAeadProvider } from '@codevo-whisper/protocol';
import { app, dialog } from 'electron';
import { configureAppIdentity } from './app/app-identity';
import { composeApplication } from './app/compose';
import { createStartup } from './app/startup';
import { isE2eMode } from './app/test-mode';
import { consoleLogger } from './logging/logger';
import { nodeAeadProvider } from './remote/native-aead';
import { hardenWebContents } from './security/harden';
import { runInBackground } from './windows/window-presentation';

function failStartup(error: unknown): void {
  consoleLogger.error('Vesper failed to start', error);
  dialog.showErrorBox('Vesper sa nepodarilo spustiť', String(error));
  app.quit();
}

function main(): void {
  setAeadProvider(nodeAeadProvider);
  configureAppIdentity();
  if (isE2eMode()) {
    runInBackground();
  }
  if (!app.requestSingleInstanceLock()) {
    app.quit();
    return;
  }
  app.enableSandbox();

  const application = composeApplication(consoleLogger);

  const startup = createStartup(app.whenReady(), {
    initialize: () => application.initialize(),
    openWindow: () => application.openMainWindow(),
    hasWindow: () => application.hasMainWindow(),
    fail: failStartup,
  });

  app.on('second-instance', () => {
    void startup.reveal();
  });

  app.on('web-contents-created', (_event, contents) => {
    hardenWebContents(contents);
  });

  app.on('window-all-closed', () => {
    if (process.platform === 'darwin') {
      return;
    }
    app.quit();
  });

  app.on('before-quit', (event) => {
    application.beforeQuit(event);
  });

  app.on('will-quit', () => {
    application.dispose();
  });

  app.on('activate', () => {
    void startup.activate();
  });
}

main();
