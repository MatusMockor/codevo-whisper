import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import type { E2eHooks } from '../src/main/app/e2e-hooks';
import type { OverlayState } from '../src/shared/overlay-contract';
import { mainWindow } from './app-windows';
import { createUserDataDir, launchApp, ONBOARDED, removeUserDataDir } from './launch-app';

type HookGlobal = { codevoE2e: E2eHooks };

type PanelFlags = { focusable: boolean; visible: boolean; alwaysOnTop: boolean; allWorkspaces: boolean; focused: boolean; mainFocused: boolean };

const OVERLAY_PAGE = '/overlay/overlay.html';
const MAC = process.platform === 'darwin';
const REDUCED = process.platform === 'linux' && Boolean(process.env['WAYLAND_DISPLAY'] || process.env['XDG_SESSION_TYPE'] === 'wayland');

let app: ElectronApplication;
let main: Page;
let userDataDir: string;

test.beforeEach(async () => {
  userDataDir = await createUserDataDir(ONBOARDED);
  app = await launchApp(userDataDir);
  main = await mainWindow(app);
});

test.afterEach(async () => {
  await app.close();
  await removeUserDataDir(userDataDir);
});

function inject(state: OverlayState): Promise<void> {
  return app.evaluate((_electron, injected) => {
    (globalThis as unknown as HookGlobal).codevoE2e.overlay.show(injected);
  }, state);
}

async function overlayPage(): Promise<Page> {
  await expect.poll(() => app.windows().some((page) => page.url().endsWith(OVERLAY_PAGE))).toBe(true);
  return app.windows().find((page) => page.url().endsWith(OVERLAY_PAGE)) as Page;
}

function panelFlags(): Promise<PanelFlags> {
  return app.evaluate(({ BrowserWindow }, pagePath) => {
    const windows = BrowserWindow.getAllWindows();
    const panel = windows.find((window) => window.webContents.getURL().endsWith(pagePath));
    const mainWindow = windows.find((window) => window.getTitle() === 'Vesper');
    return {
      focusable: panel?.isFocusable() ?? true,
      visible: panel?.isVisible() ?? false,
      alwaysOnTop: panel?.isAlwaysOnTop() ?? false,
      allWorkspaces: panel?.isVisibleOnAllWorkspaces() ?? false,
      focused: panel?.isFocused() ?? true,
      mainFocused: mainWindow?.isFocused() ?? false,
    };
  }, OVERLAY_PAGE);
}

test('overlay window preserves platform presentation and shows the injected recording state', async () => {
  const mainFocusedBefore = (await panelFlags()).mainFocused;
  await inject({ kind: 'recording', elapsedMs: 4200, level: 0.5, languageChip: 'AUTO' });
  const overlay = await overlayPage();

  const pill = overlay.getByRole('status', { name: 'Nahrávam' });
  await expect(pill).toBeVisible();
  await expect(pill).toContainText('0:04');
  await expect(pill.locator('.chip')).toHaveText('AUTO');
  await expect.poll(panelFlags).toMatchObject({ focusable: REDUCED, visible: true, alwaysOnTop: !REDUCED, allWorkspaces: MAC });
  if (!REDUCED) expect((await panelFlags()).focused).toBe(false);
  await expect(overlay.getByRole('button', { name: 'Zrušiť diktovanie (Esc)' })).toHaveCount(REDUCED ? 0 : 1);
  await inject({ kind: 'processing' });
  await expect(overlay.getByText('Spracúvam')).toBeVisible();
  await expect(overlay.getByRole('button', { name: 'Zrušiť diktovanie (Esc)' })).toHaveCount(REDUCED ? 0 : 1);
  if (!REDUCED) expect(await panelFlags()).toMatchObject({ focusable: REDUCED, focused: false, mainFocused: mainFocusedBefore });

  await inject({ kind: 'hidden' });
  await expect.poll(async () => (await panelFlags()).visible).toBe(false);
});

test('keeps the waveform, time and controls visible with a long target in both themes', async () => {
  const name = 'T3 Code (Nightly) – a very long project name';
  await inject({ kind: 'recording', elapsedMs: 599000, level: 0.6, languageChip: 'SK +2', polish: true, target: { name, lock: 'locked' } });
  const overlay = await overlayPage();
  const bar = overlay.locator('.ov-bar');
  await expect(bar.locator('.ov-target-name')).toHaveText(name);
  await expect(bar.locator('.ov-time')).toHaveText('9:59');
  if (!REDUCED) {
    await expect(bar.getByRole('button', { name: 'AI úprava zapnutá' })).toHaveAttribute('aria-pressed', 'true');
    await expect(bar.getByRole('button', { name: 'Zrušiť diktovanie (Esc)' })).toBeInViewport();
  }
  for (const colorScheme of ['light', 'dark'] as const) {
    await overlay.emulateMedia({ colorScheme });
    await main.emulateMedia({ colorScheme });
    const accent = await main.locator('.rail-logo svg').evaluate((element) => getComputedStyle(element).color);
    await expect(bar.locator('.wave i').first()).toHaveCSS('background-color', accent);
    await expect(bar.locator('> svg')).toHaveCSS('color', accent);
    expect(await bar.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    expect(await bar.locator('.ov-target-name').evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
  }
});

test('the target chip is the single lock control and stays inert when the target cannot be locked', async () => {
  const recording = { kind: 'recording', elapsedMs: 1000, level: 0.4, languageChip: 'SK' } as const;
  await inject({ ...recording, target: { name: 'Notes', lock: 'unlocked' } });
  const overlay = await overlayPage();
  const lock = overlay.getByRole('button', { name: 'Uzamknúť cieľ: Notes' });
  await expect(lock).toHaveCount(REDUCED ? 0 : 1);
  await expect(overlay.locator('.ov-target')).toContainText('Notes');
  await expect(overlay.getByRole('button', { name: /cieľ/ })).toHaveCount(REDUCED ? 0 : 1);
  if (!REDUCED) await expect(lock).toHaveAttribute('aria-pressed', 'false');
  await inject({ ...recording, target: { name: 'Notes', lock: 'locked' } });
  if (!REDUCED) await expect(overlay.getByRole('button', { name: 'Odomknúť cieľ: Notes' })).toHaveAttribute('aria-pressed', 'true');
  await inject({ ...recording, target: { name: 'Notes', lock: 'unavailable' } });
  await expect(overlay.locator('.ov-target')).toContainText('Notes');
  await expect(overlay.getByRole('button', { name: /cieľ/ })).toHaveCount(0);
});

test('Živý text shows confirmed words solid and tentative words lighter, grows upward and never takes focus', async () => {
  const mainFocusedBefore = (await panelFlags()).mainFocused;
  const recording = { kind: 'recording', elapsedMs: 4200, level: 0.6, languageChip: 'SK' } as const;
  await inject({ ...recording, live: { confirmed: '', tentative: '' } });
  const overlay = await overlayPage();
  const card = overlay.getByRole('status', { name: 'Nahrávam' });
  await expect(card).toContainText('0:04');
  await expect(overlay.locator('.ov-text')).toHaveCount(0);
  const empty = await card.boundingBox();

  await inject({ ...recording, live: { confirmed: 'ahoj Peter pozrel som si ten pull request vyzerá to', tentative: 'dobre len by' } });

  const confirmed = overlay.locator('.ov-text .w:not(.t)');
  const tentative = overlay.locator('.ov-text .w.t');
  await expect(confirmed).toHaveText('ahoj Peter pozrel som si ten pull request vyzerá to');
  await expect(tentative).toHaveText('dobre len by');
  const color = (locator: typeof confirmed) => locator.evaluate((element) => getComputedStyle(element).color);
  expect(await color(tentative)).not.toBe(await color(confirmed));
  const oneLine = await card.boundingBox();
  const text = await overlay.locator('.ov-text').boundingBox();
  const bar = await card.locator('.ov-bar').boundingBox();
  expect((text?.y ?? 0) + (text?.height ?? 0)).toBeLessThanOrEqual((bar?.y ?? 0) + 1);
  expect(Math.abs((oneLine?.y ?? 0) + (oneLine?.height ?? 0) - ((empty?.y ?? 0) + (empty?.height ?? 0)))).toBeLessThanOrEqual(1);
  expect(oneLine?.y ?? 0).toBeLessThan(empty?.y ?? 0);

  const long = Array.from({ length: 40 }, (_value, index) => `slovo${index}`).join(' ');
  await inject({ ...recording, live: { confirmed: long, tentative: 'posledné slová' } });
  await expect(tentative).toHaveText('posledné slová');
  const full = await card.boundingBox();
  expect(full?.y ?? 0).toBeLessThan(oneLine?.y ?? 0);
  expect(full?.y ?? -1).toBeGreaterThanOrEqual(0);
  expect((await overlay.locator('.ov-text').boundingBox())?.height ?? Infinity).toBeLessThanOrEqual(82);
  await expect(overlay.locator('.ov-notice')).toHaveCount(0);

  await inject({ kind: 'processing', live: { confirmed: 'ahoj Peter, pozrel som si ten pull request.', tentative: '' } });
  await expect(overlay.getByText('Spracúvam')).toBeVisible();
  await expect(confirmed).toHaveText('ahoj Peter, pozrel som si ten pull request.');
  await expect(tentative).toHaveCount(0);

  if (!REDUCED) expect(await panelFlags()).toMatchObject({ focusable: REDUCED, visible: true, focused: false, mainFocused: mainFocusedBefore });
});

test('Živý text keeps the fallback notice inside the panel', async () => {
  const long = Array.from({ length: 40 }, (_value, index) => `slovo${index}`).join(' ');
  await inject({ kind: 'recording', elapsedMs: 1000, level: 0.2, languageChip: 'SK', fallbackDevice: 'AirPods Pro', live: { confirmed: long, tentative: 'a ďalej' } });
  const overlay = await overlayPage();

  const notice = overlay.getByText('Mikrofón AirPods Pro nie je pripojený, používam predvolený');
  await expect(notice).toBeVisible();
  expect((await notice.boundingBox())?.y ?? -1).toBeGreaterThanOrEqual(0);
});

test('hiding clears the rendered state so the next show never flashes the previous result', async () => {
  await inject({ kind: 'inserted', appName: 'Notes' });
  const overlay = await overlayPage();
  await expect(overlay.getByRole('status')).toHaveText('VloženéNotes');

  await inject({ kind: 'hidden' });

  await expect(overlay.locator('.stage > *')).toHaveCount(0);
  await expect.poll(async () => (await panelFlags()).visible).toBe(false);
});

test('overlay shows the fallback notice, the processing and the result states', async () => {
  await inject({ kind: 'recording', elapsedMs: 65_000, level: 0.1, languageChip: 'SK +2', fallbackDevice: 'AirPods Pro' });
  const overlay = await overlayPage();
  await expect(overlay.getByText('Mikrofón AirPods Pro nie je pripojený, používam predvolený')).toBeVisible();
  await expect(overlay.getByRole('status', { name: 'Nahrávam' })).toContainText('1:05');
  await expect(overlay.getByRole('status', { name: 'Nahrávam' }).locator('.chip')).toHaveText('SK +2');

  await inject({ kind: 'processing', notice: 'limit-reached' });
  await expect(overlay.getByText('Spracúvam')).toBeVisible();
  await expect(overlay.getByText('dosiahnutý limit 10 minút')).toBeVisible();

  await inject({ kind: 'inserted', appName: 'Notes' });
  await expect(overlay.getByRole('status')).toHaveText('VloženéNotes');

  await inject({ kind: 'copied' });
  await expect(overlay.getByText(process.platform === 'linux' ? 'Skopírované - vlož cez Ctrl+V' : 'Skopírované - vlož cez ⌘V')).toBeVisible();
});

test('overlay error and blocked states offer their actions', async () => {
  await inject({ kind: 'error', message: 'Lokálny model chýba', action: 'use-server', alternative: 'download-model' });
  const overlay = await overlayPage();
  const alert = overlay.getByRole('alert');
  await expect(alert).toContainText('Lokálny model chýba');
  await expect(alert.getByRole('button')).toHaveText(['Prepisovať na serveri', 'Stiahnuť model']);
  await expect(alert.getByRole('button', { name: 'Prepisovať na serveri' })).toHaveClass(/primary/);
  await expect(alert.getByRole('button', { name: 'Stiahnuť model' })).not.toHaveClass(/primary/);
  const card = await alert.boundingBox();
  const viewport = await overlay.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  expect((card?.x ?? -1) >= 0 && (card?.x ?? 0) + (card?.width ?? 0) <= viewport.width && (card?.y ?? -1) >= 0).toBe(true);
  for (const button of await alert.getByRole('button').all()) {
    const box = await button.boundingBox();
    expect((box?.x ?? -1) >= (card?.x ?? 0) && (box?.x ?? 0) + (box?.width ?? 0) <= (card?.x ?? 0) + (card?.width ?? 0)).toBe(true);
  }

  await inject({ kind: 'error', message: 'Server nie je dostupný', action: 'use-local' });
  await expect(overlay.getByRole('alert').getByRole('button')).toHaveText(['Prepisovať lokálne']);

  await inject({ kind: 'blocked', reason: 'focus' });
  await expect(overlay.getByRole('alert')).toContainText('Okno sa zmenilo, text nebol vložený');
  await expect(overlay.getByRole('alert')).toContainText('Prepis je pripravený, vložte ho ručne.');
  await expect(overlay.getByRole('button', { name: 'Kopírovať' })).toBeVisible();

  await inject({ kind: 'error', message: 'Spojenie so serverom sa prerušilo', action: 'copy-last' });
  await expect(overlay.getByRole('alert')).toContainText('Doterajší prepis sa nestratil.');
  await expect(overlay.getByRole('alert').getByRole('button')).toHaveText(['Kopírovať doterajší text']);

  await inject({ kind: 'error', message: 'Prepis sa nepodaril' });
  await expect(overlay.getByRole('alert')).toContainText('Prepis sa nepodaril');
  await expect(overlay.getByRole('alert')).not.toContainText('Doterajší prepis sa nestratil.');
  await expect(overlay.getByRole('button')).toHaveCount(0);
});

test('after switching the engine the overlay asks for the hotkey again', async () => {
  await inject({ kind: 'rerouted', engine: 'server' });
  const overlay = await overlayPage();
  await expect(overlay.getByRole('status')).toContainText('Prepis teraz beží na serveri');
  await expect(overlay.getByRole('status')).toContainText('Stlačte skratku a diktujte znova.');
  await expect(overlay.getByRole('button')).toHaveCount(0);

  await inject({ kind: 'rerouted', engine: 'local' });
  await expect(overlay.getByRole('status')).toContainText('Prepis teraz beží lokálne');
});

test('the overlay settings action opens the settings page', async () => {
  await inject({ kind: 'error', message: 'Model chýba alebo je poškodený', action: 'open-settings' });
  const overlay = await overlayPage();
  const button = overlay.getByRole('button', { name: 'Otvoriť nastavenia' });
  const style = (property: 'cursor' | 'backgroundColor') => button.evaluate((element, name) => getComputedStyle(element)[name], property);
  await expect(button).toBeVisible();
  expect(await style('cursor')).toBe('pointer');
  expect(await overlay.locator('.ov-title').evaluate((element) => getComputedStyle(element).cursor)).toBe('default');
  const resting = await style('backgroundColor');
  await button.hover();
  await expect.poll(() => style('backgroundColor')).not.toBe(resting);

  await button.click();

  await expect(main.getByRole('heading', { level: 1 })).toHaveText('Nastavenia');
  await expect(main.getByRole('tab', { name: 'Nastavenia' })).toHaveAttribute('aria-selected', 'true');
});

test('Stiahnuť model opens Prepis at the Lokálny model section', async () => {
  await inject({ kind: 'error', message: 'Lokálny model chýba', action: 'download-model', alternative: 'pair-server' });
  const overlay = await overlayPage();
  await expect(overlay.getByRole('alert').getByRole('button')).toHaveText(['Stiahnuť model', 'Spárovať server']);

  await overlay.getByRole('button', { name: 'Stiahnuť model' }).click();

  await expect(main.getByRole('heading', { level: 1 })).toHaveText('Kde beží prepis');
  await expect(main.getByRole('heading', { level: 2, name: 'Lokálny model', exact: true })).toBeFocused();
  await expect(main.getByRole('region', { name: 'Lokálny model' })).toBeInViewport();
});

test('the missing language pack action opens Settings at Jazyky diktovania', async () => {
  await inject({ kind: 'error', message: 'Pre zvolené jazyky chýbajú modely. Stiahnite ich v Nastaveniach.', action: 'open-languages' });
  const overlay = await overlayPage();

  await overlay.getByRole('button', { name: 'Otvoriť nastavenia' }).click();

  await expect(main.getByRole('heading', { level: 1 })).toHaveText('Nastavenia');
  const row = main.locator('[data-setting="languages"]');
  await expect(row).toBeInViewport();
  await expect(row.getByRole('group', { name: 'Jazyky diktovania' }).getByRole('button').first()).toBeFocused();
});

test('Spárovať server opens Prepis at the server section', async () => {
  await inject({ kind: 'error', message: 'Lokálny model chýba', action: 'download-model', alternative: 'pair-server' });
  const overlay = await overlayPage();

  await overlay.getByRole('button', { name: 'Spárovať server' }).click();

  await expect(main.getByRole('heading', { level: 1 })).toHaveText('Kde beží prepis');
  await expect(main.getByRole('heading', { level: 2, name: 'Vlastný server' })).toBeFocused();
});

test('the overlay ignores an action the shown state does not offer', async () => {
  await inject({ kind: 'error', message: 'Model chýba alebo je poškodený', action: 'open-settings' });
  const overlay = await overlayPage();
  await expect(overlay.getByRole('button', { name: 'Otvoriť nastavenia' })).toBeVisible();
  const before = await main.getByRole('heading', { level: 1 }).textContent();

  await overlay.evaluate(() => (window as unknown as { codevoOverlay: { act(action: string): void } }).codevoOverlay.act('open-server'));
  await new Promise((resolve) => setTimeout(resolve, 300));

  await expect(main.getByRole('heading', { level: 1 })).toHaveText(before ?? '');
  await overlay.getByRole('button', { name: 'Otvoriť nastavenia' }).click();
  await expect(main.getByRole('heading', { level: 1 })).toHaveText('Nastavenia');
});
