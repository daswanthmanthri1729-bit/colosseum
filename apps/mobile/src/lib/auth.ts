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
export type AuthClient = Pick<SupabaseClient['auth'], 'signUp' | 'signInWithPassword' | 'getSession' | 'signOut' | 'resetPasswordForEmail' | 'verifyOtp' | 'updateUser' | 'signInWithOAuth' | 'exchangeCodeForSession'>;

let client: SupabaseClient | undefined;
export const supabase = () =>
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
      flowType: 'pkce', // OAuth returns a one-time code that only this app (holding the verifier) can exchange
    },
  }));
const defaultAuth = (): AuthClient => supabase().auth;

const isEmail = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
const normEmail = (e: string) => e.trim().toLowerCase();
const apiKeyKey = (email: string) => `apikey:${email}`;
const toUser = (u: { email?: string; user_metadata?: { name?: unknown } }): User => ({
  email: u.email ?? '',
  name: typeof u.user_metadata?.name === 'string' && u.user_metadata.name ? u.user_metadata.name : (u.email ?? '').split('@')[0], // Google fills `name` too
});

// Supabase's messages are written for developers; show people something they can act on.
function friendly(e: { message: string; code?: string }): Error {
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
export async function signUp(name: string, email: string, password: string, auth: AuthClient = defaultAuth()): Promise<User | null> {
  name = name.trim();
  email = normEmail(email);
  if (!name) throw new Error('Enter your name.');
  if (!isEmail(email)) throw new Error('Enter a valid email address.');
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

// Password reset with a code from the email (not a link: a link cannot open this native app).
// Supabase answers the same way whether or not the email has an account, so this does not reveal who signed up.
export async function requestPasswordReset(email: string, auth: AuthClient = defaultAuth()) {
  email = normEmail(email);
  if (!isEmail(email)) throw new Error('Enter a valid email address.');
  const { error } = await auth.resetPasswordForEmail(email);
  if (error) throw friendly(error);
}

export async function resetPassword(email: string, code: string, password: string, auth: AuthClient = defaultAuth()): Promise<User> {
  code = code.replace(/\s/g, '');
  if (!/^\d{6,10}$/.test(code)) throw new Error('Enter the code from the email.');
  if (password.length < 8) throw new Error('Use a password of at least 8 characters.');
  const verified = await auth.verifyOtp({ email: normEmail(email), token: code, type: 'recovery' });
  if (verified.error) throw new Error('That code is wrong or has expired. Send a new one.');
  const { data, error } = await auth.updateUser({ password });
  if (error) throw friendly(error);
  return toUser(data.user);
}

// Google login: the system browser shows Google, then Supabase sends the browser back to this app link.
// Supabase must list it under Authentication -> URL Configuration -> Redirect URLs.
export const OAUTH_REDIRECT = 'dev.colosseum.app://login-callback';

/** True when Google is turned on for the Supabase project, so the app never shows a button that cannot work. */
export async function googleEnabled(fetchFn: typeof fetch = fetch): Promise<boolean> {
  try {
    const r = await fetchFn(`${SUPABASE_URL}/auth/v1/settings`, { headers: { apikey: SUPABASE_PUBLISHABLE_KEY } });
    return r.ok && (await r.json()).external?.google === true;
  } catch {
    return false;
  }
}

export async function googleLoginUrl(auth: AuthClient = defaultAuth()): Promise<string> {
  const { data, error } = await auth.signInWithOAuth({ provider: 'google', options: { redirectTo: OAUTH_REDIRECT, skipBrowserRedirect: true } });
  if (error || !data.url) throw friendly(error ?? { message: 'Could not start Google login.' });
  return data.url;
}

/** Finishes a login from the app link. Returns null for links that are not the login callback. */
export async function finishOAuth(url: string, auth: AuthClient = defaultAuth()): Promise<User | null> {
  if (url.split(/[?#]/)[0] !== OAUTH_REDIRECT) return null;
  const u = new URL(url);
  const params = new URLSearchParams(u.search || u.hash.slice(1));
  const problem = params.get('error_description') ?? params.get('error');
  if (problem) throw new Error(`Google login failed: ${problem}`);
  const code = params.get('code');
  if (!code) throw new Error('Google login did not finish. Try again.');
  const { data, error } = await auth.exchangeCodeForSession(code);
  if (error) throw friendly(error);
  return toUser(data.user);
}

// scope 'local': signs out this phone only, and still clears the saved session when offline.
export const logOut = async (auth: AuthClient = defaultAuth()) => void (await auth.signOut({ scope: 'local' }));

export const loadApiKey = async (email: string, store: Store = SecureStorage) => {
  const v = await store.get(apiKeyKey(email));
  return typeof v === 'string' ? v : '';
};
export const saveApiKey = (email: string, key: string, store: Store = SecureStorage) =>
  (key ? store.set(apiKeyKey(email), key) : store.remove(apiKeyKey(email))).then(() => undefined);
