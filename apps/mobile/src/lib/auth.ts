import { SecureStorage } from '@aparajita/capacitor-secure-storage';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import * as cloud from '@colosseum/core';
import { friendly, SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL, toUser, type User } from '@colosseum/core';

// Accounts live in Supabase Auth, so the same login works on any phone.
// The Supabase session and the OpenRouter key are kept in Android Keystore-backed storage (localStorage on the web preview).
// The OpenRouter key never leaves the phone: it is stored per account here and only sent to OpenRouter.

export type { User };
export interface Store {
  get(key: string): Promise<unknown>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<unknown>;
}
export type AuthClient = cloud.AuthClient & Pick<SupabaseClient['auth'], 'signInWithOAuth' | 'exchangeCodeForSession'>;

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
const apiKeyKey = (email: string) => `apikey:${email}`;

// The phone's own client by default; tests pass a fake.
export const signUp = (name: string, email: string, password: string, auth: AuthClient = defaultAuth()) => cloud.signUp(name, email, password, auth);
export const logIn = (email: string, password: string, auth: AuthClient = defaultAuth()) => cloud.logIn(email, password, auth);
export const currentUser = (auth: AuthClient = defaultAuth()) => cloud.currentUser(auth);
export const logOut = (auth: AuthClient = defaultAuth()) => cloud.logOut(auth);
export const requestPasswordReset = (email: string, auth: AuthClient = defaultAuth()) => cloud.requestPasswordReset(email, auth);
export const resetPassword = (email: string, code: string, password: string, auth: AuthClient = defaultAuth()) => cloud.resetPassword(email, code, password, auth);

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


export const loadApiKey = async (email: string, store: Store = SecureStorage) => {
  const v = await store.get(apiKeyKey(email));
  return typeof v === 'string' ? v : '';
};
export const saveApiKey = (email: string, key: string, store: Store = SecureStorage) =>
  (key ? store.set(apiKeyKey(email), key) : store.remove(apiKeyKey(email))).then(() => undefined);
