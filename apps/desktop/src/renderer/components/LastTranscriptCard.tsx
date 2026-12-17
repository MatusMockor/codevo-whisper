import type { LastDictation } from '../../shared/ipc-contract';
import { useEffect, useState } from 'react';
import type { Live } from '../home/live-value';
import { Glyph } from './Glyph';

const COPIED_MS = 1400;

type CopyState = 'idle' | 'copied' | 'failed';

function CopyLabel({ state }: { state: CopyState }) {
  if (state === 'copied') {
    return (
      <>
        <Glyph name="check" size="sm" />
        Skopírované
      </>
    );
  }
  if (state === 'failed') {
    return <>Nepodarilo sa skopírovať</>;
  }
  return (
    <>
      <Glyph name="copy" size="sm" />
      Kopírovať
    </>
  );
}

function RecordedAt({ timestamp }: { timestamp: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const minutes = Math.max(0, Math.floor((now - timestamp) / 60_000));
  const date = new Date(timestamp);
  const label = minutes < 1 ? 'Práve teraz' : minutes < 60 ? `Pred ${minutes} min` : date.toLocaleString('sk', { dateStyle: 'short', timeStyle: 'short' });
  return <time dateTime={date.toISOString()} title={date.toLocaleString('sk')}>{label}</time>;
}

function duration(ms: number): string {
  const seconds = Math.round(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function placeholder(transcript: Live<LastDictation | null>): string {
  if (transcript.kind === 'failed') {
    return 'Posledné diktovanie sa nepodarilo načítať.';
  }
  return 'Zatiaľ nemáte žiadny prepis.';
}

export function LastTranscriptCard({ transcript }: { transcript: Live<LastDictation | null> }) {
  const entry = transcript.kind === 'ready' ? transcript.value : null;
  return <TranscriptContent key={entry?.completedAt} entry={entry} fallback={placeholder(transcript)} />;
}

function TranscriptContent({ entry, fallback }: { entry: LastDictation | null; fallback: string }) {
  const [copy, setCopy] = useState<CopyState>('idle');
  const text = entry?.text ?? null;

  useEffect(() => {
    if (copy === 'idle') {
      return;
    }
    const timer = setTimeout(() => setCopy('idle'), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copy]);

  function copyText(): void {
    if (text === null) {
      return;
    }
    navigator.clipboard.writeText(text).then(
      () => setCopy('copied'),
      () => setCopy('failed'),
    );
  }

  return (
    <section className="last latest" aria-labelledby="h-last">
      <div className="last-top">
        <h2 id="h-last">Posledný prepis</h2>
        {entry && <RecordedAt timestamp={entry.completedAt} />}
      </div>
      <p className={text === null ? 'empty' : 'transcript'}>{text ?? fallback}</p>
      <div className="last-actions">
        <button type="button" className={copy === 'copied' ? 'btn ok' : 'btn'} disabled={text === null} onClick={copyText} aria-live="polite">
          <CopyLabel state={copy} />
        </button>
        {entry?.durationMs != null && <span><Glyph name="wave" />{duration(entry.durationMs)}</span>}
      </div>
    </section>
  );
}
