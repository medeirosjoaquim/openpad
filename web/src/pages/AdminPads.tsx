import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, LANGUAGE_LABELS, ALL_LANGUAGES, type StaffPad, type Language } from '../api';

interface PadSummary {
  id: string;
  title: string;
  candidateName: string;
  status: 'active' | 'ended';
  language: Language;
  problemTitle: string | null;
  createdByName: string | null;
  createdAt: number;
  endedAt: number | null;
}

interface ProblemSummary {
  id: string;
  title: string;
  difficulty: string;
  languages: Language[];
}

export function AdminPads() {
  const [pads, setPads] = useState<PadSummary[]>([]);
  const [problems, setProblems] = useState<ProblemSummary[]>([]);
  const [filter, setFilter] = useState<'all' | 'active' | 'ended'>('all');
  const [showNew, setShowNew] = useState(false);

  const load = () => api<{ pads: PadSummary[] }>(`/api/pads${filter === 'all' ? '' : `?status=${filter}`}`).then((r) => setPads(r.pads));
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter]);
  useEffect(() => {
    api<{ problems: ProblemSummary[] }>('/api/problems').then((r) => setProblems(r.problems));
  }, []);

  return (
    <div className="page">
      <div className="page-header">
        <h1>Interviews</h1>
        <div className="seg">
          {(['all', 'active', 'ended'] as const).map((f) => (
            <button key={f} className={filter === f ? 'active' : ''} onClick={() => setFilter(f)}>{f}</button>
          ))}
        </div>
        <div className="spacer" />
        <button className="btn primary" onClick={() => setShowNew(true)}>+ New interview</button>
      </div>
      {showNew && <NewPad problems={problems} onClose={() => setShowNew(false)} />}
      {pads.length === 0 ? (
        <div className="empty-state">
          <p>No interviews yet.</p>
          <button className="btn primary" onClick={() => setShowNew(true)}>Create your first interview</button>
        </div>
      ) : (
        <table className="table">
          <thead>
            <tr><th>Interview</th><th>Candidate</th><th>Problem</th><th>Language</th><th>Status</th><th>Created by</th><th>Created</th><th /></tr>
          </thead>
          <tbody>
            {pads.map((p) => (
              <tr key={p.id}>
                <td><Link to={`/admin/pads/${p.id}`}>{p.title}</Link></td>
                <td>{p.candidateName || <span className="muted">—</span>}</td>
                <td>{p.problemTitle ?? <span className="muted">Blank pad</span>}</td>
                <td>{LANGUAGE_LABELS[p.language]}</td>
                <td><span className={`badge ${p.status}`}>{p.status}</span></td>
                <td>{p.createdByName ?? <span className="muted">—</span>}</td>
                <td className="muted">{new Date(p.createdAt).toLocaleString()}</td>
                <td><Link to={`/admin/pads/${p.id}/review`}>Review</Link></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function NewPad({ problems, onClose }: { problems: ProblemSummary[]; onClose: () => void }) {
  const [candidateName, setCandidateName] = useState('');
  const [candidateEmail, setCandidateEmail] = useState('');
  const [title, setTitle] = useState('');
  const [problemId, setProblemId] = useState('');
  const [language, setLanguage] = useState<Language>('javascript');
  const [error, setError] = useState<string | null>(null);
  const nav = useNavigate();

  const langs = problemId ? problems.find((p) => p.id === problemId)?.languages ?? ALL_LANGUAGES : ALL_LANGUAGES;

  async function submit(e: FormEvent) {
    e.preventDefault();
    try {
      const r = await api<{ pad: StaffPad }>('/api/pads', {
        method: 'POST',
        body: { candidateName, candidateEmail, title: title || undefined, problemId: problemId || null, language: langs.includes(language) ? language : langs[0] },
      });
      nav(`/admin/pads/${r.pad.id}`);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <form className="card modal" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <h2>New interview</h2>
        <label>Candidate name<input autoFocus value={candidateName} onChange={(e) => setCandidateName(e.target.value)} /></label>
        <label>Candidate email <span className="muted">(optional)</span><input type="email" value={candidateEmail} onChange={(e) => setCandidateEmail(e.target.value)} /></label>
        <label>Title <span className="muted">(optional)</span><input value={title} placeholder={candidateName ? `Interview with ${candidateName}` : 'Untitled interview'} onChange={(e) => setTitle(e.target.value)} /></label>
        <label>
          Problem
          <select value={problemId} onChange={(e) => setProblemId(e.target.value)}>
            <option value="">Blank pad (no problem)</option>
            {problems.map((p) => <option key={p.id} value={p.id}>{p.title} · {p.difficulty}</option>)}
          </select>
        </label>
        <label>
          Starting language
          <select value={langs.includes(language) ? language : langs[0]} onChange={(e) => setLanguage(e.target.value as Language)}>
            {langs.map((l) => <option key={l} value={l}>{LANGUAGE_LABELS[l]}</option>)}
          </select>
        </label>
        {error && <div className="form-error">{error}</div>}
        <div className="row end">
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary">Create</button>
        </div>
      </form>
    </div>
  );
}
