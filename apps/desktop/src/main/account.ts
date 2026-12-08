import { safeStorage } from 'electron';
import { createClient } from '@supabase/supabase-js';
import {
  currentUser, logIn, logOut, requestPasswordReset, resetPassword, signUp, supabaseChats, syncedChats, SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL,
  type SyncedChats, type User,
} from '@colosseum/core';
import type { Db } from './db';

/**
 * The COLOSSEUM account on this computer. Everything runs in the main process: the window only ever sees the
 * name and email, never the session tokens, which are stored encrypted with the OS key store like the API key.
 */
export function accountService(db: Db) {
  const key = (k: string) => `supabase:${k}`;
  const client = createClient(process.env.COLOSSEUM_SUPABASE_URL ?? SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: {
      storage: {
        getItem: (k) => {
          const v = db.getSetting(key(k));
          try {
            return v ? safeStorage.decryptString(Buffer.from(v, 'base64')) : null;
          } catch {
            return null; // the OS key changed: log in again
          }
        },
        setItem: (k, v) => db.setSetting(key(k), safeStorage.encryptString(v).toString('base64')),
        removeItem: (k) => db.setSetting(key(k), undefined),
      },
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
    },
  });
  let user: User | null = null;
  let synced: SyncedChats | null = null; // one per account, so its write queue covers every sync and delete
  const become = (u: User | null) => {
    user = u;
    synced = u ? syncedChats(db.chatsFor(u.email), supabaseChats(client)) : null;
    return u;
  };
  let timer: ReturnType<typeof setTimeout> | undefined;

  const service = {
    init: async () => void become(await currentUser(client.auth).catch(() => null)),
    user: () => user,
    signUp: async (name: string, email: string, password: string) => {
      const u = await signUp(name, email, password, client.auth);
      return u && become(u);
    },
    logIn: async (email: string, password: string) => become(await logIn(email, password, client.auth))!,
    logOut: async () => void (await logOut(client.auth), become(null)),
    requestReset: (email: string) => requestPasswordReset(email, client.auth),
    reset: async (email: string, code: string, password: string) => become(await resetPassword(email, code, password, client.auth))!,
    /** Syncs this computer's conversations with the account. Returns why it failed, if it did. */
    async sync(): Promise<{ account: boolean; error?: string }> {
      if (!synced) return { account: false };
      return { account: true, error: (await synced.list()).error };
    },
    /** Deletes a conversation; with an account, from every device (or nowhere, when offline). */
    async remove(id: number) {
      const cloudId = db.cloudId(id);
      if (synced && cloudId) await synced.remove(cloudId);
      db.deleteConversation(id); // also covers a conversation another account synced
    },
    /** Uploads soon after an agent turn, without slowing the turn down. */
    syncSoon() {
      clearTimeout(timer);
      if (synced) timer = setTimeout(() => void service.sync().catch(() => {}), 1500);
    },
  };
  return service;
}
