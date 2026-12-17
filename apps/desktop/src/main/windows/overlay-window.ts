import { BrowserWindow, ipcMain, screen, type IpcMainEvent } from 'electron';
import { fileURLToPath } from 'node:url';
import { isOverlayAction, offeredActions, OVERLAY_CHANNELS, OVERLAY_CONTROLS_OFF, type OverlayAction, type OverlayState } from '../../shared/overlay-contract';
import { Listeners } from '../helper/listeners';
import { isTrustedSenderUrl } from '../ipc/trusted-sender';
import type { Logger } from '../logging/logger';
import { loadSource } from './load-source';
import { bottomCenter, displayWorkArea, OVERLAY_SIZE, type Rect } from './overlay-placement';
import type { RendererSource } from './renderer-source';

const HIDDEN: OverlayState = { kind: 'hidden' };

function waylandSession(): boolean {
  return process.platform === 'linux' && (process.env['XDG_SESSION_TYPE'] === 'wayland' || Boolean(process.env['WAYLAND_DISPLAY']));
}

function createPanel(): BrowserWindow {
  const mac = process.platform === 'darwin';
  const reduced = waylandSession();
  const window = new BrowserWindow({
    ...(mac ? { type: 'panel' as const } : {}),
    ...OVERLAY_SIZE,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    focusable: reduced,
    acceptFirstMouse: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    hasShadow: false,
    skipTaskbar: true,
    hiddenInMissionControl: true,
    alwaysOnTop: !reduced,
    webPreferences: {
      preload: fileURLToPath(new URL('../preload/overlay.cjs', import.meta.url)),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: false,
      spellcheck: false,
      backgroundThrottling: false,
      additionalArguments: reduced ? [OVERLAY_CONTROLS_OFF] : [],
    },
  });
  if (mac) {
    window.setAlwaysOnTop(true, 'screen-saver');
    window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
  }
  if (!mac && !reduced) window.setAlwaysOnTop(true);
  return window;
}

function offered(state: OverlayState): readonly OverlayAction[] {
  const transient = state.kind === 'recording' || state.kind === 'processing';
  return transient && waylandSession() ? [] : offeredActions(state);
}

export class OverlayWindow {
  private window: BrowserWindow | null = null;
  private ready: Promise<BrowserWindow> | null = null;
  private latest: OverlayState = HIDDEN;
  private lastIgnoreMouseEvents: boolean | null = null;
  private focusRestore: Promise<void> | null = null;
  private areas: readonly Rect[] = [];
  private readonly actions: Listeners<OverlayAction>;
  private readonly actionHandler = (event: IpcMainEvent, payload: unknown): void => {
    this.handleAction(event, payload);
  };

  constructor(
    private readonly source: RendererSource,
    private readonly logger: Logger,
    private readonly restoreFocus?: () => Promise<boolean>,
    private readonly workAreas?: () => Promise<readonly Rect[]>,
  ) {
    this.actions = new Listeners(logger, 'An overlay action listener failed');
    ipcMain.on(OVERLAY_CHANNELS.action, this.actionHandler);
  }

  show(state: OverlayState): void {
    this.latest = state;
    if (state.kind === 'hidden') {
      this.clear();
      return;
    }
    this.ensure().then(
      (window) => this.present(window),
      (error: unknown) => this.logger.error('The overlay could not be shown', error),
    );
  }

  onAction(listener: (action: OverlayAction) => void): () => void {
    return this.actions.add(listener);
  }

  destroy(): void {
    ipcMain.removeListener(OVERLAY_CHANNELS.action, this.actionHandler);
    const window = this.window;
    this.forget();
    if (window === null || window.isDestroyed()) {
      return;
    }
    window.destroy();
  }

  private present(window: BrowserWindow): void {
    if (window.isDestroyed()) {
      return;
    }
    const state = this.latest;
    if (state.kind === 'hidden') {
      this.clear();
      return;
    }
    window.webContents.send(OVERLAY_CHANNELS.state, state);
    const ignoreMouse = offered(state).length === 0;
    if (this.lastIgnoreMouseEvents !== ignoreMouse) {
      this.lastIgnoreMouseEvents = ignoreMouse;
      window.setIgnoreMouseEvents(ignoreMouse);
    }
    if (window.isVisible()) {
      return;
    }
    if (waylandSession()) {
      window.show();
      return;
    }
    window.setBounds(bottomCenter(displayWorkArea(screen.getDisplayNearestPoint(screen.getCursorScreenPoint()), this.areas)));
    window.showInactive();
  }

  private clear(): void {
    const window = this.window;
    if (window === null || window.isDestroyed() || this.focusRestore !== null) {
      return;
    }
    window.hide();
    window.webContents.send(OVERLAY_CHANNELS.state, HIDDEN);
    void this.refreshAreas();
  }

  private refreshAreas(): Promise<void> {
    if (this.workAreas === undefined) return Promise.resolve();
    return this.workAreas().then(
      (areas) => { this.areas = areas; },
      (error: unknown) => this.logger.warn('The desktop work areas could not be read', error),
    );
  }

  private ensure(): Promise<BrowserWindow> {
    if (this.ready !== null) {
      return this.ready;
    }
    const window = createPanel();
    this.window = window;
    window.webContents.once('render-process-gone', () => {
      this.forget();
      window.destroy();
    });
    window.once('closed', () => {
      if (this.window === window) {
        this.forget();
      }
    });
    this.ready = Promise.all([loadSource(window, this.source), this.refreshAreas()]).then(
      () => window,
      (error: unknown) => {
        this.forget();
        window.destroy();
        throw error;
      },
    );
    return this.ready;
  }

  private forget(): void {
    this.window = null;
    this.ready = null;
    this.lastIgnoreMouseEvents = null;
  }

  private handleAction(event: IpcMainEvent, payload: unknown): void {
    if (!this.isTrustedEvent(event)) {
      this.logger.error('Rejected overlay IPC from an untrusted sender', OVERLAY_CHANNELS.action);
      return;
    }
    if (!isOverlayAction(payload)) {
      this.logger.error('Rejected an invalid overlay action', typeof payload);
      return;
    }
    if (!offered(this.latest).includes(payload)) {
      this.logger.error('Rejected an overlay action the overlay does not offer', payload);
      return;
    }
    if (process.platform === 'darwin' && this.restoreFocus !== undefined &&
        (this.latest.kind === 'recording' || this.latest.kind === 'processing')) {
      const restoration = Promise.resolve().then(() => this.restoreFocus?.()).then((restored) => {
        if (!restored) this.logger.warn('The overlay target keyboard focus could not be restored', null);
      }).catch((error: unknown) => this.logger.error('The overlay target keyboard focus could not be restored', error));
      this.focusRestore = restoration;
      void restoration.then(() => {
        if (this.focusRestore !== restoration) return;
        this.focusRestore = null;
        if (this.latest.kind === 'hidden') this.clear();
      });
    }
    this.actions.emit(payload);
  }

  private isTrustedEvent(event: IpcMainEvent): boolean {
    const window = this.window;
    const frame = event.senderFrame;
    if (window === null || window.isDestroyed() || frame === null || frame.parent !== null) {
      return false;
    }
    return event.sender.id === window.webContents.id && isTrustedSenderUrl(frame.url, this.source);
  }
}
