import { expect, it } from 'vitest';
import { speakerName, speakerNameInput, turnLine } from '../src/shared/meetings';

it('shows the given name of a renamed label and the label itself otherwise', () => {
  const names = { 'Hovoriaci 1': 'Peter' };

  expect(speakerName(names, 'Hovoriaci 1')).toBe('Peter');
  expect(speakerName(names, 'Hovoriaci 2')).toBe('Hovoriaci 2');
  expect(speakerName({}, 'toString')).toBe('toString');
});

it('writes a turn line with the given name', () => {
  const turn = { speaker: 'Ja', t0Ms: 65_400, t1Ms: 70_000, text: 'Piatok.' };

  expect(turnLine(turn, { Ja: 'Matúš' })).toBe('[01:05] Matúš: Piatok.');
  expect(turnLine(turn, {})).toBe('[01:05] Ja: Piatok.');
});

it('tidies a typed name and lets an empty one clear the rename', () => {
  expect(speakerNameInput('  Peter \t  Novák\n')).toBe('Peter Novák');
  expect(speakerNameInput('   ')).toBe('');
  expect(speakerNameInput('a'.repeat(60))).toBe('a'.repeat(60));
});

it('rejects a name that is too long or carries control characters', () => {
  expect(speakerNameInput('a'.repeat(61))).toBeNull();
  expect(speakerNameInput('Pe\u0000ter')).toBeNull();
  expect(speakerNameInput('Pe\u001bter')).toBeNull();
});
