import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { apiFetch, jsonBody } from '../api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import type { InvitePreview } from '../types';

function safeNext(next: string | null): string {
  return next && next.startsWith('/') && !next.startsWith('//') ? next : '/';
}

export default function LoginPage() {
  const { code } = useParams();
  return code ? <JoinForm code={code} /> : <SignInForm />;
}

function Shell({ eyebrow, title, children }: { eyebrow: string; title: string; children: ReactNode }) {
  return (
    <div className="flex min-h-[calc(100vh-var(--header-h,64px))] items-center justify-center bg-[#FAFAFA] px-4 py-16">
      <div className="w-full max-w-sm border border-[#E8E8E6] bg-white px-8 py-10">
        <p className="micro-label text-center text-[#737373]">{eyebrow}</p>
        <h1 className="mt-3 text-center text-3xl">{title}</h1>
        <div className="mt-8">{children}</div>
      </div>
    </div>
  );
}

function SignInForm() {
  const { login, user } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = safeNext(params.get('next'));
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (user) navigate(next, { replace: true });
  }, [user, next, navigate]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await login(email.trim(), password);
      navigate(next, { replace: true });
    } catch (err) {
      showToast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Shell eyebrow="Family" title="Sign in">
      <form onSubmit={submit} className="space-y-4">
        <label className="block">
          <span className="micro-label mb-2 block text-[#737373]">Email</span>
          <input className="field" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </label>
        <label className="block">
          <span className="micro-label mb-2 block text-[#737373]">Password</span>
          <input
            className="field"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </label>
        <button className="btn-primary w-full" disabled={busy}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
      <p className="mt-6 text-center text-[12px] leading-relaxed text-[#737373]">
        Need access? Ask Amber for an invite link.
        <br />
        <Link to="/" className="text-[#171717] underline underline-offset-4">
          Back to galleries
        </Link>
      </p>
    </Shell>
  );
}

function JoinForm({ code }: { code: string }) {
  const { refreshMe } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const [invite, setInvite] = useState<InvitePreview | null>(null);
  const [invalid, setInvalid] = useState<string | null>(null);
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    apiFetch<{ invite?: InvitePreview } & InvitePreview>(`/api/auth/invites/${encodeURIComponent(code)}`)
      .then((res) => {
        const inv = res.invite ?? res;
        setInvite(inv);
        if (inv.label) setDisplayName(inv.label);
      })
      .catch((err: Error) => setInvalid(err.message));
  }, [code]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (password.length < 8) {
      showToast('Password must be at least 8 characters', 'error');
      return;
    }
    setBusy(true);
    try {
      await apiFetch(`/api/auth/join/${encodeURIComponent(code)}`, {
        method: 'POST',
        body: jsonBody({ displayName: displayName.trim(), email: email.trim(), password }),
      });
      await refreshMe();
      showToast('Welcome to the family galleries');
      navigate('/', { replace: true });
    } catch (err) {
      showToast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  if (invalid) {
    return (
      <Shell eyebrow="Invite" title="Link expired">
        <p className="text-center text-[13px] text-[#737373]">{invalid}</p>
        <Link to="/login" className="btn-ghost mt-6 w-full">
          Sign in instead
        </Link>
      </Shell>
    );
  }

  return (
    <Shell eyebrow={invite?.circle === 'extended' ? 'Extended family invite' : 'Family invite'} title="Join the galleries">
      {!invite ? (
        <p className="text-center text-[13px] text-[#737373]">Checking invite…</p>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <label className="block">
            <span className="micro-label mb-2 block text-[#737373]">Your name</span>
            <input className="field" value={displayName} onChange={(e) => setDisplayName(e.target.value)} required />
          </label>
          <label className="block">
            <span className="micro-label mb-2 block text-[#737373]">Email</span>
            <input className="field" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </label>
          <label className="block">
            <span className="micro-label mb-2 block text-[#737373]">Password (8+ characters)</span>
            <input
              className="field"
              type="password"
              autoComplete="new-password"
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </label>
          <button className="btn-primary w-full" disabled={busy}>
            {busy ? 'Creating account…' : 'Create account'}
          </button>
        </form>
      )}
    </Shell>
  );
}
