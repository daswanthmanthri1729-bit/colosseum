import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { folderChats, type Files } from '@colosseum/core';
import { accountDir } from './workspace';

export { newChatId, supabaseChats, syncedChats, titleFor, type ChatSummary, type Files, type SavedChat } from '@colosseum/core';

// Saved conversations, one JSON file each, in app-private storage under chats/<account>/.
export const chatStore = (account: string, files: Files = deviceFiles) => folderChats(`chats/${accountDir(account)}`, files);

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
