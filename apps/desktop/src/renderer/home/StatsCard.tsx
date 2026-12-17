import { useMemo, useRef, useState } from 'react';
import type { DayStats, StatsPeriod } from '../../shared/stats';
import { summarize, TYPING_WORDS_PER_MINUTE } from '../../shared/stats-summary';
import { Glyph } from '../components/Glyph';
import { PeriodSwitch } from '../components/PeriodSwitch';
import { DailyWordsChart } from './DailyWordsChart';
import { KpiRow, TodaySummary } from './KpiRow';
import { liveValueOr, useLiveValue } from './live-value';
import { StreakPanel } from './StreakPanel';
import { useToday } from './use-today';

const loadStats = () => window.codevo.getStats();
const EMPTY_DAYS: readonly DayStats[] = [];

export function StatsCard() {
  const [period, setPeriod] = useState<StatsPeriod>('today');
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const stats = useLiveValue('stats-changed', loadStats);
  const today = useToday();
  const days = liveValueOr(stats, EMPTY_DAYS);
  const daily = useMemo(() => summarize(days, 'today', today), [days, today]);
  const summary = useMemo(() => (open ? summarize(days, period, today) : daily), [days, period, today, open, daily]);

  const openModal = (): void => {
    setOpen(true);
    dialog.current?.showModal();
  };

  return (
    <section className="today" aria-labelledby="today-title">
      <div className="today-head">
        <h2 id="today-title">Dnes</h2>
        <button type="button" className="btn ghost" aria-haspopup="dialog" onClick={openModal}>
          <Glyph name="stats" /> Štatistiky <Glyph name="chev" size="sm" />
        </button>
      </div>
      {stats.kind === 'failed' && <p className="load-error" role="alert">Štatistiky sa nepodarilo načítať.</p>}
      <TodaySummary summary={daily} />
      <dialog className="st-card" ref={dialog} aria-labelledby="h-stats" onClose={() => setOpen(false)}>
        {open && (
          <>
            <div className="st-head">
              <h2 id="h-stats">Štatistiky</h2>
              <PeriodSwitch value={period} onChange={setPeriod} />
              <button type="button" className="iconbtn" aria-label="Zavrieť štatistiky" onClick={() => dialog.current?.close()}><Glyph name="x" /></button>
            </div>
            <KpiRow summary={summary} />
            <div className="st-body">
              <DailyWordsChart days={days} today={today} />
              <StreakPanel days={days} today={today} summary={summary} />
            </div>
            <div className="st-foot">
              <p className="privline">
                <Glyph name="lock" size="sm" />
                <span>Štatistiky sú len súčty čísel na tomto zariadení, bez textu.</span>
              </p>
              <p className="st-note">Ušetrený čas je odhad oproti písaniu {TYPING_WORDS_PER_MINUTE} slov za minútu.</p>
            </div>
          </>
        )}
      </dialog>
    </section>
  );
}
