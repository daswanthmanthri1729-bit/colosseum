import { useEffect, useState, type FormEvent } from 'react';
import type { AccountUser } from '../../../shared/api';
import { call, errorText } from '../api';
import { useApp } from '../context';
import { Button, Card, ErrorBox, Field, Input, Spinner, Tabs } from '../ui';

type Mode = 'login' | 'signup' | 'reset';

/** Settings section: log in to the COLOSSEUM account that syncs chats with the phone and terminal apps. */
export function AccountPanel() {
  const { toast } = useApp();
  const [user, setUser] = useState<AccountUser | null>();
  const [mode, setMode] = useState<Mode>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [codeSent, setCodeSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => void call('account:get').then(setUser, () => setUser(null)), []);

  const run = async (e: FormEvent, action: () => Promise<void>) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await action();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  const loggedIn = (u: AccountUser) => {
    setUser(u);
    setPassword('');
    setCode('');
    setCodeSent(false);
    toast(`Logged in as ${u.email}. Chats sync from now on.`, 'success');
    void call('chats:sync');
  };

  if (user === undefined) return <Spinner />;
  if (user)
    return (
      <Card className="flex items-center gap-3 px-4 py-3 text-[13px]">
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">{user.name}</p>
          <p className="truncate text-xs text-muted">{user.email} · chats sync with your other devices</p>
        </div>
        <Button
          onClick={async () => {
            await call('account:logOut');
            setUser(null);
            toast('Logged out. Conversations stay on this computer.');
          }}
        >
          Log out
        </Button>
      </Card>
    );

  return (
    <div className="flex max-w-md flex-col gap-3">
      <Tabs<Mode>
        tabs={[
          { id: 'login', label: 'Log in' },
          { id: 'signup', label: 'Sign up' },
          { id: 'reset', label: 'Forgot password' },
        ]}
        value={mode}
        onChange={(m) => (setMode(m), setError(''), setNotice(''), setCodeSent(false))}
      />
      <form
        className="flex flex-col gap-3"
        noValidate
        onSubmit={(e) =>
          run(e, async () => {
            if (mode === 'login') return loggedIn(await call('account:logIn', email, password));
            if (mode === 'signup') {
              const u = await call('account:signUp', name, email, password);
              if (u) return loggedIn(u);
              setNotice(`We sent a confirmation link to ${email.trim()}. Open it, then log in here.`);
              return setMode('login');
            }
            if (!codeSent) return void (await call('account:requestReset', email), setCodeSent(true), setNotice(`If ${email.trim()} has an account, we emailed it a code.`));
            loggedIn(await call('account:reset', email, code, password));
          })
        }
      >
        {mode === 'signup' && (
          <Field label="Name">
            <Input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
          </Field>
        )}
        <Field label="Email">
          <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
        </Field>
        {mode === 'reset' && codeSent && (
          <Field label="Code from the email">
            <Input value={code} onChange={(e) => setCode(e.target.value)} autoComplete="one-time-code" inputMode="numeric" />
          </Field>
        )}
        {(mode !== 'reset' || codeSent) && (
          <Field label={mode === 'reset' ? 'New password' : 'Password'} hint={mode === 'login' ? undefined : 'At least 8 characters.'}>
            <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} />
          </Field>
        )}
        {notice && <p className="text-xs text-muted" role="status">{notice}</p>}
        {error && <ErrorBox>{error}</ErrorBox>}
        <Button type="submit" variant="primary" loading={busy} className="self-start">
          {mode === 'login' ? 'Log in' : mode === 'signup' ? 'Create account' : codeSent ? 'Set new password' : 'Send code'}
        </Button>
      </form>
    </div>
  );
}
