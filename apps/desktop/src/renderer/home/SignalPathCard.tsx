import { useState } from 'react';
import { Glyph, type GlyphName } from '../components/Glyph';
import { Led } from '../components/Led';
import type { NavTarget } from '../navigation';
import { usePermissions } from '../settings/use-permissions';
import { DictationStatus } from './DictationStatus';
import { DEFAULT_MICROPHONE, signalPathNodes, type PathInput, type PathNodeId } from './signal-path';
import type { Dictation } from './use-dictation';
import { Waveform } from './Waveform';

const ICONS: Record<PathNodeId, GlyphName> = {
  microphone: 'mic', hotkey: 'key', transcription: 'wave', ai: 'spark', insertion: 'insert',
};

type Navigate = (target: NavTarget) => void;

function PathDetails({ onNavigate, ...input }: Omit<PathInput, 'permissions'> & { onNavigate: Navigate }) {
  const { permissions } = usePermissions();
  const nodes = signalPathNodes({ ...input, permissions: permissions.kind === 'ready' ? permissions.value : null });
  return (
    <section className="path-details" aria-label="Od klávesu po vložený text">
      {nodes.map((node) => (
        <button key={node.id} type="button" className={`node ${node.state}`} onClick={() => onNavigate(node.target)}>
          <Glyph name={ICONS[node.id]} />
          <strong>{node.name}</strong>
          <span>{node.keyLabel !== null && <kbd>{node.keyLabel}</kbd>} {node.value}<small>{node.meta}</small></span>
          <Led state={node.state} />
          <Glyph name="chev" />
        </button>
      ))}
    </section>
  );
}

export function SignalPathCard({ dictation, onNavigate }: { dictation: Dictation; onNavigate: Navigate }) {
  const { status, settings, route, issue } = dictation;
  const [expanded, setExpanded] = useState(false);
  const input = status.kind === 'ready' && settings.kind === 'ready' && route !== null
    ? { status: status.value, settings: settings.value, route }
    : null;
  return (
    <div>
      <div className="home-hero">
        <DictationStatus status={status} issue={issue} onNavigate={onNavigate} />
        {input !== null && (
          <button type="button" className="path-toggle" aria-describedby="dictation-route" aria-label="Podrobnosti diktovania" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            <Glyph name="mic" />
            <span>{input.settings.microphones[0]?.label ?? DEFAULT_MICROPHONE}</span>
            ·
            <span id="dictation-route" title={input.route.label}>{input.route.summary}</span>
            <Glyph name="chev" />
          </button>
        )}
        <Waveform />
      </div>
      {expanded && input !== null && <PathDetails {...input} onNavigate={onNavigate} />}
    </div>
  );
}
