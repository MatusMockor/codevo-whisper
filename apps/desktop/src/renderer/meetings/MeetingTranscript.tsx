import { useEffect, useId, useRef, useState } from 'react';
import { formatClock, MAX_SPEAKER_NAME_CHARS, speakerName, speakerNameInput, type Meeting, type MeetingSummary, type Turn } from '../../shared/meetings';
import { Glyph } from '../components/Glyph';
import type { Live } from '../home/live-value';
import { phaseLabel } from './meeting-copy';
import { speakerTone } from './speaker-lanes';
import { useTurnPlayer } from './use-turn-player';

type TranscriptProps = { summary: MeetingSummary; meeting: Live<Meeting | null> };

type TurnSpeakerProps = { meetingId: string; label: string; shown: string };

type Editing = { kind: 'idle' } | { kind: 'editing' } | { kind: 'failed' };

function TurnSpeaker({ meetingId, label, shown }: TurnSpeakerProps) {
  const [state, setState] = useState<Editing>({ kind: 'idle' });
  const button = useRef<HTMLButtonElement>(null);
  const refocus = useRef(false);
  const open = useRef(false);
  const editing = state.kind === 'editing';
  const given = shown === label ? '' : shown;

  useEffect(() => {
    if (editing || !refocus.current) return;
    refocus.current = false;
    button.current?.focus();
  }, [editing]);

  function close(value: string | null, focusButton: boolean): void {
    if (!open.current) return;
    open.current = false;
    refocus.current = focusButton;
    const name = value === null ? given : speakerNameInput(value);
    if (name === null) {
      setState({ kind: 'failed' });
      return;
    }
    setState({ kind: 'idle' });
    if (name === given) return;
    window.codevo.renameMeetingSpeaker(meetingId, label, name).catch((error: unknown) => {
      console.error('Renaming the speaker failed', error);
      setState({ kind: 'failed' });
    });
  }

  if (editing) {
    return (
      <input
        className="turn-name-input"
        type="text"
        autoFocus
        autoComplete="off"
        spellCheck={false}
        maxLength={MAX_SPEAKER_NAME_CHARS}
        defaultValue={given}
        placeholder={label}
        aria-label={`Meno hovoriaceho ${label}`}
        onBlur={(event) => close(event.target.value, false)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            close(event.currentTarget.value, true);
          }
          if (event.key === 'Escape') close(null, true);
        }}
      />
    );
  }
  return (
    <>
      <b>
        <button ref={button} type="button" className="turn-name" aria-label={`Premenovať hovoriaceho ${shown}`} title="Premenovať hovoriaceho" onClick={() => { open.current = true; setState({ kind: 'editing' }); }}>
          {shown}
        </button>
      </b>
      {state.kind === 'failed' && (
        <p className="load-error" role="alert">
          Meno sa nepodarilo uložiť. Skúste to znova.
        </p>
      )}
    </>
  );
}

const turnKey = (turn: Turn) => `${turn.t0Ms}-${turn.speaker}`;

function TranscriptBody({ summary, meeting }: TranscriptProps) {
  const { phase } = summary;
  const player = useTurnPlayer(summary.id);
  if (phase.kind === 'failed') {
    return (
      <p className="load-error" role="alert">
        {phase.error}
      </p>
    );
  }
  if (phase.kind !== 'ready') {
    return (
      <p className="empty" role="status">
        {phase.kind === 'stopped' ? 'Stretnutie čaká na prepis.' : `${phaseLabel(phase)}…`}
      </p>
    );
  }
  if (meeting.kind === 'loading') {
    return <p className="empty">Načítava sa prepis…</p>;
  }
  if (meeting.kind === 'failed' || meeting.value === null) {
    return (
      <p className="load-error" role="alert">
        Prepis sa nepodarilo načítať.
      </p>
    );
  }
  if (meeting.value.turns.length === 0) {
    return <p className="empty">V nahrávke sa nenašla žiadna reč.</p>;
  }
  return (
    <>
      {player.failed && (
        <p className="load-error" role="alert">
          Nahrávku sa nepodarilo prehrať.
        </p>
      )}
      <ol className="meeting-transcript" aria-label="Prepis stretnutia">
        {meeting.value.turns.map((turn) => {
          const key = turnKey(turn);
          const playing = player.playing === key;
          const label = `${playing ? 'Zastaviť' : 'Prehrať'} úsek ${formatClock(turn.t0Ms)}`;
          return (
            <li key={key} className={`turn spk-${speakerTone(turn.speaker)}`}>
              <time>{formatClock(turn.t0Ms)}</time>
              <span className="turn-bar" aria-hidden="true" />
              <div>
                <div className="turn-head">
                  <TurnSpeaker meetingId={summary.id} label={turn.speaker} shown={speakerName(summary.speakerNames, turn.speaker)} />
                  <button type="button" className="turn-play" aria-label={label} title={label} aria-pressed={playing} onClick={() => player.toggle(key, turn)}>
                    <Glyph name={playing ? 'stop' : 'play'} size="sm" />
                  </button>
                </div>
                <p>{turn.text}</p>
              </div>
            </li>
          );
        })}
      </ol>
    </>
  );
}

export function MeetingTranscript(props: TranscriptProps) {
  const id = useId();
  return (
    <section className="meeting-part meeting-part-transcript" aria-labelledby={id}>
      <div className="part-top">
        <h3 id={id}>Prepis</h3>
      </div>
      <TranscriptBody {...props} />
    </section>
  );
}
