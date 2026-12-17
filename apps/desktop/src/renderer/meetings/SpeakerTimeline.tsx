import { useMemo } from 'react';
import { speakerName, type SpeakerNames, type Turn } from '../../shared/meetings';
import { speakerTimeline } from './speaker-lanes';

export function SpeakerTimeline({ turns, durationMs, names }: { turns: readonly Turn[]; durationMs: number; names: SpeakerNames }) {
  const { lanes, marks } = useMemo(() => speakerTimeline(turns, durationMs), [turns, durationMs]);
  if (lanes.length === 0) {
    return null;
  }
  return (
    <div className="lanes" role="img" aria-label={`Časová os hovoriacich: ${lanes.map((lane) => speakerName(names, lane.speaker)).join(', ')}`}>
      {lanes.map((lane) => (
        <div key={lane.speaker} className={`lane spk-${lane.tone}`}>
          <span className="who">
            <i />
            {speakerName(names, lane.speaker)}
          </span>
          <span className="trk">
            {lane.spans.map((span, index) => (
              <span key={index} style={{ left: `${span.start}%`, width: `${span.width}%` }} />
            ))}
          </span>
        </div>
      ))}
      <div className="ruler">
        {marks.map((mark, index) => (
          <span key={index}>{mark}</span>
        ))}
      </div>
    </div>
  );
}
