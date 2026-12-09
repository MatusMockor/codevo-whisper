import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { consoleLogger } from '../src/main/logging/logger';
import { MeetingStore } from '../src/main/meetings/meeting-store';
import type { Turn } from '../src/shared/meetings';
import { completion, json, startFakeLlmServer } from '../test/fake-llm-server';
import { mainWindow } from './app-windows';
import { createUserDataDir, launchApp, ONBOARDED, removeUserDataDir } from './launch-app';
import { stubSaveDialog } from './save-dialog';

const TURNS: Turn[] = [
  { speaker: 'Ja', t0Ms: 0, t1Ms: 6_000, text: 'Dobrý deň, dnes potrebujeme rozhodnúť termín spustenia.' },
  { speaker: 'Ostatní', t0Ms: 6_500, t1Ms: 15_000, text: 'Navrhujem piatok, testy budú hotové vo štvrtok.' },
  { speaker: 'Ja', t0Ms: 15_500, t1Ms: 24_000, text: 'Dobre, spustíme v piatok.' },
];

const REMOTE_TURNS: Turn[] = [
  { speaker: 'Ja', t0Ms: 0, t1Ms: 6_000, text: 'Dobrý deň, dnes potrebujeme rozhodnúť termín spustenia.' },
  { speaker: 'Hovoriaci 1', t0Ms: 6_500, t1Ms: 15_000, text: 'Navrhujem piatok, testy budú hotové vo štvrtok.' },
  { speaker: 'Hovoriaci 2', t0Ms: 15_500, t1Ms: 20_000, text: 'Piatok mi vyhovuje.' },
  { speaker: 'Hovoriaci 1', t0Ms: 20_500, t1Ms: 24_000, text: 'Tak v piatok.' },
];
const NAMED_NOTES = '## Zhrnutie\n\nPeter navrhol piatok.';

let app: ElectronApplication;
let page: Page;
let userDataDir: string;

async function seedMeeting(dir: string, turns: Turn[] = TURNS): Promise<void> {
  const store = new MeetingStore(join(dir, 'meetings'), consoleLogger);
  await store.load();
  const { id } = await store.create({ startedAt: Date.UTC(2026, 10, 11, 9, 30), systemAudio: 'recording', systemAudioNote: null });
  await store.update(id, { durationMs: 30_000 });
  await store.finishTranscript(id, turns);
}

async function start(seed?: (dir: string) => Promise<void>): Promise<void> {
  userDataDir = await createUserDataDir(ONBOARDED);
  await seed?.(userDataDir);
  app = await launchApp(userDataDir);
  page = await mainWindow(app);
  await page.getByRole('tab', { name: 'Stretnutia' }).click();
}

async function expectFocusedHeading(tab: string, heading: string): Promise<void> {
  await expect(page.getByRole('tab', { name: tab })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('heading', { level: 2, name: heading, exact: true })).toBeFocused();
}

async function seedOlderMeeting(dir: string): Promise<void> {
  await seedMeeting(dir);
  const [id = ''] = await readdir(join(dir, 'meetings'));
  const file = join(dir, 'meetings', id, 'meeting.json');
  const older = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>;
  delete older['language'];
  delete older['transcription'];
  await writeFile(file, JSON.stringify(older));
}

function step(title: string): Locator {
  return page.locator('.meet-step', { hasText: title });
}

function notes(): Locator {
  return page.getByRole('region', { name: 'Poznámky', exact: true });
}

test.afterEach(async () => {
  await app.close();
  await removeUserDataDir(userDataDir);
});

test('the empty meetings page shows each step with its state and opens the exact setting that is missing', async () => {
  await start();

  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Nahrávanie a prepis stretnutí');
  await expect(page.getByText('Zatiaľ nemáte žiadne nahrané stretnutia.', { exact: false })).toBeVisible();
  await expect(step('Prepíšte lokálne')).toContainText('Chýba lokálny model');
  await expect(step('Rozlíšte hovoriacich')).toContainText('Voliteľné, model nie je stiahnutý');
  await expect(step('Vytvorte poznámky')).toContainText('AI úprava nie je nastavená');
  await expect(page.getByRole('button', { name: 'Otvoriť Nastavenia' })).toHaveCount(0);

  await step('Vytvorte poznámky').getByRole('button', { name: 'Nastaviť AI úpravu' }).click();
  await expectFocusedHeading('Nastavenia', 'AI úprava textu');

  await page.getByRole('tab', { name: 'Stretnutia' }).click();
  await page.locator('.meeting-record').getByRole('button', { name: 'Stiahnuť model' }).click();
  await expectFocusedHeading('Prepis', 'Lokálny model');
});

test('a recorded meeting shows the speaker timeline and transcript, and a notes failure links the AI settings', async () => {
  await start(seedMeeting);

  const detail = page.getByRole('region', { name: /^Stretnutie / });
  await expect(detail.getByRole('img', { name: 'Časová os hovoriacich: Ja, Ostatní' })).toBeVisible();
  const turns = detail.getByRole('list', { name: 'Prepis stretnutia' }).getByRole('listitem');
  await expect(turns).toHaveCount(TURNS.length);
  await expect(turns.nth(1)).toContainText('Ostatní');
  await expect(turns.nth(1)).toContainText('Navrhujem piatok');
  await expect(page.getByRole('list', { name: 'Nahrané stretnutia' }).getByRole('listitem')).toHaveCount(1);
  await expect(page.getByText('Zatiaľ nemáte žiadne nahrané stretnutia.', { exact: false })).toHaveCount(0);

  await expect(notes().getByRole('button', { name: 'Vytvoriť poznámky' })).toBeDisabled();
  await expect(notes()).toContainText('Zatiaľ nie je nastavený ani jeden.');
  await notes().getByRole('button', { name: 'Nastaviť AI úpravu' }).click();
  await expectFocusedHeading('Nastavenia', 'AI úprava textu');

  await page.evaluate(() => window.codevo.updateSettings({ aiBaseUrl: 'http://127.0.0.1:9/v1', aiModel: 'missing' }));
  await page.getByRole('tab', { name: 'Stretnutia' }).click();
  await expect(notes()).toContainText('Poznámky vytvára váš AI server');
  await notes().getByRole('button', { name: 'Vytvoriť poznámky' }).click();
  const failure = page.getByRole('alert');
  await expect(failure).toContainText('AI server sa nepodarilo zastihnúť', { timeout: 30_000 });
  await failure.getByRole('button', { name: 'Skontrolovať AI server' }).click();
  await expectFocusedHeading('Nastavenia', 'AI úprava textu');
});

test('an older meeting opens as Automaticky, and a new language is saved and only offered for a new transcription', async () => {
  await start(seedOlderMeeting);

  const detail = page.getByRole('region', { name: /^Stretnutie / });
  const language = detail.getByRole('combobox', { name: 'Jazyk stretnutia' });
  const turns = detail.getByRole('list', { name: 'Prepis stretnutia' }).getByRole('listitem');
  await expect(language).toHaveValue('');
  await expect(detail.getByRole('button', { name: 'Prepísať znova', exact: true })).toBeVisible();
  await expect(turns).toHaveCount(TURNS.length);

  await language.selectOption({ label: 'Slovenčina' });

  await expect(detail.getByRole('button', { name: 'Prepísať znova v slovenčine' })).toBeVisible();
  await expect(language).toHaveValue('sk');
  await expect(turns).toHaveCount(TURNS.length);
  const [meeting] = await page.evaluate(() => window.codevo.getMeetings());
  expect(meeting).toMatchObject({ language: 'sk', transcription: null, phase: { kind: 'ready' } });
});

test('a speaker renamed in the transcript carries the name into the timeline, the export and new notes until the name is cleared', async () => {
  const llm = await startFakeLlmServer((_request, response) => json(response, 200, completion(NAMED_NOTES)));
  try {
    await start((dir) => seedMeeting(dir, REMOTE_TURNS));
    await page.evaluate((aiBaseUrl) => window.codevo.updateSettings({ aiBaseUrl, aiModel: 'fixture' }), llm.baseUrl);
    const detail = page.getByRole('region', { name: /^Stretnutie / });
    const turns = detail.getByRole('list', { name: 'Prepis stretnutia' }).getByRole('listitem');
    const lanes = detail.locator('.lane');
    await expect(detail.getByRole('img', { name: 'Časová os hovoriacich: Ja, Hovoriaci 1, Hovoriaci 2' })).toBeVisible();

    await turns.nth(1).getByRole('button', { name: 'Premenovať hovoriaceho Hovoriaci 1' }).click();
    const name = detail.getByRole('textbox', { name: 'Meno hovoriaceho Hovoriaci 1' });
    await expect(name).toBeFocused();
    await expect(name).toHaveValue('');
    await name.fill('  Peter ');
    await name.press('Enter');

    const renamed = detail.getByRole('button', { name: 'Premenovať hovoriaceho Peter' });
    await expect(renamed).toHaveCount(2);
    await expect(renamed.first()).toBeFocused();
    await expect(turns.nth(1)).toHaveClass(/\bspk-2\b/);
    await expect(turns.nth(3)).toContainText('Peter');
    await expect(turns.nth(2)).toContainText('Hovoriaci 2');
    await expect(detail.getByRole('img', { name: 'Časová os hovoriacich: Ja, Peter, Hovoriaci 2' })).toBeVisible();
    await expect(lanes.nth(1)).toHaveText('Peter');
    await expect(lanes.nth(1)).toHaveClass(/\bspk-2\b/);

    await renamed.first().click();
    const again = detail.getByRole('textbox', { name: 'Meno hovoriaceho Hovoriaci 1' });
    await expect(again).toHaveValue('Peter');
    await again.fill('Pavol');
    await again.press('Escape');
    await expect(renamed).toHaveCount(2);

    const exported = test.info().outputPath('meeting.md');
    await stubSaveDialog(app, exported);
    await detail.getByRole('button', { name: 'Exportovať do Markdownu' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'exportované do Markdownu' })).toBeVisible();
    const markdown = await readFile(exported, 'utf8');
    expect(markdown).toContain('**[00:06] Peter:** Navrhujem piatok, testy budú hotové vo štvrtok.');
    expect(markdown).toContain('**[00:15] Hovoriaci 2:** Piatok mi vyhovuje.');
    expect(markdown).not.toContain('Hovoriaci 1');

    await notes().getByRole('button', { name: 'Vytvoriť poznámky' }).click();
    await expect(page.getByLabel('Poznámky zo stretnutia')).toHaveText(NAMED_NOTES);
    const [, user] = (JSON.parse(llm.requests[0]?.body ?? '{}') as { messages: Array<{ content: string }> }).messages;
    expect(user?.content.split('\n')).toEqual(expect.arrayContaining(['Speakers: Ja, Peter, Hovoriaci 2', '[00:06] Peter: Navrhujem piatok, testy budú hotové vo štvrtok.']));
    expect(user?.content).not.toContain('Hovoriaci 1');

    await renamed.first().click();
    await again.fill('');
    await again.press('Enter');

    await expect(detail.getByRole('button', { name: 'Premenovať hovoriaceho Hovoriaci 1' })).toHaveCount(2);
    await expect(detail.getByRole('img', { name: 'Časová os hovoriacich: Ja, Hovoriaci 1, Hovoriaci 2' })).toBeVisible();
    await expect(turns.nth(1)).toHaveClass(/\bspk-2\b/);
    await expect(page.getByLabel('Poznámky zo stretnutia')).toHaveText(NAMED_NOTES);
    const [meeting] = await page.evaluate(() => window.codevo.getMeetings());
    expect(meeting?.speakerNames).toEqual({});

    await detail.getByRole('button', { name: 'Premenovať hovoriaceho Hovoriaci 2' }).click();
    const long = detail.getByRole('textbox', { name: 'Meno hovoriaceho Hovoriaci 2' });
    await long.fill('Alexandra Novotná');
    await long.press('Enter');
    const who = lanes.nth(2).locator('.who');
    await expect(who).toHaveText('Alexandra Novotná');
    expect(await who.evaluate((label) => label.scrollWidth <= label.clientWidth)).toBe(true);
  } finally {
    await llm.close();
  }
});
