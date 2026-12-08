import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import type { Message } from '@colosseum/core';
import type { SupabaseClient } from '@supabase/supabase-js';
import { accountDir } from './workspace';

// Saved conversations, one JSON file each, in app-private storage under chats/<account>/.

export interface SavedChat {
  id: string;
  title: string;
  updatedAt: number;
  /** When this version was last copied to the account; absent until the first upload. */
  syncedAt?: number;
  messages: Message[];
}
export type ChatSummary = Omit<SavedChat, 'messages'>;

export interface Files {
  list(dir: string): Promise<string[]>;
  read(path: string): Promise<string>;
  write(path: string, data: string): Promise<void>;
  remove(path: string): Promise<void>;
}

export const titleFor = (messages: Message[]) => {
  const first = messages.find((m) => m.role === 'user')?.content ?? '';
  const line = String(first).trim().split('\n')[0];
  return line.length > 60 ? `${line.slice(0, 57)}…` : line || 'New chat';
};

export function chatStore(account: string, files: Files = deviceFiles) {
  const dir = `chats/${accountDir(account)}`;
  const file = (id: string) => {
    if (!/^[a-z0-9-]+$/.test(id)) throw new Error('Invalid chat id.');
    return `${dir}/${id}.json`;
  };
  return {
    async list(): Promise<ChatSummary[]> {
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
    load: async (id: string) => JSON.parse(await files.read(file(id))) as SavedChat,
    save: (chat: SavedChat) => files.write(file(chat.id), JSON.stringify(chat)),
    remove: (id: string) => files.remove(file(id)),
  };
}

export type ChatStore = ReturnType<typeof chatStore>;

/** The copy of an account's chats kept in Supabase. */
export interface ChatCloud {
  list(): Promise<ChatSummary[]>;
  load(id: string): Promise<SavedChat>;
  save(chat: SavedChat): Promise<void>;
  remove(id: string): Promise<void>;
}

const cloudError = (e: { message: string; code?: string }) =>
  new Error(e.code === '42P01' || e.code === 'PGRST205' ? 'Chat sync is not set up on the server yet (run supabase/chats.sql).' : e.message);

export function supabaseChats(db: SupabaseClient): ChatCloud {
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
    save: async (c) => void check(await t().upsert({ id: c.id, title: c.title, updated_at: c.updatedAt, messages: c.messages })),
    remove: async (id) => void check(await t().delete().eq('id', id)),
  };
}

/**
 * Keeps the phone's chats and the account's copy in step. The phone always works offline; the newer edit wins.
 * A chat that was uploaded before and is now gone from the account was deleted on another device, so it is removed here too.
 */
export function syncedChats(local: ChatStore, cloud: ChatCloud) {
  // Phone writes run one at a time, so a slow upload can never write an older version over a newer one.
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
    /** Saves on the phone; a failed upload is retried by the next sync. */
    async save(chat: SavedChat) {
      await serial(() => local.save(chat));
      await upload(chat).catch(() => {});
    },
    /** Deletes everywhere, or nowhere: otherwise the next sync would bring the chat back. */
    async remove(id: string) {
      await cloud.remove(id);
      await serial(() => local.remove(id));
    },
    /** Syncs, then lists the phone's chats. `error` says why syncing failed; the list is still the phone's. */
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

export const newChatId = () => `${Date.now().toString(36)}-${crypto.getRandomValues(new Uint32Array(1))[0].toString(36)}`;

const deviceFiles: Files = {
  async list(dir) {
    try {
      return (await Filesystem.readdir({ path: dir, directory: Directory.Data })).files.map((f) => f.name);
    } catch {
      return []; // folder does not exist until the first save
    }
  },
  async read(path) {
    const { data } = await Filesystem.readFile({ path, directory: Directory.Data, encoding: Encoding.UTF8 });
    return typeof data === 'string' ? data : await data.text();
  },
  write: (path, data) => Filesystem.writeFile({ path, directory: Directory.Data, data, encoding: Encoding.UTF8, recursive: true }).then(() => undefined),
  remove: (path) => Filesystem.deleteFile({ path, directory: Directory.Data }),
};
