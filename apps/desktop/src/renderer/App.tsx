import { lazy, Suspense, useCallback, useEffect, useState, type Ref } from 'react';
import { panelId, Rail, tabId } from './components/Rail';
import { railBadges } from './home/readiness';
import { useDictation, type Dictation } from './home/use-dictation';
import { isPageOnly, pageDefinition, pageFromHash, type NavTarget, type PageId } from './navigation';
import { Home } from './pages/Home';
import { useHeadingFocus } from './components/use-heading-focus';
import { useSectionFocusRequests } from './components/use-section-focus';
import type { PaletteRequest } from './palette/CommandPalette';
import { paletteEntries, type PaletteEntry } from './palette/palette-entries';
import { usePaletteShortcut } from './palette/use-palette-shortcut';
import { settingsGroups } from './settings/settings-catalog';
import { SETTINGS_PLATFORM } from './settings/settings-platform';
import { useSettings } from './settings/use-settings';

const HistoryPanel = lazy(() => import('./components/HistoryPanel').then((m) => ({ default: m.HistoryPanel })));
const Meetings = lazy(() => import('./pages/Meetings').then((m) => ({ default: m.Meetings })));
const Onboarding = lazy(() => import('./pages/Onboarding').then((m) => ({ default: m.Onboarding })));
const Privacy = lazy(() => import('./pages/Privacy').then((m) => ({ default: m.Privacy })));
const Settings = lazy(() => import('./pages/Settings').then((m) => ({ default: m.Settings })));
const Transcription = lazy(() => import('./pages/Transcription').then((m) => ({ default: m.Transcription })));
const CommandPalette = lazy(() => import('./palette/CommandPalette').then((m) => ({ default: m.CommandPalette })));

const INSET_TITLE_BAR = navigator.userAgent.includes('Mac');

const PALETTE_ENTRIES = paletteEntries(settingsGroups(SETTINGS_PLATFORM, SETTINGS_PLATFORM === 'linux'));

type PageContentProps = { target: NavTarget; dictation: Dictation; onNavigate: (target: NavTarget) => void; onOpenPalette: (query: string) => void };

function PageContent({ target, dictation, onNavigate, onOpenPalette }: PageContentProps) {
  if (target.page === 'home') {
    return <Home dictation={dictation} onNavigate={onNavigate} />;
  }
  if (target.page === 'history') {
    return <div className="page"><HistoryPanel /></div>;
  }
  if (target.page === 'meetings') {
    return <Meetings onNavigate={onNavigate} />;
  }
  if (target.page === 'settings') {
    return <Settings target={target} onNavigate={onNavigate} onOpenPalette={onOpenPalette} />;
  }
  if (target.page === 'transcription') {
    return <Transcription target={target} dictation={dictation} onNavigate={onNavigate} />;
  }
  return <Privacy onNavigate={onNavigate} />;
}

function PageHead({ page, heading }: { page: PageId; heading: Ref<HTMLHeadingElement> }) {
  const { label, title, lead } = pageDefinition(page);
  return (
    <div className={page === 'home' || page === 'history' ? 'visually-hidden' : 'phead'}>
      <div>
        {title !== label && <p className="kick">{label}</p>}
        <h1 ref={heading} tabIndex={-1}>
          {title}
        </h1>
        {lead !== undefined && <p className="sub">{lead}</p>}
      </div>
    </div>
  );
}

function Shell() {
  const [target, setTarget] = useState<NavTarget>(() => ({ page: pageFromHash(window.location.hash) }));
  const dictation = useDictation();
  const badges = dictation.status.kind === 'ready' ? railBadges(dictation.status.value, dictation.issue) : {};

  const [palette, setPalette] = useState<PaletteRequest | null>(null);

  const navigate = useCallback((next: NavTarget) => setTarget({ ...next }), []);
  const { heading, openWithHeading } = useHeadingFocus(target, setTarget);
  const runEntry = useCallback(
    (entry: PaletteEntry) => {
      if (isPageOnly(entry.target)) {
        openWithHeading(entry.target);
        return;
      }
      navigate(entry.target);
    },
    [navigate, openWithHeading],
  );
  const openPalette = useCallback((query: string) => setPalette({ query }), []);
  const togglePalette = useCallback(() => setPalette((current) => (current === null ? { query: '' } : null)), []);

  useEffect(() => window.codevo.on('open-page', (page) => setTarget({ page })), []);
  useSectionFocusRequests(navigate);
  usePaletteShortcut(togglePalette);

  return (
    <div className={INSET_TITLE_BAR ? 'shell inset' : 'shell'}>
      <div className="body">
        <Rail selected={target.page} badges={badges} onSelect={(page) => setTarget({ page })} onUpdate={() => navigate({ page: 'settings', setting: 'updates' })} />
        <main className="main">
          <section key={target.page} className="panel" role="tabpanel" id={panelId(target.page)} aria-labelledby={tabId(target.page)}>
            <PageHead page={target.page} heading={heading} />
            <Suspense fallback={null}>
              <PageContent target={target} dictation={dictation} onNavigate={navigate} onOpenPalette={openPalette} />
            </Suspense>
          </section>
        </main>
      </div>
      {palette !== null && (
        <Suspense fallback={null}>
          <CommandPalette request={palette} entries={PALETTE_ENTRIES} onClose={() => setPalette(null)} onRun={runEntry} />
        </Suspense>
      )}
    </div>
  );
}

export function App() {
  const settings = useSettings();
  if (settings.kind === 'loading') {
    return null;
  }
  if (settings.kind === 'ready' && !settings.value.onboardingDone) {
    return (
      <Suspense fallback={null}>
        <Onboarding settings={settings.value} />
      </Suspense>
    );
  }
  return <Shell />;
}
