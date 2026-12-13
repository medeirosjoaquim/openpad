import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, LANGUAGE_LABELS, type Language, type Run, type StaffPad as Pad } from '../api';
import { useAuth } from '../auth';
import { CodeEditor } from '../components/CodeEditor';
import { Markdown } from '../components/Markdown';
import { Workspace } from '../components/Workspace';
import { usePadSession } from '../usePadSession';

const TEST_TEMPLATES: Record<Language, string> = {
  javascript: '// Call the candidate\'s functions here, e.g. assert.equal(add(1, 2), 3)\ntest("example", () => {\n  assert.equal(1 + 1, 2);\n});\n',
  typescript: '// Call the candidate\'s functions here, e.g. expect(add(1, 2)).toEqual(3)\ntest("example", () => {\n  expect(1 + 1).toEqual(2);\n});\n',
  python: '# Call the candidate\'s functions here, e.g. assert_equal(add(1, 2), 3)\n@test("example")\ndef _():\n    assert_equal(1 + 1, 2)\n',
  java: '// Call the candidate\'s classes here, e.g. assertEquals(3, Solution.add(1, 2))\npublic class Tests extends TestSuite {\n    public void run() {\n        test("example", () -> assertEquals(2, 1 + 1));\n    }\n}\n',
};

export function AdminPad() {
  const { id = '' } = useParams();
  const [data, setData] = useState<{ pad: Pad; runs: Run[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<{ pad: Pad; runs: Run[] }>(`/api/pads/${encodeURIComponent(id)}`)
      .then(setData)
      .catch((e) => setError(e.message));
  }, [id]);
  if (error) return <div className="center-page"><div className="card"><h2>Error</h2><p>{error}</p><Link to="/admin">Back</Link></div></div>;
  if (!data) return <div className="center-page muted">Loading…</div>;
  return <InterviewerWorkspace pad={data.pad} runs={data.runs} />;
}

function InterviewerWorkspace({ pad: initialPad, runs: initialRuns }: { pad: Pad; runs: Run[] }) {
  const { user } = useAuth();
  const [pad, setPad] = useState(initialPad);
  const [tests, setTests] = useState(initialPad.tests ?? {});
  const [hasTests, setHasTests] = useState(initialPad.hasTests);
  const [remoteNotes, setRemoteNotes] = useState<{ notes: string; by: string } | null>(null);
  const session = usePadSession({
    wsQuery: `padId=${encodeURIComponent(pad.id)}`,
    runUrl: `/api/pads/${encodeURIComponent(pad.id)}/run`,
    initial: { language: pad.language, status: pad.status },
    initialRun: initialRuns[0] ?? null,
    me: { name: user?.displayName ?? 'Interviewer', role: user?.role ?? 'interviewer' },
    onMessage: (m) => {
      if (m.t === 'tests') {
        setTests((m.tests as Pad['tests']) ?? {});
        setHasTests(m.hasTests as Pad['hasTests']);
      } else if (m.t === 'notes') {
        setRemoteNotes({ notes: String(m.notes), by: String(m.by) });
      }
    },
  });
  const [runs, setRuns] = useState(initialRuns);
  const [leftTab, setLeftTab] = useState<'problem' | 'tests'>('problem');
  const nav = useNavigate();

  useEffect(() => {
    if (session.lastRun && !runs.some((r) => r.id === session.lastRun!.id)) setRuns((rs) => [session.lastRun!, ...rs].slice(0, 30));
  }, [session.lastRun, runs]);

  const problem = pad.problem;

  async function setStatus(status: 'active' | 'ended') {
    if (status === 'ended' && !confirm('End this interview? Nobody will be able to edit or run code.')) return;
    const r = await api<{ pad: Pad }>(`/api/pads/${pad.id}`, { method: 'PATCH', body: { status } });
    setPad(r.pad);
    session.setStatus(r.pad.status);
  }

  async function remove() {
    if (!confirm('Delete this interview permanently, including code and run history?')) return;
    await api(`/api/pads/${pad.id}`, { method: 'DELETE' });
    nav('/admin');
  }

  const left = (
    <div className="problem-pane">
      <div className="pane-tabs">
        <button className={leftTab === 'problem' ? 'active' : ''} onClick={() => setLeftTab('problem')}>Problem</button>
        <button className={leftTab === 'tests' ? 'active' : ''} onClick={() => setLeftTab('tests')}>
          Tests {!pad.testsVisible && <span className="muted small">(hidden from candidate)</span>}
        </button>
      </div>
      {leftTab === 'tests' ? (
        <TestsEditor
          key={session.language}
          padId={pad.id}
          language={session.language}
          value={tests[session.language] ?? ''}
          disabled={session.status !== 'active'}
          onSaved={(t, h) => {
            setTests((prev) => ({ ...prev, [session.language]: t }));
            setHasTests(h);
          }}
        />
      ) : (
        <div className="pane-scroll">
          {problem ? (
            <>
              <h1 className="problem-title">{problem.title} <span className={`diff ${problem.difficulty}`}>{problem.difficulty}</span></h1>
              <Markdown source={problem.description} />
            </>
          ) : (
            <p className="muted">Blank pad, no problem attached. Use the Tests tab to add tests on the fly.</p>
          )}
        </div>
      )}
    </div>
  );

  const right = (
    <div className="sidebar">
      <section>
        <h3>Candidate link</h3>
        <CopyField value={pad.candidateUrl} />
        <p className="muted small">Anyone with this link joins as the candidate. Other interviewers can open this interview from their Interviews list.</p>
        <button
          className="btn small"
          onClick={async () => {
            if (!window.confirm('Create a new candidate link? The current link stops working and a connected candidate is disconnected.')) return;
            try {
              setPad((await api<{ pad: Pad }>(`/api/pads/${encodeURIComponent(pad.id)}/link`, { method: 'POST', body: {} })).pad);
            } catch (e) {
              window.alert((e as Error).message);
            }
          }}
        >
          New link
        </button>
      </section>
      <section>
        <h3>Status</h3>
        <div className="row">
          <span className={`badge ${session.status}`}>{session.status}</span>
          {session.status === 'active' ? (
            <button className="btn danger small" onClick={() => setStatus('ended')}>End interview</button>
          ) : (
            <button className="btn small" onClick={() => setStatus('active')}>Reopen</button>
          )}
        </div>
        {pad.createdByName && <p className="muted small">Created by {pad.createdByName}</p>}
        <Link className="btn small" to={`/admin/pads/${pad.id}/review`}>Review: timeline, runs &amp; playback</Link>
      </section>
      <section className="grow">
        <h3>Interviewer notes</h3>
        <Notes padId={pad.id} initial={pad.notes} remote={remoteNotes} />
      </section>
      <section>
        <h3>Run history</h3>
        <ul className="history">
          {runs.length === 0 && <li className="muted small">No runs yet.</li>}
          {runs.map((r) => {
            const t = r.result.tests;
            return (
              <li key={r.id}>
                <span className={`hdot status-${r.result.status}`} />
                <span>{r.mode === 'test' ? 'Tests' : 'Run'} · {LANGUAGE_LABELS[r.language]}</span>
                {t && <span className="muted"> · {t.filter((x) => x.passed).length}/{t.length}</span>}
                <span className="muted small"> · {r.actorName || r.actor} · {new Date(r.createdAt).toLocaleTimeString()}</span>
              </li>
            );
          })}
        </ul>
      </section>
      {user?.role === 'admin' && (
        <section>
          <button className="btn ghost danger small" onClick={remove}>Delete interview</button>
        </section>
      )}
    </div>
  );

  return (
    <Workspace
      session={session}
      languages={pad.languages}
      hasTests={Boolean(hasTests[session.language])}
      noTestsHint={`No ${LANGUAGE_LABELS[session.language]} tests yet. Add them in the Tests tab on the left, then Save tests.`}
      left={left}
      right={right}
      headerLeft={
        <>
          <Link to="/admin" className="logo">⟨/⟩ OpenPad</Link>
          <span className="sep" />
          <span className="title">{pad.title}</span>
          {pad.candidateName && <span className="muted small"> · {pad.candidateName}</span>}
        </>
      }
    />
  );
}

function TestsEditor({ padId, language, value, disabled, onSaved }: {
  padId: string;
  language: Language;
  value: string;
  disabled: boolean;
  onSaved: (tests: string, hasTests: Pad['hasTests']) => void;
}) {
  const [draft, setDraft] = useState(value);
  const [state, setState] = useState<'clean' | 'dirty' | 'saving' | 'error'>('clean');
  const [error, setError] = useState<string | null>(null);
  // Another interviewer saved: take their version unless we're mid-edit.
  useEffect(() => {
    if (state === 'clean') setDraft(value);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  async function save() {
    setState('saving');
    try {
      const r = await api<{ tests: string; hasTests: Pad['hasTests'] }>(`/api/pads/${padId}/tests`, { method: 'PUT', body: { language, tests: draft } });
      onSaved(r.tests, r.hasTests);
      setState('clean');
      setError(null);
    } catch (e) {
      setState('error');
      setError((e as Error).message);
    }
  }

  return (
    <div className="tests-editor">
      <div className="row toolbar">
        <span className="muted small">Tests for {LANGUAGE_LABELS[language]} in this interview</span>
        <div className="spacer" />
        {!draft.trim() && <button className="btn small ghost" disabled={disabled} onClick={() => { setDraft(TEST_TEMPLATES[language]); setState('dirty'); }}>Insert template</button>}
        <button className="btn small primary" disabled={disabled || state === 'clean' || state === 'saving'} onClick={save}>
          {state === 'saving' ? 'Saving…' : 'Save tests'}
        </button>
      </div>
      {error && <div className="form-error">{error}</div>}
      <div className="pane-editor">
        <CodeEditor value={draft} language={language} readOnly={disabled} minimal onChange={(v) => { setDraft(v); setState('dirty'); }} />
      </div>
    </div>
  );
}

function CopyField({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="copy-field">
      <input readOnly value={value} onFocus={(e) => e.target.select()} />
      <button
        className="btn small"
        onClick={async () => {
          await navigator.clipboard.writeText(value);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}
      >
        {copied ? 'Copied' : 'Copy'}
      </button>
    </div>
  );
}

function Notes({ padId, initial, remote }: { padId: string; initial: string; remote: { notes: string; by: string } | null }) {
  const [notes, setNotes] = useState(initial);
  const [state, setState] = useState<'saved' | 'saving' | 'dirty' | 'error'>('saved');
  const [lastBy, setLastBy] = useState<string | null>(null);
  const timer = useRef<number | null>(null);
  useEffect(() => {
    if (remote && state === 'saved') {
      setNotes(remote.notes);
      setLastBy(remote.by);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remote]);
  function change(v: string) {
    setNotes(v);
    setState('dirty');
    if (timer.current) clearTimeout(timer.current);
    timer.current = window.setTimeout(async () => {
      setState('saving');
      try {
        await api(`/api/pads/${padId}`, { method: 'PATCH', body: { notes: v } });
        setState('saved');
        setLastBy(null);
      } catch {
        setState('error');
      }
    }, 600);
  }
  return (
    <>
      <textarea className="notes" value={notes} onChange={(e) => change(e.target.value)} placeholder="Shared with all interviewers. Never visible to the candidate." />
      <div className="muted small">
        {state === 'saved' ? (lastBy ? `Updated by ${lastBy}` : 'Saved') : state === 'saving' ? 'Saving…' : state === 'error' ? 'Failed to save' : 'Editing…'}
      </div>
    </>
  );
}
