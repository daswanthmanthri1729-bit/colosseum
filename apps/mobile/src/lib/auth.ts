import { SecureStorage } from '@aparajita/capacitor-secure-storage';

// shortcut: accounts live only on this device (no server), so they do not sync between phones; move to a hosted auth service when cross-device login is needed.
// Everything is kept in Android Keystore-backed storage. On the web preview the plugin falls back to localStorage.

export interface User {
  name: string;
  email: string;
}
interface Account extends User {
  salt: string;
  hash: string;
}
export interface Store {
  get(key: string): Promise<unknown>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<unknown>;
}

const ITERATIONS = 600_000; // OWASP 2023 figure for PBKDF2-HMAC-SHA256
const hex = (b: ArrayBuffer | Uint8Array) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, '0')).join('');
const unhex = (s: string) => new Uint8Array(s.match(/../g)!.map((h) => parseInt(h, 16)));
const normEmail = (e: string) => e.trim().toLowerCase();
const accountKey = (email: string) => `account:${email}`;
const apiKeyKey = (email: string) => `apikey:${email}`;

async function hashPassword(password: string, salt: Uint8Array): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations: ITERATIONS }, key, 256));
}

async function readAccount(store: Store, email: string): Promise<Account | null> {
  const raw = await store.get(accountKey(email));
  return typeof raw === 'string' ? (JSON.parse(raw) as Account) : null;
}

export async function signUp(name: string, email: string, password: string, store: Store = SecureStorage): Promise<User> {
  name = name.trim();
  email = normEmail(email);
  if (!name) throw new Error('Enter your name.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Enter a valid email address.');
  if (password.length < 8) throw new Error('Use a password of at least 8 characters.');
  if (await readAccount(store, email)) throw new Error('An account with this email already exists on this device. Log in instead.');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const account: Account = { name, email, salt: hex(salt), hash: await hashPassword(password, salt) };
  await store.set(accountKey(email), JSON.stringify(account));
  await store.set('session', email);
  return { name, email };
}

export async function logIn(email: string, password: string, store: Store = SecureStorage): Promise<User> {
  email = normEmail(email);
  const account = await readAccount(store, email);
  // Same message for unknown email and wrong password, so the form does not reveal which accounts exist.
  if (!account || (await hashPassword(password, unhex(account.salt))) !== account.hash) throw new Error('Email or password is incorrect.');
  await store.set('session', email);
  return { name: account.name, email };
}

export async function currentUser(store: Store = SecureStorage): Promise<User | null> {
  const email = await store.get('session');
  const account = typeof email === 'string' ? await readAccount(store, email) : null;
  return account && { name: account.name, email: account.email };
}

export const logOut = (store: Store = SecureStorage) => store.remove('session').then(() => undefined);

export const loadApiKey = async (email: string, store: Store = SecureStorage) => {
  const v = await store.get(apiKeyKey(email));
  return typeof v === 'string' ? v : '';
};
export const saveApiKey = (email: string, key: string, store: Store = SecureStorage) =>
  (key ? store.set(apiKeyKey(email), key) : store.remove(apiKeyKey(email))).then(() => undefined);
