import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, LANGUAGE_LABELS, type ExecutionResult, type Language, type StaffPad } from '../api';
import { CodeEditor } from '../components/CodeEditor';
import { OutputPanel } from '../components/OutputPanel';

interface ReviewRun {
  id: string;
  mode: 'run' | 'test';
  language: Language;
  actor: 'candidate' | 'interviewer' | 'admin';
  actorName: string;
  status: string;
  code: string;
  result: ExecutionResult;
  passed: number | null;
  total: number | null;
  createdAt: number;
}

interface ReviewEvent {
  id: string;
  type: string;
  actorRole: string;
  actorName: string;
  data: Record<string, unknown>;
  createdAt: number;
}

interface Snapshot {
  id: string;
  language: Language;
  code: string;
  createdAt: number;
}

interface Review {
  pad: StaffPad;
  summary: {
    createdAt: number;
    startedAt: number | null;
    endedAt: number | null;
    durationMs: number | null;
    candidateConnectedMs: number;
    firstRunAt: number | null;
    runs: number;
    candidateRuns: number;
    testRuns: number;
    lastTest: { passed: number; total: number; at: number; language: Language } | null;
    bestTest: { passed: number; total: number; at: number; language: Language } | null;
    languagesUsed: Language[];
    finalCode: Partial<Record<Language, string>>;
  };
  runs: ReviewRun[];
  events: ReviewEvent[];
  snapshots: Snapshot[];
}

const fmtDuration = (ms: number | null) => {
  if (ms === null) return '—';
  const s = Math.round(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h}h ${m}m` : `${m}m ${s % 60}s`;
};
const clock = (t: number) => new Date(t).toLocaleTimeString();

export function PadReview() {
  const { id = '' } = useParams();
  const [review, setReview] = useState<Review | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<'playback' | 'run' | 'final'>('playback');
  const [selectedRun, setSelectedRun] = useState<string | null>(null);
  const [snapIndex, setSnapIndex] = useState(0);

  useEffect(() => {
    api<Review>(`/api/pads/${encodeURIComponent(id)}/review`)
      .then((r) => {
        setReview(r);
        setSnapIndex(Math.max(0, r.snapshots.length - 1));
        const lastRun = r.runs.at(-1);
        if (lastRun) setSelectedRun(lastRun.id);
      })
      .catch((e) => setError(e.message));
  }, [id]);

  const start = review?.summary.startedAt ?? review?.summary.createdAt ?? 0;
  const rel = (t: number) => {
    const d = Math.round((t - start) / 1000);
    const sign = d < 0 ? '-' : '';
    const a = Math.abs(d);
    return `${sign}${String(Math.floor(a / 60)).padStart(2, '0')}:${String(a % 60).padStart(2, '0')}`;
  };

  const run = useMemo(() => review?.runs.find((r) => r.id === selectedRun) ?? null, [review, selectedRun]);

  if (error) return <div className="page"><div className="form-error">{error}</div></div>;
  if (!review) return <div className="page muted">Loading…</div>;
  const { pad, summary } = review;
  const snap = review.snapshots[snapIndex];
  const score = (t: { passed: number; total: number } | null) => (t ? `${t.passed}/${t.total}` : '—');

  return (
    <div className="page review">
      <div className="page-header">
        <div>
          <h1>{pad.title}</h1>
          <div className="muted small">
            {pad.candidateName || 'Candidate'} · {pad.problem?.title ?? 'Blank pad'} · <span className={`badge ${pad.status}`}>{pad.status}</span>
            {pad.createdByName && <> · created by {pad.createdByName}</>}
          </div>
        </div>
        <div className="spacer" />
        <Link className="btn" to={`/admin/pads/${pad.id}`}>Open pad</Link>
      </div>

      <div className="stats">
        <Stat label="Duration" value={fmtDuration(summary.durationMs)} hint={summary.startedAt ? `${clock(summary.startedAt)} → ${summary.endedAt ? clock(summary.endedAt) : 'ongoing'}` : 'candidate never joined'} />
        <Stat label="Candidate connected" value={fmtDuration(summary.candidateConnectedMs)} />
        <Stat label="Runs" value={`${summary.candidateRuns} / ${summary.runs}`} hint="by candidate / total" />
        <Stat label="Last test result" value={score(summary.lastTest)} hint={summary.lastTest ? LANGUAGE_LABELS[summary.lastTest.language] : 'no test runs'} good={summary.lastTest ? summary.lastTest.passed === summary.lastTest.total : undefined} />
        <Stat label="Best test result" value={score(summary.bestTest)} hint={summary.bestTest ? `at ${rel(summary.bestTest.at)}` : ''} />
        <Stat label="Languages" value={summary.languagesUsed.map((l) => LANGUAGE_LABELS[l]).join(', ') || '—'} />
      </div>

      <div className="review-grid">
        <section className="card timeline">
          <h3>Timeline</h3>
          <ul>
            {review.events.map((e) => {
              const runId = e.type === 'run' ? String(e.data.runId) : null;
              return (
                <li
                  key={e.id}
                  className={`ev ev-${e.type} ${runId && runId === selectedRun ? 'selected' : ''} ${runId ? 'clickable' : ''}`}
                  onClick={() => {
                    if (runId) {
                      setSelectedRun(runId);
                      setTab('run');
                    }
                  }}
                >
                  <span className="t" title={new Date(e.createdAt).toLocaleString()}>{rel(e.createdAt)}</span>
                  <span className={`who ${e.actorRole}`}>{e.actorName || e.actorRole}</span>
                  <span className="what">{describe(e)}</span>
                </li>
              );
            })}
          </ul>
        </section>

        <section className="card detail">
          <div className="pane-tabs">
            <button className={tab === 'playback' ? 'active' : ''} onClick={() => setTab('playback')}>Code playback ({review.snapshots.length})</button>
            <button className={tab === 'run' ? 'active' : ''} onClick={() => setTab('run')}>Run details</button>
            <button className={tab === 'final' ? 'active' : ''} onClick={() => setTab('final')}>Final code</button>
          </div>

          {tab === 'playback' && (
            snap ? (
              <div className="detail-body">
                <div className="row toolbar">
                  <input type="range" min={0} max={review.snapshots.length - 1} value={snapIndex} onChange={(e) => setSnapIndex(Number(e.target.value))} className="grow-input" />
                  <span className="muted small">{snapIndex + 1}/{review.snapshots.length} · {rel(snap.createdAt)} · {LANGUAGE_LABELS[snap.language]}</span>
                </div>
                <div className="detail-editor"><CodeEditor value={snap.code} language={snap.language} readOnly minimal /></div>
              </div>
            ) : <p className="muted pad-text">No code snapshots yet.</p>
          )}

          {tab === 'run' && (
            run ? (
              <div className="detail-body">
                <div className="row toolbar">
                  <span>{run.mode === 'test' ? 'Test run' : 'Run'} · {LANGUAGE_LABELS[run.language]} · by {run.actorName || run.actor} · {rel(run.createdAt)}</span>
                  {run.total !== null && <span className={`pill ${run.passed === run.total ? 'pass' : 'fail'}`}>{run.passed}/{run.total}</span>}
                </div>
                <div className="detail-editor half"><CodeEditor value={run.code} language={run.language} readOnly minimal /></div>
                <div className="detail-output">
                  <OutputPanel run={{ id: run.id, mode: run.mode, language: run.language, actor: run.actor, actorName: run.actorName, createdAt: run.createdAt, result: run.result }} running={null} error={null} />
                </div>
              </div>
            ) : <p className="muted pad-text">No runs yet. Select a run in the timeline.</p>
          )}

          {tab === 'final' && (
            <div className="detail-body">
              {Object.entries(summary.finalCode).filter(([, c]) => c).map(([l, c]) => (
                <div key={l} className="final-block">
                  <div className="muted small">{LANGUAGE_LABELS[l as Language]}</div>
                  <div className="detail-editor"><CodeEditor value={c!} language={l} readOnly minimal /></div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {pad.notes && (
        <section className="card notes-card">
          <h3>Interviewer notes</h3>
          <pre>{pad.notes}</pre>
        </section>
      )}
    </div>
  );
}

function Stat({ label, value, hint, good }: { label: string; value: string; hint?: string; good?: boolean }) {
  return (
    <div className="stat">
      <div className="muted small">{label}</div>
      <div className={`value ${good === true ? 'good' : good === false ? 'bad' : ''}`}>{value}</div>
      {hint && <div className="muted small">{hint}</div>}
    </div>
  );
}

function describe(e: ReviewEvent): string {
  const d = e.data;
  switch (e.type) {
    case 'created':
      return `created the interview${d.problem ? ` (${d.problem})` : ''}`;
    case 'joined':
      return 'joined';
    case 'left':
      return 'left';
    case 'language':
      return `switched language ${LANGUAGE_LABELS[d.from as Language] ?? d.from} → ${LANGUAGE_LABELS[d.to as Language] ?? d.to}`;
    case 'run':
      return d.mode === 'test'
        ? `ran tests (${LANGUAGE_LABELS[d.language as Language]}): ${d.passed}/${d.total} passed${d.status !== 'ok' ? ` · ${d.status}` : ''}`
        : `ran code (${LANGUAGE_LABELS[d.language as Language]}) · ${d.status}`;
    case 'tests_updated':
      return `updated ${LANGUAGE_LABELS[d.language as Language]} tests`;
    case 'ended':
      return 'ended the interview';
    case 'reopened':
      return 'reopened the interview';
    default:
      return e.type;
  }
}
