import { Cloud, CloudOff, HardDrive, LogOut, RefreshCw, TriangleAlert } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { login, logout, syncNow, useSync } from '../sync';

function Logo() {
  return (
    <svg viewBox="0 0 32 32" width="40" height="40" aria-hidden>
      <circle cx="16" cy="16" r="13" fill="none" stroke="currentColor" strokeWidth="3" />
      <path d="M10 16.5l4 4 8-9" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function Splash({ text }: { text: string }) {
  return (
    <div className="splash">
      <div className="splash-logo">
        <Logo />
      </div>
      <div className="muted">{text}</div>
    </div>
  );
}

export function LoginScreen() {
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password || busy) return;
    setBusy(true);
    setError(null);
    try {
      await login(password);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <div className="splash">
      <form className="login-card" onSubmit={submit}>
        <div className="splash-logo">
          <Logo />
        </div>
        <h1>TomFocus</h1>
        <input
          type="password"
          autoFocus
          autoComplete="current-password"
          placeholder="Password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        {error && <div className="login-error">{error}</div>}
        <button className="btn primary" type="submit" disabled={busy || !password}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
        <div className="hint">You'll stay signed in while you use TomFocus here. After 30 days unused, it asks again.</div>
      </form>
    </div>
  );
}

function ago(ts: number | null): string {
  if (!ts) return '';
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 10) return 'just now';
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m}m ago` : `${Math.round(m / 60)}h ago`;
}

export function SyncStatus() {
  const { mode, lastSyncedAt, error, pendingCount } = useSync();
  let icon = <Cloud size={14} />;
  let label = 'Synced';
  let title = lastSyncedAt ? `Last synced ${ago(lastSyncedAt)}. Click to sync now.` : 'Click to sync now.';
  switch (mode) {
    case 'local':
      icon = <HardDrive size={14} />;
      label = 'Local only';
      title = 'No sync server found, so data is saved in this browser only.';
      break;
    case 'unconfigured':
      icon = <TriangleAlert size={14} />;
      label = 'Sync not set up';
      title = 'The server needs DATABASE_URL and APP_PASSWORD environment variables.';
      break;
    case 'syncing':
      icon = <RefreshCw size={14} className="spin" />;
      label = 'Syncing…';
      break;
    case 'offline':
      icon = <CloudOff size={14} />;
      label = pendingCount ? `Offline · ${pendingCount} waiting` : 'Offline';
      title = 'Changes are saved here and will sync when you are back online.';
      break;
    case 'error':
      icon = <TriangleAlert size={14} />;
      label = 'Sync error';
      title = `${error ?? 'Unknown error'}. Click to retry.`;
      break;
  }
  const canSync = mode === 'synced' || mode === 'syncing' || mode === 'offline' || mode === 'error';
  return (
    <div className={`sync-status sync-${mode}`}>
      <button className="sync-main" title={title} onClick={() => canSync && void syncNow()} disabled={!canSync}>
        {icon} {label}
      </button>
      {canSync && <SignOutMenu />}
    </div>
  );
}

function SignOutMenu() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setOpen(false);
      }
    };
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [open]);
  const choose = (everywhere: boolean) => {
    setOpen(false);
    if (
      everywhere &&
      !confirm('Sign out of TomFocus on every computer and phone, including this one? Use this if a device is lost.')
    ) {
      return;
    }
    void logout(everywhere);
  };
  return (
    <div className="signout" ref={ref}>
      <button
        className="sync-logout"
        title="Sign out"
        aria-label="Sign out"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <LogOut size={14} />
      </button>
      {open && (
        <div className="signout-menu" role="menu">
          <button role="menuitem" onClick={() => choose(false)}>
            Sign out of this device
          </button>
          <button role="menuitem" onClick={() => choose(true)}>
            Sign out everywhere
          </button>
        </div>
      )}
    </div>
  );
}
