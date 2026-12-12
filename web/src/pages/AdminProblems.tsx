import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, LANGUAGE_LABELS, type Language } from '../api';

interface ProblemSummary {
  id: string;
  title: string;
  difficulty: string;
  languages: Language[];
  updatedAt: number;
}

export function AdminProblems() {
  const [problems, setProblems] = useState<ProblemSummary[] | null>(null);
  useEffect(() => {
    api<{ problems: ProblemSummary[] }>('/api/problems').then((r) => setProblems(r.problems));
  }, []);
  return (
    <div className="page">
      <div className="page-header">
        <h1>Problems</h1>
        <div className="spacer" />
        <Link className="btn primary" to="/admin/problems/new">+ New problem</Link>
      </div>
      {problems && problems.length === 0 && <div className="empty-state"><p>No problems yet.</p></div>}
      {problems && problems.length > 0 && (
        <table className="table">
          <thead><tr><th>Title</th><th>Difficulty</th><th>Languages</th><th>Updated</th></tr></thead>
          <tbody>
            {problems.map((p) => (
              <tr key={p.id}>
                <td><Link to={`/admin/problems/${p.id}`}>{p.title}</Link></td>
                <td><span className={`diff ${p.difficulty}`}>{p.difficulty}</span></td>
                <td>{p.languages.map((l) => LANGUAGE_LABELS[l]).join(', ')}</td>
                <td className="muted">{new Date(p.updatedAt).toLocaleString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
