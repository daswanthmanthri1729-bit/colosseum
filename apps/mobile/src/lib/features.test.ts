import { describe, expect, it } from 'vitest';
import { chatStore, syncedChats, titleFor, type ChatCloud, type Files, type SavedChat } from './chats';
import { importFolder, parseRepo, planImport, runImport } from './github';
import type { Workspace } from './workspace';

describe('GitHub import', () => {
  it('accepts owner/name and GitHub links, and refuses anything else', () => {
    expect(parseRepo('vitejs/vite')).toBe('vitejs/vite');
    expect(parseRepo(' https://github.com/vitejs/vite.git/ ')).toBe('vitejs/vite');
    for (const bad of ['vite', 'https://evil.com/a/b', 'a/b/c', 'a/..', '../x']) expect(() => parseRepo(bad)).toThrow('owner/name');
  });

  const fakeGitHub = (tree: { path: string; type?: string; size?: number }[], raw: Record<string, string>) => {
    const calls: string[] = [];
    const fn = (async (url: string) => {
      calls.push(url);
      if (url === 'https://api.github.com/repos/acme/app')
        return Response.json({ full_name: 'acme/app', description: 'Demo', default_branch: 'main', license: { spdx_id: 'MIT' }, stargazers_count: 7 });
      if (url.startsWith('https://api.github.com/repos/acme/app/git/trees/main')) return Response.json({ truncated: false, tree: tree.map((t) => ({ type: 'blob', size: 10, ...t })) });
      const p = url.replace('https://raw.githubusercontent.com/acme/app/main/', '');
      return p in raw ? new Response(raw[decodeURIComponent(p)]) : new Response('', { status: 404 });
    }) as typeof fetch;
    return { fn, calls };
  };

  it('plans only safe text files and imports them into a folder named after the repo', async () => {
    const gh = fakeGitHub(
      [
        { path: 'src/main.py' },
        { path: 'README.md' },
        { path: 'docs', type: 'tree' },
        { path: 'logo.png' },
        { path: 'node_modules/x/index.js' },
        { path: 'big.txt', size: 10_000_000 },
        { path: 'weird:name.txt' },
        { path: 'data.bin2' },
      ],
      { 'src/main.py': 'print(1)\n', 'README.md': '# App\n', 'data.bin2': 'a\0b' },
    );
    const plan = await planImport('acme/app', gh.fn);
    expect(plan.files.map((f) => f.path)).toEqual(['src/main.py', 'README.md', 'data.bin2']);
    expect(plan).toMatchObject({ license: 'MIT', branch: 'main', skipped: 4, stars: 7 });
    expect(importFolder(plan)).toBe('app');

    const written: Record<string, string> = {};
    const ws = { write: async (p: string, c: string) => void (written[p] = c) } as unknown as Workspace;
    const progress: number[] = [];
    expect(await runImport(plan, ws, (n) => progress.push(n), gh.fn)).toEqual({ written: 2, skipped: 1 });
    expect(written).toEqual({ 'app/src/main.py': 'print(1)\n', 'app/README.md': '# App\n' });
    expect(progress).toEqual([1, 2, 3]);
    expect(gh.calls.filter((c) => c.includes('api.github.com'))).toHaveLength(2);
  });

  it('stops cleanly when the user presses Stop mid-download', async () => {
    const plan = { fullName: 'acme/app', branch: 'main', files: [{ path: 'a.txt', size: 1 }, { path: 'b.txt', size: 1 }] } as Parameters<typeof runImport>[0];
    const ctrl = new AbortController();
    const written: string[] = [];
    const ws = { write: async (p: string) => void written.push(p) } as unknown as Workspace;
    const fetchFn = (async (url: string) => {
      if (url.endsWith('b.txt')) {
        ctrl.abort();
        throw new DOMException('aborted', 'AbortError');
      }
      return new Response('x');
    }) as typeof fetch;
    expect(await runImport(plan, ws, undefined, fetchFn, ctrl.signal)).toEqual({ written: 1, skipped: 0 });
    expect(written).toEqual(['app/a.txt']);
  });

  it('explains a missing repository and the rate limit', async () => {
    await expect(planImport('acme/none', (async () => new Response('', { status: 404 })) as typeof fetch)).rejects.toThrow('not found');
    await expect(planImport('acme/app', (async () => new Response('', { status: 403 })) as typeof fetch)).rejects.toThrow('60 requests an hour');
  });
});

describe('saved chats', () => {
  const memoryFiles = (): Files & { data: Map<string, string> } => {
    const data = new Map<string, string>();
    return {
      data,
      list: async (dir) => [...data.keys()].filter((k) => k.startsWith(`${dir}/`)).map((k) => k.slice(dir.length + 1)),
      read: async (p) => data.get(p) ?? Promise.reject(new Error('missing')),
      write: async (p, d) => void data.set(p, d),
      remove: async (p) => void data.delete(p),
    };
  };

  it('keeps each account’s chats apart, newest first, and survives a damaged file', async () => {
    const files = memoryFiles();
    const ada = chatStore('ada@example.com', files);
    const bob = chatStore('bob@example.com', files);
    await ada.save({ id: 'a1', title: 'Old', updatedAt: 1, messages: [] });
    await ada.save({ id: 'a2', title: 'New', updatedAt: 2, messages: [{ role: 'user', content: 'hi' }] });
    await bob.save({ id: 'b1', title: 'Bob', updatedAt: 3, messages: [] });
    files.data.set([...files.data.keys()][0].replace('a1', 'broken'), '{not json');
    expect((await ada.list()).map((c) => c.id)).toEqual(['a2', 'a1']);
    expect((await bob.list()).map((c) => c.id)).toEqual(['b1']);
    expect((await ada.load('a2')).messages).toEqual([{ role: 'user', content: 'hi' }]);
    await ada.remove('a1');
    expect((await ada.list()).map((c) => c.id)).toEqual(['a2']);
    await expect(ada.load('../b1')).rejects.toThrow('Invalid chat id');
  });

  it('titles a chat by its first request', () => {
    expect(titleFor([{ role: 'system', content: 's' }, { role: 'user', content: 'Fix the login bug\nmore' }])).toBe('Fix the login bug');
    expect(titleFor([])).toBe('New chat');
    expect(titleFor([{ role: 'user', content: 'x'.repeat(80) }])).toHaveLength(58);
  });

  // Fake account copy: one per account, shared by that account's phones. `offline` makes every call fail.
  const fakeCloud = () => {
    const rows = new Map<string, SavedChat>();
    const net = { offline: false, delay: 0 };
    const go = async () => {
      if (net.delay) await new Promise((r) => setTimeout(r, net.delay));
      if (net.offline) throw new Error('offline');
    };
    const cloud: ChatCloud = {
      list: async () => (await go(), [...rows.values()].map(({ id, title, updatedAt }) => ({ id, title, updatedAt }))),
      load: async (id) => (await go(), structuredClone(rows.get(id)!)),
      save: async (c) => (await go(), void rows.set(c.id, structuredClone({ id: c.id, title: c.title, updatedAt: c.updatedAt, messages: c.messages }))),
      remove: async (id) => (await go(), void rows.delete(id)),
    };
    return { cloud, rows, net };
  };
  const chat = (id: string, updatedAt: number, text = id): SavedChat => ({ id, title: text, updatedAt, messages: [{ role: 'user', content: text }] });
  const ids = async (p: { list(): Promise<{ chats: { id: string }[] }> }) => (await p.list()).chats.map((c) => c.id);

  it('syncs chats between two phones: new, edited and deleted', async () => {
    const { cloud } = fakeCloud();
    const phoneA = syncedChats(chatStore('ada@example.com', memoryFiles()), cloud);
    const phoneB = syncedChats(chatStore('ada@example.com', memoryFiles()), cloud);
    await phoneA.save(chat('c1', 1, 'first'));
    expect(await ids(phoneB)).toEqual(['c1']);
    await phoneB.save(chat('c1', 2, 'edited on B'));
    await phoneA.list();
    expect((await phoneA.load('c1')).title).toBe('edited on B');
    await phoneA.remove('c1');
    expect(await ids(phoneB)).toEqual([]);
  });

  it('works offline and uploads later; a failed delete keeps the chat everywhere', async () => {
    const { cloud, rows, net } = fakeCloud();
    const phone = syncedChats(chatStore('ada@example.com', memoryFiles()), cloud);
    net.offline = true;
    await phone.save(chat('c1', 1)); // no error: saved on the phone
    const offline = await phone.list();
    expect(offline.chats.map((c) => c.id)).toEqual(['c1']);
    expect(offline.error).toBe('offline');
    await expect(phone.remove('c1')).rejects.toThrow('offline');
    net.offline = false;
    expect(await ids(phone)).toEqual(['c1']);
    expect(rows.has('c1')).toBe(true);
  });

  it('the newer edit wins, and an edit made offline survives a delete on another phone', async () => {
    const { cloud, rows, net } = fakeCloud();
    const phoneA = syncedChats(chatStore('ada@example.com', memoryFiles()), cloud);
    const phoneB = syncedChats(chatStore('ada@example.com', memoryFiles()), cloud);
    await phoneA.save(chat('c1', 1));
    await phoneB.list();
    net.offline = true;
    await phoneB.save(chat('c1', 5, 'offline edit'));
    net.offline = false;
    await phoneA.remove('c1');
    await phoneB.list();
    expect(rows.get('c1')?.title).toBe('offline edit');
    rows.set('c1', chat('c1', 3, 'older'));
    await phoneB.list();
    expect((await phoneB.load('c1')).title).toBe('offline edit');
    expect(rows.get('c1')?.title).toBe('offline edit');
  });

  it('a slow upload never writes an older version over a newer one on the phone', async () => {
    const { cloud, net } = fakeCloud();
    const phone = syncedChats(chatStore('ada@example.com', memoryFiles()), cloud);
    net.delay = 20;
    const first = phone.save(chat('c1', 1, 'v1'));
    await new Promise((r) => setTimeout(r, 5));
    net.delay = 0;
    await phone.save(chat('c1', 2, 'v2'));
    await first;
    expect((await phone.load('c1')).title).toBe('v2');
  });
});
