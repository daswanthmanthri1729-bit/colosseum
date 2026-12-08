import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import type { Message } from '@colosseum/core';

// Saved conversations, one JSON file each, in app-private storage under chats/<account>/.

export interface SavedChat {
  id: string;
  title: string;
  updatedAt: number;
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
  // Hex keeps any email address safe as a folder name.
  const dir = `chats/${Array.from(new TextEncoder().encode(account), (b) => b.toString(16).padStart(2, '0')).join('')}`;
  const file = (id: string) => {
    if (!/^[a-z0-9-]+$/.test(id)) throw new Error('Invalid chat id.');
    return `${dir}/${id}.json`;
  };
  return {
    async list(): Promise<ChatSummary[]> {
      const names = (await files.list(dir)).filter((n) => n.endsWith('.json'));
      const chats = await Promise.all(
        names.map(async (n) => {
          try {
            const { id, title, updatedAt } = JSON.parse(await files.read(`${dir}/${n}`)) as SavedChat;
            return { id, title, updatedAt };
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
