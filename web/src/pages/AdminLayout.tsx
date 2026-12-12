import { useState, type FormEvent } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';

export function AdminLayout() {
  const { user, logout } = useAuth();
  const nav = useNavigate();
  const [changingPassword, setChangingPassword] = useState(false);
  return (
    <div className="admin">
      <nav className="admin-nav">
        <span className="logo">⟨/⟩ OpenPad</span>
        <NavLink to="/admin" end>Interviews</NavLink>
        <NavLink to="/admin/problems">Problems</NavLink>
        {user?.role === 'admin' && <NavLink to="/admin/users">Users</NavLink>}
        <div className="spacer" />
        <span className="muted small">
          {user?.displayName} · {user?.role}
        </span>
        {user && !user.managedByInfra && (
          <button className="btn ghost small" onClick={() => setChangingPassword(true)}>Change password</button>
        )}
        <button
          className="btn ghost small"
          onClick={async () => {
            await logout();
            nav('/login');
          }}
        >
          Sign out
        </button>
      </nav>
      <div className="admin-content">
        <Outlet />
      </div>
      {changingPassword && <ChangePassword onClose={() => setChangingPassword(false)} />}
    </div>
  );
}

function ChangePassword({ onClose }: { onClose: () => void }) {
  const [currentPassword, setCurrent] = useState('');
  const [newPassword, setNew] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    try {
      await api('/api/auth/password', { method: 'POST', body: { currentPassword, newPassword } });
      setDone(true);
    } catch (err) {
      setError((err as Error).message);
    }
  }
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <form className="card modal" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <h2>Change password</h2>
        {done ? (
          <p>Password changed. Your other sessions were signed out.</p>
        ) : (
          <>
            <label>Current password<input type="password" required autoComplete="current-password" value={currentPassword} onChange={(e) => setCurrent(e.target.value)} /></label>
            <label>New password (12+ characters)<input type="password" required minLength={12} autoComplete="new-password" value={newPassword} onChange={(e) => setNew(e.target.value)} /></label>
            {error && <div className="form-error">{error}</div>}
          </>
        )}
        <div className="row end">
          <button type="button" className="btn ghost" onClick={onClose}>{done ? 'Close' : 'Cancel'}</button>
          {!done && <button className="btn primary">Change</button>}
        </div>
      </form>
    </div>
  );
}
