import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { api, type CandidatePad as Pad, type Language } from '../api';
import { CodeEditor } from '../components/CodeEditor';
import { Markdown } from '../components/Markdown';
import { Workspace } from '../components/Workspace';
import { usePadSession } from '../usePadSession';

export function CandidatePad() {
  const { token = '' } = useParams();
  const [pad, setPad] = useState<Pad | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<{ pad: Pad }>(`/api/c/${encodeURIComponent(token)}`)
      .then((r) => setPad(r.pad))
      .catch((e) => setError(e.message));
  }, [token]);

  if (error) return <div className="center-page"><div className="card"><h2>Interview not available</h2><p className="muted">{error}</p></div></div>;
  if (!pad) return <div className="center-page muted">Loading…</div>;
  return <CandidateWorkspace pad={pad} token={token} />;
}

function CandidateWorkspace({ pad, token }: { pad: Pad; token: string }) {
  const [hasTests, setHasTests] = useState(pad.hasTests);
  const [tests, setTests] = useState(pad.tests);
  const session = usePadSession({
    wsQuery: `token=${encodeURIComponent(token)}`,
    runUrl: `/api/c/${encodeURIComponent(token)}/run`,
    initial: { language: pad.language, status: pad.status },
    me: { name: pad.candidateName || 'Candidate', role: 'candidate' },
    onMessage: (m) => {
      if (m.t === 'tests') {
        setHasTests(m.hasTests as Partial<Record<Language, boolean>>);
        setTests(m.tests as Partial<Record<Language, string>> | undefined);
      }
    },
  });
  const [tab, setTab] = useState<'problem' | 'tests'>('problem');
  const problem = pad.problem;
  const visibleTests = tests?.[session.language];

  const left = problem || visibleTests ? (
    <div className="problem-pane">
      <div className="pane-tabs">
        <button className={tab === 'problem' ? 'active' : ''} onClick={() => setTab('problem')}>Problem</button>
        {visibleTests && <button className={tab === 'tests' ? 'active' : ''} onClick={() => setTab('tests')}>Tests</button>}
      </div>
      {tab === 'tests' && visibleTests ? (
        <div className="pane-editor">
          <CodeEditor value={visibleTests} language={session.language} readOnly minimal />
        </div>
      ) : (
        <div className="pane-scroll">
          {problem ? (
            <>
              <h1 className="problem-title">{problem.title} <span className={`diff ${problem.difficulty}`}>{problem.difficulty}</span></h1>
              <Markdown source={problem.description} />
            </>
          ) : (
            <p className="muted">Your interviewer will explain the task.</p>
          )}
          {!pad.testsVisible && hasTests[session.language] && (
            <p className="muted small">The test suite is hidden. Use “Run tests” to see which cases pass.</p>
          )}
        </div>
      )}
    </div>
  ) : undefined;

  return (
    <Workspace
      session={session}
      languages={pad.languages}
      hasTests={Boolean(hasTests[session.language])}
      noTestsHint="This interview has no tests for this language yet. Your interviewer may add some."
      left={left}
      headerLeft={
        <>
          <span className="logo">⟨/⟩ OpenPad</span>
          <span className="sep" />
          <span className="title">{pad.title}</span>
        </>
      }
    />
  );
}
