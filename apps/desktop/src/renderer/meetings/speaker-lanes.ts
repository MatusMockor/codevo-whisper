import { formatClock, OWN_SPEAKER, type Turn } from '../../shared/meetings';

export type SpeakerTone = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;

export type LaneSpan = { start: number; width: number };

export type SpeakerLane = { speaker: string; tone: SpeakerTone; spans: LaneSpan[] };

export type SpeakerTimeline = { lanes: SpeakerLane[]; marks: string[] };

const NUMBERED_SPEAKER = /^Hovoriaci ([1-8])$/;
const MIN_SPAN_PERCENT = 0.4;
const MARK_FRACTIONS: readonly number[] = Object.freeze([0, 0.25, 0.5, 0.75, 1]);

export function speakerTone(speaker: string): SpeakerTone {
  if (speaker === OWN_SPEAKER) {
    return 1;
  }
  const numbered = NUMBERED_SPEAKER.exec(speaker);
  if (numbered === null) {
    return 0;
  }
  return (Number(numbered[1]) + 1) as SpeakerTone;
}

function laneOrder(tone: SpeakerTone): number {
  return tone === 0 ? Number.MAX_SAFE_INTEGER : tone;
}

function span(turn: Turn, totalMs: number): LaneSpan {
  const start = (turn.t0Ms / totalMs) * 100;
  const width = Math.max(((turn.t1Ms - turn.t0Ms) / totalMs) * 100, MIN_SPAN_PERCENT);
  return { start, width: Math.min(width, 100 - start) };
}

export function speakerTimeline(turns: readonly Turn[], durationMs: number): SpeakerTimeline {
  let totalMs = durationMs;
  for (let index = 0; index < turns.length; index += 1) {
    const t1 = turns[index]!.t1Ms;
    if (t1 > totalMs) totalMs = t1;
  }
  if (turns.length === 0 || totalMs <= 0) {
    return { lanes: [], marks: [] };
  }
  const bySpeaker = new Map<string, LaneSpan[]>();
  for (let index = 0; index < turns.length; index += 1) {
    const turn = turns[index]!;
    let spans = bySpeaker.get(turn.speaker);
    if (spans === undefined) {
      spans = [];
      bySpeaker.set(turn.speaker, spans);
    }
    spans.push(span(turn, totalMs));
  }
  const lanes: SpeakerLane[] = [...bySpeaker.entries()]
    .map(([speaker, spans]) => ({ speaker, tone: speakerTone(speaker), spans }))
    .sort((a, b) => laneOrder(a.tone) - laneOrder(b.tone));
  return { lanes, marks: MARK_FRACTIONS.map((fraction) => formatClock(totalMs * fraction)) };
}
