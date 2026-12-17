import { OWN_SPEAKER, type MeetingTrack, type SpeakerSegment, type Turn, type Word } from '../../shared/meetings';

export type TrackWords = { track: MeetingTrack; startOffsetMs: number; words: Word[]; segments?: SpeakerSegment[] };

type SpokenWord = Word & { speaker: string };

const TURN_GAP_MS = 2000;
const NEAREST_SEGMENT_MS = 1000;

const TRACK_SPEAKERS: Record<MeetingTrack, string> = { mic: OWN_SPEAKER, system: 'Ostatní' };

function assignSpeakers(segments: readonly SpeakerSegment[], orderedWords: readonly Word[]): Array<number | null> {
  if (segments.length === 0) {
    return orderedWords.map(() => null);
  }
  const sorted = [...segments].sort((a, b) => a.t0Ms - b.t0Ms);
  const result: Array<number | null> = new Array<number | null>(orderedWords.length);
  let cursor = 0;
  for (let w = 0; w < orderedWords.length; w += 1) {
    const word = orderedWords[w]!;
    const midpoint = (word.t0Ms + word.t1Ms) / 2;
    while (cursor < sorted.length && sorted[cursor]!.t1Ms + NEAREST_SEGMENT_MS < midpoint) {
      cursor += 1;
    }
    let nearest: number | null = null;
    let nearestDistance = NEAREST_SEGMENT_MS;
    for (let s = cursor; s < sorted.length; s += 1) {
      const segment = sorted[s]!;
      if (segment.t0Ms - midpoint > nearestDistance) {
        break;
      }
      const distance = Math.max(segment.t0Ms - midpoint, midpoint - segment.t1Ms, 0);
      if (distance === 0) {
        nearest = segment.speaker;
        break;
      }
      if (distance <= nearestDistance) {
        nearest = segment.speaker;
        nearestDistance = distance;
      }
    }
    result[w] = nearest;
  }
  return result;
}

function speakerLabels(speakers: readonly (number | null)[]): Map<number | null, string> {
  const order = [...new Set(speakers.filter((speaker) => speaker !== null))];
  return new Map(order.length < 2 ? [] : order.map((speaker, index) => [speaker, `Hovoriaci ${index + 1}`] as const));
}

function spoken({ track, startOffsetMs, words, segments = [] }: TrackWords): SpokenWord[] {
  const ordered = [...words].sort((a, b) => a.t0Ms - b.t0Ms);
  const speakers = assignSpeakers(segments, ordered);
  const labels = speakerLabels(speakers);
  return ordered.map((word, index) => ({
    speaker: labels.get(speakers[index] ?? null) ?? TRACK_SPEAKERS[track],
    t0Ms: word.t0Ms + startOffsetMs,
    t1Ms: word.t1Ms + startOffsetMs,
    text: word.text,
  }));
}

export function attributeSpeakers(tracks: readonly TrackWords[]): Turn[] {
  const words = tracks.flatMap(spoken).sort((a, b) => a.t0Ms - b.t0Ms);
  const turns: Turn[] = [];
  for (const word of words) {
    const last = turns.at(-1);
    if (last !== undefined && last.speaker === word.speaker && word.t0Ms - last.t1Ms < TURN_GAP_MS) {
      last.t1Ms = Math.max(last.t1Ms, word.t1Ms);
      last.text = `${last.text} ${word.text}`;
      continue;
    }
    turns.push({ speaker: word.speaker, t0Ms: word.t0Ms, t1Ms: word.t1Ms, text: word.text });
  }
  return turns;
}
