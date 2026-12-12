import { useState, useEffect } from 'react';
import type { ExecutionResult, Run } from '../api';

const STATUS_LABEL: Record<ExecutionResult['status'], string> = {
  ok: 'Finished',
  error: 'Exited with error',
  timeout: 'Time limit exceeded',
  oom: 'Memory limit exceeded',
  compile_error: 'Compilation failed',
  internal_error: 'Runner error',
};

interface Props {
  run: Run | null;
  running: { mode: 'run' | 'test'; actor: string } | null;
  error: string | null;
  /** Set when there are no tests to run; shown in the Tests tab instead of the "press Run tests" hint. */
  noTestsHint?: string;
}

export function OutputPanel({ run, running, error, noTestsHint }: Props) {
  const [tab, setTab] = useState<'console' | 'tests'>('console');

  useEffect(() => {
    if (running) setTab(running.mode === 'test' ? 'tests' : 'console');
  }, [running]);
  useEffect(() => {
    if (run) setTab(run.mode === 'test' && run.result.tests?.length ? 'tests' : 'console');
  }, [run]);

  const tests = run?.mode === 'test' ? run.result.tests : null;
  const passed = tests?.filter((t) => t.passed).length ?? 0;

  return (
    <div className="output">
      <div className="output-tabs">
        <button className={tab === 'console' ? 'active' : ''} onClick={() => setTab('console')}>Console</button>
        <button className={tab === 'tests' ? 'active' : ''} onClick={() => setTab('tests')}>
          Tests
          {tests && <span className={`pill ${passed === tests.length && tests.length > 0 ? 'pass' : 'fail'}`}>{passed}/{tests.length}</span>}
        </button>
        <div className="spacer" />
        {running && <span className="muted"><span className="spinner" /> {running.mode === 'test' ? 'Running tests' : 'Running'}{running.actor !== 'me' ? ` · started by ${running.actor}` : ''}…</span>}
        {!running && run && (
          <span className={`muted status-${run.result.status}`}>
            {STATUS_LABEL[run.result.status]} · {run.language} · {(run.result.durationMs / 1000).toFixed(2)}s{run.actorName ? ` · ${run.actorName}` : ''}
            {run.result.exitCode !== null && run.result.exitCode !== 0 ? ` · exit ${run.result.exitCode}` : ''}
          </span>
        )}
      </div>
      <div className="output-body">
        {error && <div className="console-line err">{error}</div>}
        {tab === 'console' && <Console run={run} />}
        {tab === 'tests' && <Tests run={run} noTestsHint={noTestsHint} />}
      </div>
    </div>
  );
}

function Console({ run }: { run: Run | null }) {
  if (!run) return <div className="muted empty">Press <kbd>Run</kbd> (Ctrl/⌘ + Enter) to execute your code. Output from <code>console.log</code> / <code>print</code> shows up here.</div>;
  const r = run.result;
  return (
    <pre className="console">
      {r.stdout}
      {r.stdoutTruncated && <span className="sys">{'\n'}[output truncated]{'\n'}</span>}
      {r.stderr && <span className="err">{r.stdout && !r.stdout.endsWith('\n') ? '\n' : ''}{r.stderr}</span>}
      {r.stderrTruncated && <span className="sys">{'\n'}[stderr truncated]{'\n'}</span>}
      {!r.stdout && !r.stderr && <span className="sys">(no output)</span>}
    </pre>
  );
}

function Tests({ run, noTestsHint }: { run: Run | null; noTestsHint?: string }) {
  if (!run || run.mode !== 'test') {
    if (noTestsHint) return <div className="muted empty">{noTestsHint}</div>;
    return <div className="muted empty">Press <kbd>Run tests</kbd> to check your solution against the test suite.</div>;
  }
  const tests = run.result.tests ?? [];
  if (!tests.length) {
    return (
      <div className="empty">
        <div className="err">No test results — the program failed before tests could run.</div>
        <pre className="console err">{run.result.stderr}</pre>
      </div>
    );
  }
  return (
    <ul className="tests">
      {tests.map((t, i) => (
        <li key={i} className={t.passed ? 'pass' : 'fail'}>
          <span className="icon">{t.passed ? '✓' : '✗'}</span>
          <div>
            <div className="name">{t.name}{t.durationMs !== undefined && <span className="muted"> · {t.durationMs}ms</span>}</div>
            {t.error && <pre className="test-error">{t.error}</pre>}
          </div>
        </li>
      ))}
      {run.result.stdout && (
        <li className="logs">
          <div className="muted">Console output during tests</div>
          <pre className="console">{run.result.stdout}</pre>
        </li>
      )}
    </ul>
  );
}
