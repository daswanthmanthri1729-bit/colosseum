import { SecureStorage } from '@aparajita/capacitor-secure-storage';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from '../config';

// Accounts live in Supabase Auth, so the same login works on any phone.
// The Supabase session and the OpenRouter key are kept in Android Keystore-backed storage (localStorage on the web preview).
// The OpenRouter key never leaves the phone: it is stored per account here and only sent to OpenRouter.

export interface User {
  name: string;
  email: string;
}
export interface Store {
  get(key: string): Promise<unknown>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<unknown>;
}
export type AuthClient = Pick<SupabaseClient['auth'], 'signUp' | 'signInWithPassword' | 'getSession' | 'signOut'>;

let client: AuthClient | undefined;
const defaultAuth = () =>
  (client ??= createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: {
      storage: {
        getItem: async (k) => {
          const v = await SecureStorage.get(k);
          return typeof v === 'string' ? v : null;
        },
        setItem: (k, v) => SecureStorage.set(k, v),
        removeItem: (k) => SecureStorage.remove(k).then(() => undefined),
      },
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
    },
  }).auth);

const normEmail = (e: string) => e.trim().toLowerCase();
const apiKeyKey = (email: string) => `apikey:${email}`;
const toUser = (u: { email?: string; user_metadata?: { name?: unknown } }): User => ({
  email: u.email ?? '',
  name: typeof u.user_metadata?.name === 'string' && u.user_metadata.name ? u.user_metadata.name : (u.email ?? '').split('@')[0],
});

// Supabase's messages are written for developers; show people something they can act on.
function friendly(e: { message: string; code?: string }): Error {
  const m = e.message.toLowerCase();
  if (e.code === 'invalid_credentials' || m.includes('invalid login')) return new Error('Email or password is incorrect.');
  if (e.code === 'email_not_confirmed' || m.includes('not confirmed')) return new Error('Confirm your email first: open the link we sent you, then log in.');
  if (e.code === 'user_already_exists' || m.includes('already registered')) return new Error('An account with this email already exists. Log in instead.');
  if (e.code === 'over_email_send_rate_limit' || m.includes('rate limit')) return new Error('Too many attempts. Wait a minute and try again.');
  if (m.includes('fetch') || m.includes('network')) return new Error('Could not reach the account server. Check your internet connection.');
  return new Error(e.message);
}

/** Returns the new user, or null when the project requires email confirmation before the first login. */
export async function signUp(name: string, email: string, password: string, auth: AuthClient = defaultAuth()): Promise<User | null> {
  name = name.trim();
  email = normEmail(email);
  if (!name) throw new Error('Enter your name.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Enter a valid email address.');
  if (password.length < 8) throw new Error('Use a password of at least 8 characters.');
  const { data, error } = await auth.signUp({ email, password, options: { data: { name } } });
  if (error) throw friendly(error);
  return data.session && data.user ? toUser(data.user) : null;
}

export async function logIn(email: string, password: string, auth: AuthClient = defaultAuth()): Promise<User> {
  const { data, error } = await auth.signInWithPassword({ email: normEmail(email), password });
  if (error) throw friendly(error);
  return toUser(data.user);
}

export async function currentUser(auth: AuthClient = defaultAuth()): Promise<User | null> {
  const { data } = await auth.getSession();
  return data.session ? toUser(data.session.user) : null;
}

// scope 'local': signs out this phone only, and still clears the saved session when offline.
export const logOut = async (auth: AuthClient = defaultAuth()) => void (await auth.signOut({ scope: 'local' }));

export const loadApiKey = async (email: string, store: Store = SecureStorage) => {
  const v = await store.get(apiKeyKey(email));
  return typeof v === 'string' ? v : '';
};
export const saveApiKey = (email: string, key: string, store: Store = SecureStorage) =>
  (key ? store.set(apiKeyKey(email), key) : store.remove(apiKeyKey(email))).then(() => undefined);
