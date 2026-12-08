import { describe, expect, it } from 'vitest';
import { folderChats, logIn, currentUser, logOut, requestPasswordReset, resetPassword, signUp, syncedChats, titleFor, withSystem, type AuthClient, type ChatStore, type Files, type SavedChat } from './cloud';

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
});

describe('saved chats', () => {
  const memoryFiles = (): Files & { data: Map<string, string> } => {
    const data = new Map<string, string>();
    return {
      data,
      list: async (dir) => [...data.keys()].filter((k) => k.startsWith(`${dir}/`)).map((k) => k.slice(dir.length + 1)),
      read: async (p) => data.get(p) ?? Promise.reject(new Error('missing')),
      write: async (p, d) => void data.set(p, d),
      remove: async (p) => void data.delete(p),
    };
  };

  it('keeps chats newest first and survives a damaged file', async () => {
    const files = memoryFiles();
    const store = folderChats('chats/ada', files);
    await store.save({ id: 'a1', title: 'Old', updatedAt: 1, messages: [] });
    await store.save({ id: 'a2', title: 'New', updatedAt: 2, messages: [{ role: 'user', content: 'hi' }] });
    files.data.set('chats/ada/broken.json', '{not json');
    expect((await store.list()).map((c) => c.id)).toEqual(['a2', 'a1']);
    expect((await store.load('a2')).messages).toEqual([{ role: 'user', content: 'hi' }]);
    await store.remove('a1');
    expect((await store.list()).map((c) => c.id)).toEqual(['a2']);
    await expect(store.load('../b1')).rejects.toThrow('Invalid chat id');
  });

  it('continues a chat from another app with this app\'s own system prompt', () => {
    const mine = { role: 'system' as const, content: 'phone prompt' };
    expect(withSystem(mine, [{ role: 'system', content: 'desktop prompt' }, { role: 'user', content: 'hi' }])).toEqual([mine, { role: 'user', content: 'hi' }]);
  });

  it('titles a chat by its first request', () => {
    expect(titleFor([{ role: 'system', content: 's' }, { role: 'user', content: 'Fix the login bug\nmore' }])).toBe('Fix the login bug');
    expect(titleFor([])).toBe('New chat');
    expect(titleFor([{ role: 'user', content: 'x'.repeat(80) }])).toHaveLength(58);
  });

  // Fake account copy: one per account, shared by that account's phones. `offline` makes every call fail.
  const fakeCloud = () => {
    const rows = new Map<string, SavedChat>();
    const net = { offline: false, delay: 0 };
    const go = async () => {
      if (net.delay) await new Promise((r) => setTimeout(r, net.delay));
      if (net.offline) throw new Error('offline');
    };
    const cloud: ChatStore = {
      list: async () => (await go(), [...rows.values()].map(({ id, title, updatedAt }) => ({ id, title, updatedAt }))),
      load: async (id) => (await go(), structuredClone(rows.get(id)!)),
      save: async (c) => (await go(), void rows.set(c.id, structuredClone({ id: c.id, title: c.title, updatedAt: c.updatedAt, messages: c.messages }))),
      remove: async (id) => (await go(), void rows.delete(id)),
    };
    return { cloud, rows, net };
  };
  const chat = (id: string, updatedAt: number, text = id): SavedChat => ({ id, title: text, updatedAt, messages: [{ role: 'user', content: text }] });
  const ids = async (p: { list(): Promise<{ chats: { id: string }[] }> }) => (await p.list()).chats.map((c) => c.id);

  it('syncs chats between two phones: new, edited and deleted', async () => {
    const { cloud } = fakeCloud();
    const phoneA = syncedChats(folderChats('chats', memoryFiles()), cloud);
    const phoneB = syncedChats(folderChats('chats', memoryFiles()), cloud);
    await phoneA.save(chat('c1', 1, 'first'));
    expect(await ids(phoneB)).toEqual(['c1']);
    await phoneB.save(chat('c1', 2, 'edited on B'));
    await phoneA.list();
    expect((await phoneA.load('c1')).title).toBe('edited on B');
    await phoneA.remove('c1');
    expect(await ids(phoneB)).toEqual([]);
  });

  it('works offline and uploads later; a failed delete keeps the chat everywhere', async () => {
    const { cloud, rows, net } = fakeCloud();
    const phone = syncedChats(folderChats('chats', memoryFiles()), cloud);
    net.offline = true;
    await phone.save(chat('c1', 1)); // no error: saved on the phone
    const offline = await phone.list();
    expect(offline.chats.map((c) => c.id)).toEqual(['c1']);
    expect(offline.error).toBe('offline');
    await expect(phone.remove('c1')).rejects.toThrow('offline');
    net.offline = false;
    expect(await ids(phone)).toEqual(['c1']);
    expect(rows.has('c1')).toBe(true);
  });

  it('the newer edit wins, and an edit made offline survives a delete on another phone', async () => {
    const { cloud, rows, net } = fakeCloud();
    const phoneA = syncedChats(folderChats('chats', memoryFiles()), cloud);
    const phoneB = syncedChats(folderChats('chats', memoryFiles()), cloud);
    await phoneA.save(chat('c1', 1));
    await phoneB.list();
    net.offline = true;
    await phoneB.save(chat('c1', 5, 'offline edit'));
    net.offline = false;
    await phoneA.remove('c1');
    await phoneB.list();
    expect(rows.get('c1')?.title).toBe('offline edit');
    rows.set('c1', chat('c1', 3, 'older'));
    await phoneB.list();
    expect((await phoneB.load('c1')).title).toBe('offline edit');
    expect(rows.get('c1')?.title).toBe('offline edit');
  });

  it('a slow upload never writes an older version over a newer one on the phone', async () => {
    const { cloud, net } = fakeCloud();
    const phone = syncedChats(folderChats('chats', memoryFiles()), cloud);
    net.delay = 20;
    const first = phone.save(chat('c1', 1, 'v1'));
    await new Promise((r) => setTimeout(r, 5));
    net.delay = 0;
    await phone.save(chat('c1', 2, 'v2'));
    await first;
    expect((await phone.load('c1')).title).toBe('v2');
  });
});
