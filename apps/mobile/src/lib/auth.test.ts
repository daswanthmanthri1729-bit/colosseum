import { describe, expect, it } from 'vitest';
import { currentUser, loadApiKey, logIn, logOut, requestPasswordReset, resetPassword, saveApiKey, signUp, type AuthClient, type Store } from './auth';

const memory = (): Store => {
  const data = new Map<string, string>();
  return { get: async (k) => data.get(k) ?? null, set: async (k, v) => void data.set(k, v), remove: async (k) => data.delete(k) };
};

// Fake of the four Supabase auth calls the app uses. `confirm` mimics a project with "Confirm email" turned on.
function fakeAuth(confirm = false) {
  const users = new Map<string, { password: string; name: string; confirmed: boolean }>();
  let session: { user: object } | null = null;
  const codes = new Map<string, string>();
  const user = (email: string) => ({ email, user_metadata: { name: users.get(email)!.name } });
  const err = (code: string, message: string) => ({ data: { user: null, session: null }, error: { code, message } });
  const auth = {
    async signUp({ email, password, options }: { email: string; password: string; options: { data: { name: string } } }) {
      if (users.has(email)) return err('user_already_exists', 'User already registered');
      users.set(email, { password, name: options.data.name, confirmed: !confirm });
      session = confirm ? null : { user: user(email) };
      return { data: { user: user(email), session }, error: null };
    },
    async signInWithPassword({ email, password }: { email: string; password: string }) {
      const u = users.get(email);
      if (!u || u.password !== password) return err('invalid_credentials', 'Invalid login credentials');
      if (!u.confirmed) return err('email_not_confirmed', 'Email not confirmed');
      session = { user: user(email) };
      return { data: session, error: null };
    },
    getSession: async () => ({ data: { session }, error: null }),
    signOut: async () => ((session = null), { error: null }),
    async resetPasswordForEmail(email: string) {
      if (users.has(email)) codes.set(email, '123456');
      return { data: {}, error: null }; // same answer for unknown emails
    },
    async verifyOtp({ email, token }: { email: string; token: string }) {
      if (codes.get(email) !== token) return err('otp_expired', 'Token has expired or is invalid');
      codes.delete(email);
      session = { user: user(email) };
      return { data: session, error: null };
    },
    async updateUser({ password }: { password: string }) {
      const email = (session?.user as { email: string } | undefined)?.email;
      if (!email) return err('session_missing', 'Auth session missing!');
      if (users.get(email)!.password === password) return err('same_password', 'New password should be different from the old password.');
      users.get(email)!.password = password;
      return { data: { user: user(email) }, error: null };
    },
  };
  return { auth: auth as unknown as AuthClient, users };
}

describe('accounts', () => {
  it('signs up, logs out, and logs back in', async () => {
    const { auth } = fakeAuth();
    expect(await signUp(' Ada ', 'Ada@Example.com ', 'correct horse', auth)).toEqual({ name: 'Ada', email: 'ada@example.com' });
    expect(await currentUser(auth)).toEqual({ name: 'Ada', email: 'ada@example.com' });
    await logOut(auth);
    expect(await currentUser(auth)).toBeNull();
    await expect(logIn('ada@example.com', 'wrong password', auth)).rejects.toThrow('Email or password is incorrect.');
    await expect(logIn('nobody@example.com', 'correct horse', auth)).rejects.toThrow('Email or password is incorrect.');
    expect(await logIn('ADA@example.com', 'correct horse', auth)).toEqual({ name: 'Ada', email: 'ada@example.com' });
  });

  it('returns null when the email must be confirmed first', async () => {
    const { auth, users } = fakeAuth(true);
    expect(await signUp('Ada', 'ada@example.com', 'correct horse', auth)).toBeNull();
    expect(await currentUser(auth)).toBeNull();
    await expect(logIn('ada@example.com', 'correct horse', auth)).rejects.toThrow('Confirm your email first');
    users.get('ada@example.com')!.confirmed = true;
    expect(await logIn('ada@example.com', 'correct horse', auth)).toEqual({ name: 'Ada', email: 'ada@example.com' });
  });

  it('validates sign-up input before calling the server, and refuses duplicates', async () => {
    const { auth, users } = fakeAuth();
    await expect(signUp('', 'a@b.co', 'password1', auth)).rejects.toThrow('Enter your name.');
    await expect(signUp('A', 'not-an-email', 'password1', auth)).rejects.toThrow('valid email');
    await expect(signUp('A', 'a@b.co', 'short', auth)).rejects.toThrow('at least 8');
    expect(users.size).toBe(0);
    await signUp('A', 'a@b.co', 'password1', auth);
    await expect(signUp('B', 'A@B.co', 'password2', auth)).rejects.toThrow('already exists');
  });

  it('resets a forgotten password with the emailed code', async () => {
    const { auth } = fakeAuth();
    await signUp('Ada', 'ada@example.com', 'old password', auth);
    await logOut(auth);
    await requestPasswordReset('nobody@example.com', auth); // no error: does not reveal who has an account
    await requestPasswordReset(' ADA@example.com', auth);
    await expect(resetPassword('ada@example.com', 'abc', 'new password', auth)).rejects.toThrow('Enter the code');
    await expect(resetPassword('ada@example.com', '123456', 'short', auth)).rejects.toThrow('at least 8');
    await expect(resetPassword('ada@example.com', '999999', 'new password', auth)).rejects.toThrow('wrong or has expired');
    expect(await resetPassword('ada@example.com', '123 456', 'new password', auth)).toEqual({ name: 'Ada', email: 'ada@example.com' });
    await logOut(auth);
    await expect(logIn('ada@example.com', 'old password', auth)).rejects.toThrow('incorrect');
    expect(await logIn('ada@example.com', 'new password', auth)).toEqual({ name: 'Ada', email: 'ada@example.com' });
  });

  it('keeps a separate OpenRouter key per account, on the phone only', async () => {
    const s = memory();
    await saveApiKey('a@b.co', 'sk-or-a', s);
    expect(await loadApiKey('a@b.co', s)).toBe('sk-or-a');
    expect(await loadApiKey('c@d.co', s)).toBe('');
    await saveApiKey('a@b.co', '', s);
    expect(await loadApiKey('a@b.co', s)).toBe('');
  });
});
