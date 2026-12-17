import type { AppStatus } from '../../shared/app-status';
import { Led } from '../components/Led';
import type { NavTarget } from '../navigation';
import { EngineSwitchError } from '../settings/EngineSwitchError';
import { useEngineSwitch } from '../settings/use-engine-switch';
import { bannerContent, type ActionContent } from './banner-content';
import type { EngineIssue } from './engine-issue';
import type { Live } from './live-value';
import { readinessSummary } from './readiness';
import { readinessActions, runCommand } from './readiness-actions';

type Navigate = (target: NavTarget) => void;

function Remedies({ content, onNavigate }: { content: ActionContent; onNavigate: Navigate }) {
  const { prefer, enableServer, failure } = useEngineSwitch();
  return (
    <>
      <p>{content.message}</p>
      <div className="row-btns">
        {readinessActions(content).map((action) => (
          <button key={action.id} type="button" className={action.primary ? 'btn primary' : 'btn'} onClick={() => runCommand(action.command, { navigate: onNavigate, prefer, enableServer })}>
            {action.label}
          </button>
        ))}
      </div>
      <EngineSwitchError message={failure} />
    </>
  );
}

type StatusProps = { status: Live<AppStatus>; issue: EngineIssue | null; onNavigate: Navigate };

export function DictationStatus({ status, issue, onNavigate }: StatusProps) {
  if (status.kind === 'loading') return <p role="status">Overujem pripravenosť…</p>;
  if (status.kind === 'failed') return <p role="alert">Stav aplikácie sa nepodarilo zistiť.</p>;

  const content = bannerContent(status.value, issue);
  const { state, label } = readinessSummary(status.value, issue);
  return (
    <div className={`banner ${state}`} role="status">
      <h2><Led state={state} large />{label}</h2>
      {content.kind === 'ready' && <p className="msg">{content.verb} <kbd>{content.hotkeyLabel}</kbd> a hovorte.</p>}
      {content.kind === 'paused' && <p>Diktovanie obnovíte cez Pokračovať v menu na lište.</p>}
      {content.kind === 'action' && <Remedies content={content} onNavigate={onNavigate} />}
    </div>
  );
}
