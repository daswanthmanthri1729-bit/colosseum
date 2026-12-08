import { describe, expect, it } from 'vitest';
import { finishOAuth, googleEnabled, googleLoginUrl, OAUTH_REDIRECT, loadApiKey, saveApiKey, type AuthClient, type Store } from './auth';

const memory = (): Store => {
  const data = new Map<string, string>();
  return { get: async (k) => data.get(k) ?? null, set: async (k, v) => void data.set(k, v), remove: async (k) => data.delete(k) };
};

describe('phone accounts', () => {
  it('keeps a separate OpenRouter key per account, on the phone only', async () => {
    const s = memory();
    await saveApiKey('a@b.co', 'sk-or-a', s);
    expect(await loadApiKey('a@b.co', s)).toBe('sk-or-a');
    expect(await loadApiKey('c@d.co', s)).toBe('');
    await saveApiKey('a@b.co', '', s);
    expect(await loadApiKey('a@b.co', s)).toBe('');
  });

  it('Google login: starts with the app link, and only finishes on that link with a code', async () => {
    const calls: unknown[] = [];
    const auth = {
      signInWithOAuth: async (o: unknown) => (calls.push(o), { data: { url: 'https://x.supabase.co/auth/v1/authorize?provider=google' }, error: null }),
      exchangeCodeForSession: async (code: string) =>
        code === 'good'
          ? { data: { user: { email: 'ada@example.com', user_metadata: { name: 'Ada Lovelace' } } }, error: null }
          : { data: { user: null }, error: { code: 'flow_state_not_found', message: 'invalid flow state, no valid flow state found' } },
    } as unknown as AuthClient;
    expect(await googleLoginUrl(auth)).toContain('provider=google');
    expect(calls).toEqual([{ provider: 'google', options: { redirectTo: OAUTH_REDIRECT, skipBrowserRedirect: true } }]);

    expect(await finishOAuth('https://evil.example/login-callback?code=good', auth)).toBeNull();
    expect(await finishOAuth(`${OAUTH_REDIRECT}-other?code=good`, auth)).toBeNull();
    expect(await finishOAuth(`${OAUTH_REDIRECT}?code=good`, auth)).toEqual({ name: 'Ada Lovelace', email: 'ada@example.com' });
    await expect(finishOAuth(`${OAUTH_REDIRECT}?code=stale`, auth)).rejects.toThrow('invalid flow state');
    await expect(finishOAuth(`${OAUTH_REDIRECT}#error=access_denied&error_description=User+cancelled`, auth)).rejects.toThrow('Google login failed: User cancelled');
    await expect(finishOAuth(OAUTH_REDIRECT, auth)).rejects.toThrow('did not finish');
  });

  it('shows Google only when the project has it turned on', async () => {
    const settings = (body: unknown, ok = true) => (async () => ({ ok, json: async () => body })) as unknown as typeof fetch;
    expect(await googleEnabled(settings({ external: { google: true } }))).toBe(true);
    expect(await googleEnabled(settings({ external: { google: false } }))).toBe(false);
    expect(await googleEnabled(settings({}, false))).toBe(false);
    expect(await googleEnabled((async () => Promise.reject(new Error('offline'))) as typeof fetch)).toBe(false);
  });
});
