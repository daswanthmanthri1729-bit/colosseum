import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';

export interface Workspace {
  list(): Promise<string[]>;
  read(path: string): Promise<string>;
  write(path: string, content: string): Promise<void>;
  exists(path: string): Promise<boolean>;
  remove(path: string): Promise<void>;
}

/** Validates a path from the model or the user. Only plain relative paths inside the workspace pass. */
export function safePath(input: string): string {
  const p = input.trim().replace(/^\.\//, '');
  if (!p || p.startsWith('/') || /[\\:\0]/.test(p)) throw new Error(`Invalid path "${input}". Use a relative path like src/app.py.`);
  const parts = p.split('/');
  if (parts.some((s) => s === '' || s === '.' || s === '..')) throw new Error(`Invalid path "${input}". Paths may not contain "..".`);
  return p;
}

/** A folder name for an account: hex keeps any email address safe in a path. */
export const accountDir = (account: string) => Array.from(new TextEncoder().encode(account), (b) => b.toString(16).padStart(2, '0')).join('');

async function walk(dir: string, prefix: string, out: string[]) {
  const { files } = await Filesystem.readdir({ path: dir, directory: Directory.Data });
  for (const f of files) {
    const rel = prefix ? `${prefix}/${f.name}` : f.name;
    if (f.type === 'directory') await walk(`${dir}/${f.name}`, rel, out);
    else out.push(rel);
  }
}

/** Each account has its own workspace folder in app-private storage, so accounts on one phone do not see each other's files. */
export function workspaceFor(account: string): Workspace {
  const root = `workspace/${accountDir(account)}`;
  const at = (p: string) => ({ path: `${root}/${safePath(p)}`, directory: Directory.Data });
  return {
    async list() {
      const out: string[] = [];
      try {
        await walk(root, '', out);
      } catch {
        return []; // the folder does not exist until the first write
      }
      return out.sort();
    },
    async read(p) {
      const { data } = await Filesystem.readFile({ ...at(p), encoding: Encoding.UTF8 });
      return typeof data === 'string' ? data : await data.text();
    },
    async write(p, content) {
      await Filesystem.writeFile({ ...at(p), data: content, encoding: Encoding.UTF8, recursive: true });
    },
    remove: (p) => Filesystem.deleteFile(at(p)),
    async exists(p) {
      try {
        await Filesystem.stat(at(p));
        return true;
      } catch {
        return false;
      }
    },
  };
}
