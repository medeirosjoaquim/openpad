import { useEffect, useState, type FormEvent } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { api, ApiError } from '../api';
import { useAuth } from '../auth';

interface Provider {
  id: 'password' | 'oidc';
  label: string;
}

const SSO_ERRORS: Record<string, string> = {
  cancelled: 'Sign-in was cancelled.',
  expired: 'That sign-in attempt expired or was already used. Please try again.',
  provider: "We couldn't verify your sign-in with the identity provider. Please try again.",
  domain: 'That account is not part of an organisation allowed to sign in here.',
  unverified: 'Your email address is not verified with the identity provider.',
  not_invited: "You don't have an account yet. Ask an admin to add your email under Users.",
  disabled: 'Your account is disabled. Contact an admin.',
  conflict: 'Another account already uses this email. Contact an admin.',
};

export function Login() {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  /** Set once the server asks for the infra admin's authenticator code. */
  const [totpStep, setTotpStep] = useState(false);
  const [totp, setTotp] = useState('');
  const [providers, setProviders] = useState<Provider[] | null>(null);
  /** "infra-admin": staff use SSO; the password form is only the infrastructure admin's break-glass login. */
  const [passwordScope, setPasswordScope] = useState<'everyone' | 'infra-admin'>('everyone');
  const [showBreakGlass, setShowBreakGlass] = useState(false);
  const [params] = useSearchParams();
  const ssoError = params.get('sso_error');
  const [error, setError] = useState<string | null>(ssoError ? (SSO_ERRORS[ssoError] ?? 'Sign-in failed.') : null);
  const [busy, setBusy] = useState(false);
  const { refresh } = useAuth();
  const nav = useNavigate();
  const loc = useLocation();
  const from = (loc.state as { from?: string } | null)?.from;
  const returnTo = from && from.startsWith('/admin') ? from : '/admin';

  useEffect(() => {
    api<{ providers: Provider[]; passwordLogin?: 'everyone' | 'infra-admin' }>('/api/auth/providers')
      .then((r) => {
        setProviders(r.providers);
        setPasswordScope(r.passwordLogin ?? 'everyone');
      })
      .catch(() => setProviders([{ id: 'password', label: 'Username & password' }]));
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api('/api/auth/login', { method: 'POST', body: { username, password, ...(totpStep ? { totp } : {}) } });
      await refresh();
      nav(returnTo, { replace: true });
    } catch (err) {
      if (err instanceof ApiError && err.data.totpRequired) {
        // Password accepted; now the second factor. Only show an error once a code was actually tried.
        setError(totpStep ? err.message : null);
        setTotpStep(true);
        setTotp('');
      } else {
        setError((err as Error).message);
      }
    } finally {
      setBusy(false);
    }
  }

  const sso = providers?.find((p) => p.id === 'oidc');
  const breakGlassOnly = Boolean(sso) && passwordScope === 'infra-admin';
  const passwordLogin = providers?.some((p) => p.id === 'password') && (!breakGlassOnly || showBreakGlass);

  return (
    <div className="center-page">
      <form className="card login" onSubmit={submit}>
        <div className="logo big">⟨/⟩ OpenPad</div>
        <p className="muted">Interviewer sign in</p>
        {sso && (
          // A plain link (top-level navigation) so the provider's redirect chain works and CSP form-action is not involved.
          <a className="btn primary block" href={`/api/auth/oidc/start?returnTo=${encodeURIComponent(returnTo)}`}>
            {sso.label}
          </a>
        )}
        {sso && passwordLogin && <div className="or-divider"><span>{breakGlassOnly ? 'administrator password' : 'or use a password'}</span></div>}
        {passwordLogin && totpStep && (
          <label>
            Authenticator code
            <input
              autoFocus
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6}"
              maxLength={6}
              placeholder="123456"
              value={totp}
              onChange={(e) => setTotp(e.target.value.replace(/\D/g, ''))}
              required
            />
            <span className="muted small">Enter the 6-digit code from your authenticator app.</span>
          </label>
        )}
        {passwordLogin && !totpStep && (
          <>
            <label>
              Username
              <input autoFocus={!sso || breakGlassOnly} autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} required />
            </label>
            <label>
              Password
              <input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
            </label>
          </>
        )}
        {error && <div className="form-error">{error}</div>}
        {breakGlassOnly && !showBreakGlass && (
          <button type="button" className="btn ghost small" onClick={() => setShowBreakGlass(true)}>
            Administrator sign-in with password
          </button>
        )}
        {passwordLogin && (
          <button className={`btn block ${sso ? '' : 'primary'}`} disabled={busy}>{busy ? 'Signing in…' : totpStep ? 'Verify' : 'Sign in'}</button>
        )}
      </form>
    </div>
  );
}
