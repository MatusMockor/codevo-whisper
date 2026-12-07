export type CutReason = 'pause' | 'hard' | 'end';

export type Segment = {
  id: number;
  startSample: number;
  endSample: number;
  leadInSamples: number;
  reason: CutReason;
  voiced: boolean;
  followsVoicedHardCut: boolean;
};

export function isWorthTranscribing(segment: Segment): boolean {
  const onlySegment = segment.id === 0 && segment.reason === 'end';
  return segment.voiced || segment.followsVoicedHardCut || onlySegment;
}
