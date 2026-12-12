import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ALL_LANGUAGES, api, LANGUAGE_LABELS, type ExecutionResult, type Language, type Problem, type Run } from '../api';
import { useAuth } from '../auth';
import { CodeEditor } from '../components/CodeEditor';
import { Markdown } from '../components/Markdown';
import { OutputPanel } from '../components/OutputPanel';

const TEMPLATES: Record<Language, { starter: string; tests: string; help: string }> = {
  javascript: {
    starter: 'function solve(input) {\n  // your code here\n}\n',
    tests: 'test("example", () => {\n  assert.equal(solve(1), 1);\n});\n',
    help: 'test(name, fn) · assert.equal(actual, expected) (deep) · assert.ok · assert.throws · expect(x).toBe/toEqual/toThrow. Async tests supported.',
  },
  typescript: {
    starter: 'function solve(input: number): number {\n  // your code here\n  return 0;\n}\n',
    tests: 'test("example", () => {\n  expect(solve(1)).toEqual(1);\n});\n',
    help: 'Same API as JavaScript: test, assert.*, expect(x).toBe/toEqual/toThrow.',
  },
  python: {
    starter: 'def solve(x):\n    # your code here\n    pass\n',
    tests: '@test("example")\ndef _():\n    assert_equal(solve(1), 1)\n',
    help: '@test("name") decorator · assert_equal(actual, expected) · assert_true · assert_raises(Exc, fn, *args) · plain assert works too.',
  },
  java: {
    starter: 'import java.util.*;\n\nclass Solution {\n    public static int solve(int x) {\n        // your code here\n        return 0;\n    }\n}\n\npublic class Main {\n    public static void main(String[] args) {\n        System.out.println(Solution.solve(1));\n    }\n}\n',
    tests: 'public class Tests extends TestSuite {\n    public void run() {\n        test("example", () -> assertEquals(1, Solution.solve(1)));\n    }\n}\n',
    help: 'Write `public class Tests extends TestSuite` with run(): test(name, () -> ...) · assertEquals(expected, actual) (arrays deep-compared) · assertTrue/False · fail. Candidate code must keep `public class Main`.',
  },
};

const EMPTY: Omit<Problem, 'id'> = { title: '', description: '', difficulty: 'medium', testsVisible: false, languages: {} };

export function ProblemEditor() {
  const { id } = useParams();
  const isNew = !id || id === 'new';
  const nav = useNavigate();
  const { user } = useAuth();
  const [p, setP] = useState<Omit<Problem, 'id'> | null>(isNew ? { ...EMPTY, languages: { javascript: { ...TEMPLATES.javascript } } } : null);
  const [lang, setLang] = useState<Language>('javascript');
  const [view, setView] = useState<'starter' | 'tests'>('starter');
  const [preview, setPreview] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [tryRun, setTryRun] = useState<Run | null>(null);
  const [trying, setTrying] = useState<{ mode: 'run' | 'test'; actor: string } | null>(null);

  useEffect(() => {
    if (isNew) return;
    api<{ problem: Problem }>(`/api/problems/${id}`).then((r) => {
      setP(r.problem);
      const first = ALL_LANGUAGES.find((l) => r.problem.languages[l]);
      if (first) setLang(first);
    }).catch((e) => setError(e.message));
  }, [id, isNew]);

  if (!p) return <div className="page muted">{error ?? 'Loading…'}</div>;
  const entry = p.languages[lang];
  const update = (patch: Partial<Omit<Problem, 'id'>>) => {
    setP({ ...p, ...patch });
    setSaved(false);
  };
  const setEntry = (field: 'starter' | 'tests', value: string) => update({ languages: { ...p.languages, [lang]: { ...p.languages[lang]!, [field]: value } } });
  const toggleLang = (l: Language, on: boolean) => {
    const languages = { ...p.languages };
    if (on) languages[l] = { ...TEMPLATES[l] };
    else delete languages[l];
    update({ languages });
  };

  async function save() {
    setError(null);
    try {
      const body = { title: p!.title, description: p!.description, difficulty: p!.difficulty, testsVisible: p!.testsVisible, languages: p!.languages };
      if (isNew) {
        const r = await api<{ problem: Problem }>('/api/problems', { method: 'POST', body });
        nav(`/admin/problems/${r.problem.id}`, { replace: true });
      } else {
        await api(`/api/problems/${id}`, { method: 'PUT', body });
      }
      setSaved(true);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function remove() {
    if (!confirm('Delete this problem? Existing interviews keep their copy.')) return;
    await api(`/api/problems/${id}`, { method: 'DELETE' });
    nav('/admin/problems');
  }

  async function tryIt(mode: 'run' | 'test') {
    if (!entry) return;
    setTrying({ mode, actor: 'me' });
    try {
      const r = await api<{ result: ExecutionResult }>('/api/problems/try', { method: 'POST', body: { language: lang, mode, code: entry.starter, tests: entry.tests } });
      setTryRun({ id: String(Date.now()), mode, language: lang, actor: 'interviewer', createdAt: Date.now(), result: r.result });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setTrying(null);
    }
  }

  return (
    <div className="page problem-editor">
      <div className="page-header">
        <input className="title-input" placeholder="Problem title" value={p.title} onChange={(e) => update({ title: e.target.value })} />
        <select value={p.difficulty} onChange={(e) => update({ difficulty: e.target.value as Problem['difficulty'] })}>
          <option value="easy">Easy</option>
          <option value="medium">Medium</option>
          <option value="hard">Hard</option>
        </select>
        <label className="check">
          <input type="checkbox" checked={p.testsVisible} onChange={(e) => update({ testsVisible: e.target.checked })} /> Tests visible to candidate
        </label>
        <div className="spacer" />
        {saved && <span className="muted small">Saved</span>}
        {!isNew && user?.role === 'admin' && <button className="btn ghost danger" onClick={remove}>Delete</button>}
        <button className="btn primary" onClick={save} disabled={!p.title.trim() || Object.keys(p.languages).length === 0}>Save</button>
      </div>
      {error && <div className="form-error">{error}</div>}
      <div className="pe-grid">
        <section className="pe-desc">
          <div className="pane-tabs">
            <button className={!preview ? 'active' : ''} onClick={() => setPreview(false)}>Description (Markdown)</button>
            <button className={preview ? 'active' : ''} onClick={() => setPreview(true)}>Preview</button>
          </div>
          {preview ? (
            <div className="pane-scroll"><Markdown source={p.description} /></div>
          ) : (
            <textarea className="desc-input" value={p.description} onChange={(e) => update({ description: e.target.value })} placeholder="Describe the problem. Markdown supported." />
          )}
        </section>
        <section className="pe-code">
          <div className="pane-tabs">
            {ALL_LANGUAGES.map((l) => (
              <button key={l} className={lang === l ? 'active' : ''} onClick={() => setLang(l)}>
                {LANGUAGE_LABELS[l]} {p.languages[l] ? '●' : '○'}
              </button>
            ))}
          </div>
          {!entry ? (
            <div className="empty-state">
              <p>{LANGUAGE_LABELS[lang]} is not offered for this problem.</p>
              <button className="btn" onClick={() => toggleLang(lang, true)}>Enable {LANGUAGE_LABELS[lang]}</button>
            </div>
          ) : (
            <>
              <div className="row toolbar">
                <div className="seg">
                  <button className={view === 'starter' ? 'active' : ''} onClick={() => setView('starter')}>Starter code</button>
                  <button className={view === 'tests' ? 'active' : ''} onClick={() => setView('tests')}>Tests</button>
                </div>
                <div className="spacer" />
                <button className="btn small" onClick={() => tryIt('run')} disabled={Boolean(trying)}>▶ Run starter</button>
                <button className="btn small primary" onClick={() => tryIt('test')} disabled={Boolean(trying) || !entry.tests.trim()}>✓ Run tests on starter</button>
                <button className="btn ghost small danger" onClick={() => toggleLang(lang, false)}>Disable</button>
              </div>
              <p className="muted small help">{view === 'tests' ? TEMPLATES[lang].help : 'Code the candidate starts with. Tip: temporarily paste a reference solution here and run the tests to validate them.'}</p>
              <div className="pe-editor">
                <CodeEditor key={`${lang}-${view}`} value={view === 'starter' ? entry.starter : entry.tests} language={lang} onChange={(v) => setEntry(view, v)} />
              </div>
              <div className="pe-output"><OutputPanel run={tryRun} running={trying} error={null} /></div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
