import { chmod, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { folderChats, supabaseChats, syncedChats, SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL, type ChatStore, type Files, type SyncedChats, type User } from '@colosseum/core';
import { configDir } from './config';

// The login session lives in a user-only file next to config.json (same protection as the API key there).
const sessionPath = () => path.join(configDir(), 'session.json');
async function readSession(): Promise<Record<string, string>> {
  try {
    return JSON.parse(await readFile(sessionPath(), 'utf8'));
  } catch {
    return {};
  }
}
async function writeSession(data: Record<string, string>) {
  await mkdir(configDir(), { recursive: true, mode: 0o700 });
  await writeFile(sessionPath(), JSON.stringify(data), { mode: 0o600 });
  await chmod(sessionPath(), 0o600).catch(() => {});
}

export const supabase = () =>
  createClient(process.env.COLOSSEUM_SUPABASE_URL ?? SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: {
      storage: {
        getItem: async (k) => (await readSession())[k] ?? null,
        setItem: async (k, v) => writeSession({ ...(await readSession()), [k]: v }),
        removeItem: async (k) => {
          const { [k]: _, ...rest } = await readSession();
          await writeSession(rest);
        },
      },
      persistSession: true,
      autoRefreshToken: false, // no background timer keeping the process alive; expired tokens refresh on use
      detectSessionInUrl: false,
    },
  });

const nodeFiles: Files = {
  list: (dir) => readdir(dir).catch(() => []),
  read: (p) => readFile(p, 'utf8'),
  async write(p, data) {
    await mkdir(path.dirname(p), { recursive: true, mode: 0o700 });
    await writeFile(p, data, { mode: 0o600 });
  },
  remove: (p) => rm(p, { force: true }),
};

/** Chats for the logged-in account (synced), or for no account (this computer only). Accounts never share a folder. */
export function chatsFor(user: User | null, db = supabase()): { store: ChatStore; synced?: SyncedChats } {
  const folder = path.join(configDir(), 'chats', user ? Buffer.from(user.email).toString('hex') : 'local');
  const local = folderChats(folder, nodeFiles);
  return user ? { store: local, synced: syncedChats(local, supabaseChats(db)) } : { store: local };
}
