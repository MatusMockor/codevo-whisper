import { editDistance } from './edit-distance';
import { normalizeWord } from './normalize-word';

function allowedEdits(shorterLength: number): number {
  if (shorterLength >= 7) {
    return 2;
  }
  if (shorterLength >= 4) {
    return 1;
  }
  return 0;
}

export function normalizedWordsMatch(a: string, b: string): boolean {
  if (a.length === 0 || b.length === 0) {
    return false;
  }
  if (a === b) {
    return true;
  }
  const maxEdits = allowedEdits(Math.min(a.length, b.length));
  if (maxEdits === 0 || Math.abs(a.length - b.length) > maxEdits) {
    return false;
  }
  return editDistance(a, b) <= maxEdits;
}

const MIN_SHARED_STEM = 4;
const MAX_ENDING_LENGTH = 2;

function sharedPrefixLength(a: string, b: string): number {
  let length = 0;
  while (length < a.length && length < b.length && a[length] === b[length]) {
    length += 1;
  }
  return length;
}

export function endingsDifferOnly(a: string, b: string): boolean {
  if (a.length === 0 || a === b) {
    return a.length > 0;
  }
  const stem = sharedPrefixLength(a, b);
  return stem >= MIN_SHARED_STEM && a.length - stem <= MAX_ENDING_LENGTH && b.length - stem <= MAX_ENDING_LENGTH;
}

const MIN_FRAGMENT = 3;

export function isTruncationOf(prefix: string, full: string): boolean {
  return prefix.length >= MIN_SHARED_STEM && full.length > prefix.length && full.startsWith(prefix);
}

export function isFragmentOf(fragment: string, full: string): boolean {
  return fragment.length >= MIN_FRAGMENT && full.length > fragment.length && full.endsWith(fragment);
}

export function wordsMatch(a: string, b: string): boolean {
  return normalizedWordsMatch(normalizeWord(a), normalizeWord(b));
}
