import { describe, expect, it } from 'vitest';
import { currentUser, loadApiKey, logIn, logOut, saveApiKey, signUp, type Store } from './auth';

const memory = (): Store & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return { data, get: async (k) => data.get(k) ?? null, set: async (k, v) => void data.set(k, v), remove: async (k) => data.delete(k) };
};

describe('local accounts', () => {
  it('signs up, logs out, and logs back in; never stores the password', async () => {
    const s = memory();
    expect(await signUp(' Ada ', 'Ada@Example.com ', 'correct horse', s)).toEqual({ name: 'Ada', email: 'ada@example.com' });
    expect([...s.data.values()].join()).not.toContain('correct horse');
    expect(await currentUser(s)).toEqual({ name: 'Ada', email: 'ada@example.com' });
    await logOut(s);
    expect(await currentUser(s)).toBeNull();
    await expect(logIn('ada@example.com', 'wrong password', s)).rejects.toThrow('Email or password is incorrect.');
    await expect(logIn('nobody@example.com', 'correct horse', s)).rejects.toThrow('Email or password is incorrect.');
    expect(await logIn('ADA@example.com', 'correct horse', s)).toEqual({ name: 'Ada', email: 'ada@example.com' });
  }, 30_000);

  it('validates sign-up input and refuses duplicates', async () => {
    const s = memory();
    await expect(signUp('', 'a@b.co', 'password1', s)).rejects.toThrow('Enter your name.');
    await expect(signUp('A', 'not-an-email', 'password1', s)).rejects.toThrow('valid email');
    await expect(signUp('A', 'a@b.co', 'short', s)).rejects.toThrow('at least 8');
    await signUp('A', 'a@b.co', 'password1', s);
    await expect(signUp('B', 'A@B.co', 'password2', s)).rejects.toThrow('already exists');
  }, 30_000);

  it('keeps a separate OpenRouter key per account', async () => {
    const s = memory();
    await saveApiKey('a@b.co', 'sk-or-a', s);
    expect(await loadApiKey('a@b.co', s)).toBe('sk-or-a');
    expect(await loadApiKey('c@d.co', s)).toBe('');
    await saveApiKey('a@b.co', '', s);
    expect(await loadApiKey('a@b.co', s)).toBe('');
  });
});
