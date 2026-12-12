import type { ReactNode } from 'react';
import { LANGUAGE_LABELS, type Language } from '../api';
import { colorFor, type usePadSession } from '../usePadSession';
import { CollabEditor } from './CollabEditor';
import { OutputPanel } from './OutputPanel';

type Session = ReturnType<typeof usePadSession>;

interface Props {
  session: Session;
  languages: Language[];
  hasTests: boolean;
  /** Explanation shown when there are no tests for the current language. */
  noTestsHint?: string;
  left?: ReactNode;
  right?: ReactNode;
  headerLeft: ReactNode;
  headerRight?: ReactNode;
}

export function Workspace({ session, languages, hasTests, noTestsHint = 'There are no tests for this language yet.', left, right, headerLeft, headerRight }: Props) {
  const ended = session.status !== 'active';
  const busy = Boolean(session.running);
  return (
    <div className="workspace">
      <header className="ws-header">
        <div className="ws-header-left">{headerLeft}</div>
        <div className="ws-controls">
          <select value={session.language} disabled={ended} onChange={(e) => session.changeLanguage(e.target.value as Language)} aria-label="Language">
            {languages.map((l) => (
              <option key={l} value={l}>{LANGUAGE_LABELS[l]}</option>
            ))}
          </select>
          <button className="btn" disabled={ended || busy} onClick={() => session.run('run')} title="Ctrl/⌘ + Enter">
            ▶ Run
          </button>
          <button
            className="btn primary"
            disabled={ended || busy || !hasTests}
            onClick={() => session.run('test')}
            title={hasTests ? 'Run the test suite' : noTestsHint}
          >
            ✓ Run tests
          </button>
        </div>
        <div className="ws-header-right">
          <Presence session={session} />
          {headerRight}
        </div>
      </header>
      {ended && <div className="banner">This interview has ended. The pad is read-only.</div>}
      <div className={`ws-body ${left ? 'with-left' : ''} ${right ? 'with-right' : ''}`}>
        {left && <aside className="ws-left">{left}</aside>}
        <main className="ws-main">
          <div className="ws-editor">
            <CollabEditor
              ytext={session.ytext}
              awareness={session.awareness}
              language={session.language}
              readOnly={ended || !session.synced}
              onRun={() => !ended && !busy && session.run('run')}
            />
          </div>
          <OutputPanel run={session.lastRun} running={session.running} error={session.error} noTestsHint={hasTests ? undefined : noTestsHint} />
        </main>
        {right && <aside className="ws-right">{right}</aside>}
      </div>
    </div>
  );
}

const ROLE_LABEL = { candidate: 'Candidate', interviewer: 'Interviewer', admin: 'Admin' } as const;

function Presence({ session }: { session: Session }) {
  return (
    <div className="presence" title={session.connected ? 'Connected' : 'Reconnecting…'}>
      <span className={`dot ${session.connected ? 'on' : 'off'}`} />
      {session.peers.map((p) => (
        <span
          key={p.id}
          className="avatar"
          style={{ background: colorFor(p.name, p.role) }}
          title={`${p.name} (${ROLE_LABEL[p.role]})${p.id === session.myId ? ' — you' : ''}`}
        >
          {(p.name || '?').slice(0, 1).toUpperCase()}
        </span>
      ))}
    </div>
  );
}
