import type { SupabaseClient } from '@supabase/supabase-js';
import type { Message } from './openrouter';

// COLOSSEUM accounts and saved-chat sync through Supabase, shared by the phone, desktop and terminal apps.
// Public values: the publishable key is meant to ship inside apps; Row Level Security on the server protects data.
// Never put the service_role / secret key here.
export const SUPABASE_URL = 'https://ndavpasdhovhrslcakmo.supabase.co';
export const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_glXXqypawjH0CFf6hlv1YQ_jWtkQAW8';

export interface User {
  name: string;
  email: string;
}
export type AuthClient = Pick<SupabaseClient['auth'], 'signUp' | 'signInWithPassword' | 'getSession' | 'signOut' | 'resetPasswordForEmail' | 'verifyOtp' | 'updateUser'>;

const isEmail = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
export const normEmail = (e: string) => e.trim().toLowerCase();
export const toUser = (u: { email?: string; user_metadata?: { name?: unknown } }): User => ({
  email: u.email ?? '',
  name: typeof u.user_metadata?.name === 'string' && u.user_metadata.name ? u.user_metadata.name : (u.email ?? '').split('@')[0], // Google fills `name` too
});

// Supabase's messages are written for developers; show people something they can act on.
export function friendly(e: { message: string; code?: string }): Error {
  const m = e.message.toLowerCase();
  if (e.code === 'invalid_credentials' || m.includes('invalid login')) return new Error('Email or password is incorrect.');
  if (e.code === 'email_not_confirmed' || m.includes('not confirmed')) return new Error('Confirm your email first: open the link we sent you, then log in.');
  if (e.code === 'user_already_exists' || m.includes('already registered')) return new Error('An account with this email already exists. Log in instead.');
  if (e.code === 'same_password') return new Error('Choose a password different from your old one.');
  if (e.code === 'weak_password') return new Error(`That password is too weak. ${e.message}`);
  if (e.code === 'over_email_send_rate_limit' || m.includes('rate limit')) return new Error('Too many attempts. Wait a minute and try again.');
  if (m.includes('fetch') || m.includes('network')) return new Error('Could not reach the account server. Check your internet connection.');
  return new Error(e.message);
}

/** Returns the new user, or null when the project requires email confirmation before the first login. */
export async function signUp(name: string, email: string, password: string, auth: AuthClient): Promise<User | null> {
  name = name.trim();
  email = normEmail(email);
  if (!name) throw new Error('Enter your name.');
  if (!isEmail(email)) throw new Error('Enter a valid email address.');
  if (password.length < 8) throw new Error('Use a password of at least 8 characters.');
  const { data, error } = await auth.signUp({ email, password, options: { data: { name } } });
  if (error) throw friendly(error);
  return data.session && data.user ? toUser(data.user) : null;
}

export async function logIn(email: string, password: string, auth: AuthClient): Promise<User> {
  const { data, error } = await auth.signInWithPassword({ email: normEmail(email), password });
  if (error) throw friendly(error);
  return toUser(data.user);
}

export async function currentUser(auth: AuthClient): Promise<User | null> {
  const { data } = await auth.getSession();
  return data.session ? toUser(data.session.user) : null;
}

// scope 'local': signs out this device only, and still clears the saved session when offline.
export const logOut = async (auth: AuthClient) => void (await auth.signOut({ scope: 'local' }));

// Password reset with a code from the email (a link cannot open the native apps).
// Supabase answers the same way whether or not the email has an account, so this does not reveal who signed up.
export async function requestPasswordReset(email: string, auth: AuthClient) {
  email = normEmail(email);
  if (!isEmail(email)) throw new Error('Enter a valid email address.');
  const { error } = await auth.resetPasswordForEmail(email);
  if (error) throw friendly(error);
}

export async function resetPassword(email: string, code: string, password: string, auth: AuthClient): Promise<User> {
  code = code.replace(/\s/g, '');
  if (!/^\d{6,10}$/.test(code)) throw new Error('Enter the code from the email.');
  if (password.length < 8) throw new Error('Use a password of at least 8 characters.');
  const verified = await auth.verifyOtp({ email: normEmail(email), token: code, type: 'recovery' });
  if (verified.error) throw new Error('That code is wrong or has expired. Send a new one.');
  const { data, error } = await auth.updateUser({ password });
  if (error) throw friendly(error);
  return toUser(data.user);
}

// ---------- saved chats ----------

export interface SavedChat {
  id: string;
  title: string;
  updatedAt: number;
  /** When this version was last copied to the account; absent until the first upload. */
  syncedAt?: number;
  messages: Message[];
}
export type ChatSummary = Omit<SavedChat, 'messages'>;

/** Where chats are kept: a device's own storage, or the account's copy in Supabase. */
export interface ChatStore {
  list(): Promise<ChatSummary[]>;
  load(id: string): Promise<SavedChat>;
  save(chat: SavedChat): Promise<void>;
  remove(id: string): Promise<void>;
}

export const validChatId = (id: string) => /^[a-z0-9-]{1,64}$/.test(id);
export const newChatId = () => `${Date.now().toString(36)}-${crypto.getRandomValues(new Uint32Array(1))[0].toString(36)}`;

/** A saved chat as this app should continue it: its own system prompt first, whatever app the chat came from. */
export const withSystem = (system: Message, messages: Message[]): Message[] => [system, ...messages.filter((m) => m.role !== 'system')];

export const titleFor = (messages: Message[]) => {
  const first = messages.find((m) => m.role === 'user')?.content ?? '';
  const line = String(first).trim().split('\n')[0];
  return line.length > 60 ? `${line.slice(0, 57)}…` : line || 'New chat';
};

/** Minimal file access, so the same chat folder code runs on Android (Capacitor) and Node. */
export interface Files {
  list(dir: string): Promise<string[]>;
  read(path: string): Promise<string>;
  write(path: string, data: string): Promise<void>;
  remove(path: string): Promise<void>;
}

/** One JSON file per chat in `dir`. */
export function folderChats(dir: string, files: Files): ChatStore {
  const file = (id: string) => {
    if (!validChatId(id)) throw new Error('Invalid chat id.');
    return `${dir}/${id}.json`;
  };
  return {
    async list() {
      const names = (await files.list(dir)).filter((n) => n.endsWith('.json'));
      const chats = await Promise.all(
        names.map(async (n): Promise<ChatSummary | null> => {
          try {
            const { id, title, updatedAt, syncedAt } = JSON.parse(await files.read(`${dir}/${n}`)) as SavedChat;
            return { id, title, updatedAt, syncedAt };
          } catch {
            return null; // a damaged file is skipped, not fatal
          }
        }),
      );
      return chats.filter((c): c is ChatSummary => c !== null).sort((a, b) => b.updatedAt - a.updatedAt);
    },
    load: async (id) => JSON.parse(await files.read(file(id))) as SavedChat,
    save: (chat) => files.write(file(chat.id), JSON.stringify(chat)),
    remove: (id) => files.remove(file(id)),
  };
}

const cloudError = (e: { message: string; code?: string }) =>
  new Error(e.code === '42P01' || e.code === 'PGRST205' ? 'Chat sync is not set up on the server yet (run supabase/chats.sql).' : e.message);

/** The account's copy of its chats: the `chats` table, which Row Level Security limits to the logged-in account. */
export function supabaseChats(db: Pick<SupabaseClient, 'from'>): ChatStore {
  const t = () => db.from('chats');
  const check = <T>(r: { data: T; error: { message: string; code?: string } | null }) => {
    if (r.error) throw cloudError(r.error);
    return r.data as NonNullable<T>;
  };
  return {
    list: async () => check(await t().select('id, title, updated_at')).map((r) => ({ id: r.id, title: r.title, updatedAt: Number(r.updated_at) })),
    async load(id) {
      const r = check(await t().select('id, title, updated_at, messages').eq('id', id).single());
      return { id: r.id, title: r.title, updatedAt: Number(r.updated_at), messages: r.messages as Message[] };
    },
    // Each app has its own system prompt, so the account copy keeps only the conversation.
    save: async (c) => void check(await t().upsert({ id: c.id, title: c.title, updated_at: c.updatedAt, messages: c.messages.filter((m) => m.role !== 'system') })),
    remove: async (id) => void check(await t().delete().eq('id', id)),
  };
}

export type SyncedChats = ReturnType<typeof syncedChats>;

/**
 * Keeps a device's chats and the account's copy in step. The device always works offline; the newer edit wins.
 * A chat that was uploaded before and is now gone from the account was deleted on another device, so it is removed here too.
 */
export function syncedChats(local: ChatStore, cloud: ChatStore) {
  // Local writes run one at a time, so a slow upload can never write an older version over a newer one.
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(f: () => Promise<T>): Promise<T> => {
    const p = queue.then(f);
    queue = p.catch(() => {});
    return p;
  };
  const markSynced = (chat: SavedChat) =>
    serial(async () => {
      const cur = await local.load(chat.id).catch(() => null);
      if (cur?.updatedAt === chat.updatedAt) await local.save({ ...cur, syncedAt: chat.updatedAt });
    });
  const upload = async (chat: SavedChat) => {
    await cloud.save(chat);
    await markSynced(chat);
  };
  const download = async (id: string) => {
    const chat = await cloud.load(id);
    await serial(() => local.save({ ...chat, syncedAt: chat.updatedAt }));
  };
  return {
    load: local.load,
    /** Saves locally; a failed upload is retried by the next sync. */
    async save(chat: SavedChat) {
      await serial(() => local.save(chat));
      await upload(chat).catch(() => {});
    },
    /** Deletes everywhere, or nowhere: otherwise the next sync would bring the chat back. */
    async remove(id: string) {
      await cloud.remove(id);
      await serial(() => local.remove(id));
    },
    /** Syncs, then lists the local chats. `error` says why syncing failed; the list is still the local one. */
    async list(): Promise<{ chats: ChatSummary[]; error?: string }> {
      let error: string | undefined;
      try {
        const [mine, theirs] = await Promise.all([local.list(), cloud.list()]);
        const remote = new Map(theirs.map((c) => [c.id, c]));
        for (const c of mine) {
          const r = remote.get(c.id);
          remote.delete(c.id);
          if (!r) {
            if (c.syncedAt !== undefined && c.updatedAt <= c.syncedAt) await serial(() => local.remove(c.id)); // deleted on another device
            else await upload(await local.load(c.id)); // new or edited here since the last sync
          } else if (r.updatedAt > c.updatedAt) await download(c.id);
          else if (c.updatedAt > r.updatedAt) await upload(await local.load(c.id));
          else if (c.syncedAt !== c.updatedAt) await markSynced(await local.load(c.id));
        }
        for (const r of remote.values()) await download(r.id); // new from another device
      } catch (e) {
        error = (e as Error).message;
      }
      return { chats: await local.list(), error };
    },
  };
}
