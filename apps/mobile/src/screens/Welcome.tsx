import { useState, type FormEvent, type ReactNode } from 'react';
import { checkKey } from '@colosseum/core';
import { logIn, signUp, type User } from '../lib/auth';
import { Button, Field, Logo } from '../ui';

export function Splash() {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-5 bg-[#0e0f12] text-[#e8eaee]" role="status" aria-label="Loading COLOSSEUM">
      <div className="motion-safe:animate-[rise_700ms_ease-out]">
        <Logo size={168} />
      </div>
      <p className="text-2xl font-semibold tracking-[0.35em] motion-safe:animate-[rise_900ms_ease-out]">COLOSSEUM</p>
      <p className="text-sm text-[#9aa1ad]">Code with free open models</p>
    </div>
  );
}

function Shell({ title, subtitle, children }: { title: string; subtitle: ReactNode; children: ReactNode }) {
  return (
    <div className="h-full overflow-y-auto pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
      <div className="mx-auto flex min-h-full max-w-sm flex-col justify-center gap-6 px-6 py-10">
        <div className="flex flex-col items-center gap-2 text-center">
          <Logo size={72} />
          <p className="text-xs font-semibold tracking-[0.3em] text-accent">COLOSSEUM</p>
          <h1 className="mt-2 text-xl font-semibold">{title}</h1>
          <p className="text-sm text-muted">{subtitle}</p>
        </div>
        {children}
      </div>
    </div>
  );
}

function useSubmit(action: () => Promise<void>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, submit };
}

const ErrorText = ({ text }: { text: string }) =>
  text ? (
    <p className="rounded-ui border border-danger px-3 py-2 text-sm text-danger" role="alert">
      {text}
    </p>
  ) : null;

export function Auth({ onUser }: { onUser: (u: User) => void }) {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [notice, setNotice] = useState('');
  const signup = mode === 'signup';
  const { busy, error, submit } = useSubmit(async () => {
    setNotice('');
    const u = signup ? await signUp(name, email, password) : await logIn(email, password);
    if (u) return onUser(u);
    setNotice(`We sent a confirmation link to ${email.trim()}. Open it, then log in here.`);
    setPassword('');
    setMode('login');
  });

  return (
    <Shell title={signup ? 'Create your account' : 'Welcome back'} subtitle={signup ? 'One account for COLOSSEUM on all your devices.' : 'Log in to continue.'}>
      <form className="flex flex-col gap-4" onSubmit={submit} noValidate>
        {signup && <Field label="Name" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" required />}
        <Field label="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" inputMode="email" required />
        <Field
          label="Password"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete={signup ? 'new-password' : 'current-password'}
          minLength={signup ? 8 : undefined}
          required
        />
        {notice && (
          <p className="rounded-ui border border-accent px-3 py-2 text-sm" role="status">
            {notice}
          </p>
        )}
        <ErrorText text={error} />
        <Button type="submit" variant="primary" className="min-h-11" disabled={busy}>
          {busy ? (signup ? 'Creating account…' : 'Logging in…') : signup ? 'Sign up' : 'Log in'}
        </Button>
      </form>
      <p className="text-center text-sm text-muted">
        {signup ? 'Already have an account?' : 'New to COLOSSEUM?'}{' '}
        <button className="font-medium text-accent underline-offset-2 hover:underline" onClick={() => (setMode(signup ? 'login' : 'signup'), setNotice(''))}>
          {signup ? 'Log in' : 'Sign up'}
        </button>
      </p>
    </Shell>
  );
}

export function KeySetup({ onKey, onLogOut }: { onKey: (key: string) => Promise<void>; onLogOut: () => void }) {
  const [key, setKey] = useState('');
  const { busy, error, submit } = useSubmit(async () => {
    await checkKey(key.trim());
    await onKey(key.trim());
  });

  return (
    <Shell
      title="Connect OpenRouter"
      subtitle={
        <>
          COLOSSEUM runs free open models through OpenRouter with your own key. Get one free at{' '}
          <a href="https://openrouter.ai/keys" target="_blank" rel="noreferrer" className="text-accent underline">
            openrouter.ai/keys
          </a>
          .
        </>
      }
    >
      <form className="flex flex-col gap-4" onSubmit={submit}>
        <Field label="OpenRouter API key" type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder="sk-or-…" autoComplete="off" spellCheck={false} />
        <p className="text-xs text-muted">The key is checked with OpenRouter, then kept encrypted on this phone. COLOSSEUM only uses models priced at zero.</p>
        <ErrorText text={error} />
        <Button type="submit" variant="primary" className="min-h-11" disabled={busy || !key.trim()}>
          {busy ? 'Checking key…' : 'Continue'}
        </Button>
      </form>
      <Button variant="ghost" onClick={onLogOut}>
        Log out
      </Button>
    </Shell>
  );
}
