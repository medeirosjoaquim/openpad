import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';

interface UserRow {
  id: string;
  username: string;
  displayName: string;
  email: string | null;
  role: 'admin' | 'interviewer';
  provider: 'password' | 'local' | 'oidc';
  /** SSO account added by an admin that hasn't signed in yet. */
  invited: boolean;
  disabled: boolean;
  managedByInfra: boolean;
  createdAt: number;
  lastLoginAt: number | null;
}

/** Admin-only: manage interviewer (and additional admin) accounts. */
export function Users() {
  const { user: me } = useAuth();
  const [users, setUsers] = useState<UserRow[]>([]);
  const [showNew, setShowNew] = useState(false);
  const [resetFor, setResetFor] = useState<UserRow | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ssoEnabled, setSsoEnabled] = useState(false);
  /** PASSWORD_LOGIN=infra-admin: in-app password accounts are switched off. */
  const [ssoEnforced, setSsoEnforced] = useState(false);

  useEffect(() => {
    api<{ providers: { id: string }[]; passwordLogin?: string }>('/api/auth/providers').then((r) => {
      setSsoEnabled(r.providers.some((p) => p.id === 'oidc'));
      setSsoEnforced(r.passwordLogin === 'infra-admin');
    });
  }, []);

  const load = () => api<{ users: UserRow[] }>('/api/users').then((r) => setUsers(r.users));
  useEffect(() => {
    void load();
  }, []);

  async function patch(u: UserRow, body: Partial<{ role: string; disabled: boolean }>) {
    setError(null);
    try {
      await api(`/api/users/${u.id}`, { method: 'PATCH', body });
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function remove(u: UserRow) {
    if (!confirm(`Delete ${u.displayName}? Interviews they created are kept.`)) return;
    setError(null);
    try {
      await api(`/api/users/${u.id}`, { method: 'DELETE' });
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <div className="page">
      <div className="page-header">
        <h1>Users</h1>
        <div className="spacer" />
        <button className="btn primary" onClick={() => setShowNew(true)}>+ Add user</button>
      </div>
      <p className="muted small">
        Interviewers can create interviews and candidate links, write problems and tests, and join any interview. Only admins manage users
        and delete interviews or problems.
      </p>
      {error && <div className="form-error">{error}</div>}
      <table className="table">
        <thead>
          <tr><th>Name</th><th>Username</th><th>Sign-in</th><th>Role</th><th>Status</th><th>Last sign-in</th><th /></tr>
        </thead>
        <tbody>
          {users.map((u) => (
            <tr key={u.id}>
              <td>{u.displayName}{u.id === me?.id && <span className="muted small"> (you)</span>}</td>
              <td className="muted">{u.username}</td>
              <td className="muted">
                {u.provider === 'oidc' ? 'Single sign-on' : u.provider === 'password' ? 'Infra password' : ssoEnforced ? (
                  <span title="PASSWORD_LOGIN=infra-admin: this account can't sign in. Invite them by email instead.">Password (off)</span>
                ) : 'Password'}
              </td>
              <td>
                {u.managedByInfra ? (
                  <span title={u.provider === 'oidc' ? 'Listed in OIDC_ADMIN_EMAILS (server configuration)' : 'Provisioned from the server configuration (ADMIN_USERNAME / ADMIN_PASSWORD_HASH)'}>admin · infra</span>
                ) : (
                  <select value={u.role} disabled={u.id === me?.id} onChange={(e) => patch(u, { role: e.target.value })}>
                    <option value="interviewer">Interviewer</option>
                    <option value="admin">Admin</option>
                  </select>
                )}
              </td>
              <td>
                <span className={`badge ${u.disabled ? 'ended' : u.invited ? 'waiting' : 'active'}`} title={u.invited ? 'Added by an admin; has not signed in yet' : undefined}>
                  {u.disabled ? 'disabled' : u.invited ? 'invited' : 'active'}
                </span>
              </td>
              <td className="muted">{u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleString() : 'never'}</td>
              <td className="row end">
                {!u.managedByInfra && (
                  <>
                    {u.provider === 'local' && !ssoEnforced && <button className="btn small ghost" onClick={() => setResetFor(u)}>Reset password</button>}
                    {u.id !== me?.id && (
                      <>
                        <button className="btn small ghost" onClick={() => patch(u, { disabled: !u.disabled })}>{u.disabled ? 'Enable' : 'Disable'}</button>
                        <button className="btn small ghost danger" onClick={() => remove(u)}>Delete</button>
                      </>
                    )}
                  </>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {showNew && <NewUser ssoEnabled={ssoEnabled} ssoEnforced={ssoEnforced} onClose={() => setShowNew(false)} onCreated={() => { setShowNew(false); void load(); }} />}
      {resetFor && <ResetPassword user={resetFor} onClose={() => setResetFor(null)} />}
    </div>
  );
}

function generatePassword() {
  const bytes = crypto.getRandomValues(new Uint8Array(15));
  return btoa(String.fromCharCode(...bytes)).replace(/[+/=]/g, '').slice(0, 18);
}

function NewUser({ ssoEnabled, ssoEnforced, onClose, onCreated }: { ssoEnabled: boolean; ssoEnforced: boolean; onClose: () => void; onCreated: () => void }) {
  const [kind, setKind] = useState<'sso' | 'password'>(ssoEnabled ? 'sso' : 'password');
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [username, setUsername] = useState('');
  const [role, setRole] = useState<'interviewer' | 'admin'>('interviewer');
  const [password, setPassword] = useState(generatePassword);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    try {
      if (kind === 'sso') {
        await api('/api/users', { method: 'POST', body: { kind, email, displayName, role } });
        onCreated();
        return;
      }
      await api('/api/users', { method: 'POST', body: { displayName, username, role, password } });
      setCreated(true);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  if (created) {
    return (
      <div className="modal-backdrop">
        <div className="card modal">
          <h2>Account created</h2>
          <p>Share these credentials with {displayName} over a secure channel. They can change the password after signing in.</p>
          <pre className="credentials">{`Username: ${username}\nPassword: ${password}`}</pre>
          <div className="row end">
            <button className="btn" onClick={() => navigator.clipboard.writeText(`Username: ${username}\nPassword: ${password}`)}>Copy</button>
            <button className="btn primary" onClick={onCreated}>Done</button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <form className="card modal" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <h2>Add user</h2>
        {ssoEnabled && !ssoEnforced && (
          <div className="segmented">
            <button type="button" className={`btn small ${kind === 'sso' ? 'primary' : ''}`} onClick={() => setKind('sso')}>Single sign-on</button>
            <button type="button" className={`btn small ${kind === 'password' ? 'primary' : ''}`} onClick={() => setKind('password')}>Password</button>
          </div>
        )}
        <label>Name<input autoFocus required value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="Jane Doe" /></label>
        {kind === 'sso' ? (
          <label>
            Work email
            <input type="email" required value={email} onChange={(e) => setEmail(e.target.value.trim())} placeholder="jane@yourcompany.com" autoComplete="off" />
            <span className="muted small">They sign in with your identity provider; no password is created here.</span>
          </label>
        ) : (
          <label>Username<input required value={username} onChange={(e) => setUsername(e.target.value.trim())} placeholder="jane" autoComplete="off" /></label>
        )}
        <label>
          Role
          <select value={role} onChange={(e) => setRole(e.target.value as 'interviewer' | 'admin')}>
            <option value="interviewer">Interviewer</option>
            <option value="admin">Admin</option>
          </select>
        </label>
        {kind === 'password' && (
          <label>
            Initial password
            <div className="copy-field">
              <input required minLength={12} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />
              <button type="button" className="btn small" onClick={() => setPassword(generatePassword())}>Generate</button>
            </div>
          </label>
        )}
        {error && <div className="form-error">{error}</div>}
        <div className="row end">
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary">Create</button>
        </div>
      </form>
    </div>
  );
}

function ResetPassword({ user, onClose }: { user: UserRow; onClose: () => void }) {
  const [password, setPassword] = useState(generatePassword);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function submit(e: FormEvent) {
    e.preventDefault();
    try {
      await api(`/api/users/${user.id}`, { method: 'PATCH', body: { password } });
      setDone(true);
    } catch (err) {
      setError((err as Error).message);
    }
  }
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <form className="card modal" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <h2>Reset password for {user.displayName}</h2>
        {done ? (
          <>
            <p>Password updated and all of {user.displayName}'s sessions were signed out.</p>
            <pre className="credentials">{`Username: ${user.username}\nPassword: ${password}`}</pre>
            <div className="row end"><button type="button" className="btn primary" onClick={onClose}>Done</button></div>
          </>
        ) : (
          <>
            <label>
              New password
              <div className="copy-field">
                <input required minLength={12} value={password} onChange={(e) => setPassword(e.target.value)} />
                <button type="button" className="btn small" onClick={() => setPassword(generatePassword())}>Generate</button>
              </div>
            </label>
            {error && <div className="form-error">{error}</div>}
            <div className="row end">
              <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
              <button className="btn primary">Reset</button>
            </div>
          </>
        )}
      </form>
    </div>
  );
}
