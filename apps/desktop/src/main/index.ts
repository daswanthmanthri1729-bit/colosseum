import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { app, BrowserWindow, dialog, ipcMain, safeStorage, shell, type IpcMainInvokeEvent } from 'electron';
import pty from '@lydell/node-pty';
import { freeToolModels, fetchModels, OPENROUTER_URL } from '@colosseum/core';
import { resolveInRoot, runTool } from '@colosseum/tools';
import type { Api, AppSettings, Autonomy, Channel, Events, McpServer, McpStatus, Theme } from '../shared/api';
import { accountService } from './account';
import { AgentRunner } from './agent';
import { Db } from './db';
import { detect } from './env';
import * as gitOps from './git';
import * as github from './github';
import { McpClient } from './mcp';
import { createSkill, importSkill, scanSkills } from './skills';

const BASE = process.env.COLOSSEUM_BASE_URL ?? OPENROUTER_URL;
if (process.env.COLOSSEUM_USER_DATA) app.setPath('userData', process.env.COLOSSEUM_USER_DATA);

let win: BrowserWindow | undefined;
let db: Db;
const userSkillsDir = () => path.join(app.getPath('userData'), 'skills');

function send<K extends keyof Events>(event: K, payload: Events[K]) {
  win?.webContents.send(event, payload);
}

// ---------- validation at the trust boundary ----------
const str = (v: unknown, what: string, max = 1_000_000): string => {
  if (typeof v !== 'string' || v.length > max) throw new Error(`Invalid ${what}.`);
  return v;
};
/** Only folders the user opened through a dialog or the recent list can be touched. */
const projectRoot = (v: unknown): string => {
  const root = str(v, 'project path', 4096);
  if (!db.hasProject(root)) throw new Error('That folder is not an open project.');
  return root;
};

// ---------- settings and secrets ----------
function readApiKey(): string {
  const stored = db.getSetting('apiKey');
  if (!stored) return process.env.OPENROUTER_API_KEY ?? '';
  try {
    return safeStorage.decryptString(Buffer.from(stored, 'base64'));
  } catch {
    return '';
  }
}

function settings(): AppSettings {
  const key = readApiKey();
  const backend = process.platform === 'linux' ? safeStorage.getSelectedStorageBackend() : '';
  return {
    theme: (db.getSetting('theme') as Theme) ?? 'system',
    autonomy: (db.getSetting('autonomy') as Autonomy) ?? 'supervised',
    defaultModel: db.getSetting('defaultModel') ?? '',
    onboarded: db.getSetting('onboarded') === '1',
    displayName: db.getSetting('displayName') ?? '',
    hasApiKey: Boolean(key),
    apiKeyHint: key ? `…${key.slice(-4)}` : '',
    keyProtection:
      process.platform === 'win32' ? 'Encrypted with Windows Data Protection (DPAPI)'
      : process.platform === 'darwin' ? 'Encrypted with the macOS Keychain'
      : backend === 'basic_text' ? 'Obfuscated only: no system keyring found'
      : `Encrypted with the system keyring (${backend})`,
  };
}

async function validateKey(key: string): Promise<void> {
  const res = await fetch(`${BASE}/key`, { headers: { Authorization: `Bearer ${key}` } }).catch(() => null);
  if (!res) throw new Error('Could not reach OpenRouter. Check your internet connection.');
  if (res.status === 401 || res.status === 403) throw new Error('OpenRouter rejected this key.');
  if (!res.ok) throw new Error(`OpenRouter could not check the key (HTTP ${res.status}).`);
}

// ---------- terminals ----------
const terminals = new Map<number, pty.IPty>();
let nextTerminal = 1;

// ---------- MCP ----------
const mcpClients = new Map<string, { client: McpClient; state: McpStatus['state']; error: string }>();
function mcpStatus(): McpStatus[] {
  return db.mcpServers().map((s) => {
    const c = mcpClients.get(s.id);
    return { ...s, state: c?.state ?? 'stopped', error: c?.error ?? '', tools: c?.state === 'connected' ? c.client.tools.map((t) => ({ name: t.name, description: t.description })) : [] };
  });
}
async function mcpConnect(server: McpServer) {
  mcpClients.get(server.id)?.client.close();
  const entry = { state: 'connecting' as McpStatus['state'], error: '', client: undefined as unknown as McpClient };
  entry.client = new McpClient(server, (error) => {
    entry.state = 'error';
    entry.error = error;
    send('mcp:changed', mcpStatus());
  });
  mcpClients.set(server.id, entry);
  send('mcp:changed', mcpStatus());
  try {
    await entry.client.connect();
    entry.state = 'connected';
  } catch (e) {
    entry.state = 'error';
    entry.error = (e as Error).message;
  }
  send('mcp:changed', mcpStatus());
}

const skillsFor = (root?: string) =>
  scanSkills(
    [
      { dir: userSkillsDir(), source: 'user' },
      ...(root ? [{ dir: path.join(root, '.colosseum', 'skills'), source: 'project' as const }, { dir: path.join(root, '.claude', 'skills'), source: 'project' as const }] : []),
    ],
    (name) => db.skillEnabled(name),
  );

let runner: AgentRunner;
let account: ReturnType<typeof accountService>;

async function pickFolder(title: string): Promise<string | null> {
  // Automated tests answer the folder dialog through this variable; it cannot be set from the UI.
  if (process.env.COLOSSEUM_TEST_PICK_FOLDER) return process.env.COLOSSEUM_TEST_PICK_FOLDER;
  const r = await dialog.showOpenDialog(win!, { title, properties: ['openDirectory', 'createDirectory'] });
  return r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
}

async function openProject(dir: string) {
  const info = await stat(dir).catch(() => null);
  if (!info?.isDirectory()) throw new Error('That folder does not exist.');
  return db.touchProject(dir, path.basename(dir) || dir);
}

// ---------- IPC handlers ----------
const handlers: { [K in Channel]: (...args: unknown[]) => ReturnType<Api[K]> | Promise<ReturnType<Api[K]>> } = {
  'settings:get': () => settings(),
  'settings:set': (patch) => {
    const p = (patch ?? {}) as Record<string, unknown>;
    if (p.theme !== undefined) db.setSetting('theme', ['system', 'dark', 'light'].includes(p.theme as string) ? (p.theme as string) : 'system');
    if (p.autonomy !== undefined) db.setSetting('autonomy', ['supervised', 'semi', 'autonomous'].includes(p.autonomy as string) ? (p.autonomy as string) : 'supervised');
    if (p.defaultModel !== undefined) db.setSetting('defaultModel', str(p.defaultModel, 'model', 200));
    if (p.displayName !== undefined) db.setSetting('displayName', str(p.displayName, 'name', 100));
    if (p.onboarded !== undefined) db.setSetting('onboarded', p.onboarded ? '1' : '0');
    return settings();
  },
  'settings:setApiKey': async (key) => {
    const k = str(key, 'API key', 500).trim();
    if (!k) throw new Error('Enter a key.');
    await validateKey(k);
    db.setSetting('apiKey', safeStorage.encryptString(k).toString('base64'));
    return settings();
  },
  'settings:clearApiKey': () => (db.setSetting('apiKey', undefined), settings()),
  'env:detect': () => detect(),
  'models:free': async (force) => {
    if (force) await fetchModels(BASE, 0);
    return { models: await freeToolModels(BASE), checkedAt: Date.now() };
  },
  'projects:recent': () => db.projects(),
  'projects:open': async (p) => {
    // A path from the UI may only reopen a recent project; new folders must come from the system folder picker.
    const dir = p === undefined ? await pickFolder('Open project') : projectRoot(p);
    return dir ? openProject(dir) : null;
  },
  'projects:create': async (name) => {
    const n = str(name, 'project name', 100).trim();
    if (!/^[\w.-][\w .-]*$/.test(n)) throw new Error('Use letters, digits, spaces, dots, dashes or underscores.');
    const parent = await pickFolder('Choose where to create the project');
    if (!parent) return null;
    const dir = path.join(parent, n);
    if (await stat(dir).then(() => true, () => false)) throw new Error(`${dir} already exists.`);
    await mkdir(dir);
    await writeFile(path.join(dir, 'COLOSSEUM.md'), `# ${n}\n\nProject notes for COLOSSEUM: describe the stack, conventions and how to run tests.\n`);
    await gitOps.git(dir, ['init']).catch(() => {});
    return openProject(dir);
  },
  'projects:remove': (p) => db.removeProject(str(p, 'path', 4096)),
  'files:list': async (root) => {
    const r = await runTool({ id: 'ui', type: 'function', function: { name: 'Glob', arguments: JSON.stringify({ pattern: '**' }) } }, { root: projectRoot(root), ask: async () => ({ allow: false }) });
    return r === 'No files found.' ? [] : r.split('\n').filter((l) => !l.startsWith('['));
  },
  'files:read': async (root, p) => {
    const file = await resolveInRoot(projectRoot(root), p);
    const buf = await readFile(file);
    if (buf.subarray(0, 8000).includes(0)) throw new Error('Binary file: not shown.');
    if (buf.length > 5_000_000) throw new Error('File is larger than 5 MB: not opened.');
    return buf.toString('utf8');
  },
  'files:write': async (root, p, content) => {
    const file = await resolveInRoot(projectRoot(root), p);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, str(content, 'content', 20_000_000), 'utf8');
  },
  'files:search': async (root, pattern, ci) => {
    const r = await runTool(
      { id: 'ui', type: 'function', function: { name: 'Grep', arguments: JSON.stringify({ pattern: str(pattern, 'pattern', 500), case_insensitive: ci === true }) } },
      { root: projectRoot(root), ask: async () => ({ allow: false }) },
    );
    if (r.startsWith('Error')) throw new Error(r.slice(7));
    return r.split('\n').flatMap((l) => {
      const m = /^(.+?):(\d+): (.*)$/.exec(l);
      return m ? [{ path: m[1], line: Number(m[2]), text: m[3] }] : [];
    });
  },
  'agent:start': (args) => {
    const a = (args ?? {}) as Record<string, unknown>;
    const agent = db.agents().find((x) => x.id === a.agentId);
    if (!agent) throw new Error('Unknown agent.');
    return runner.start(projectRoot(a.root), str(a.text, 'message', 200_000), agent, a.conversationId === undefined ? undefined : Number(a.conversationId));
  },
  'agent:approve': (id, answer) => {
    const a = (answer ?? {}) as Record<string, unknown>;
    runner.answer(str(id, 'request', 20), { allow: a.allow === true, always: a.always === true, feedback: typeof a.feedback === 'string' ? a.feedback.slice(0, 5000) : undefined });
  },
  'agent:stop': (id) => runner.stop(Number(id)),
  'agent:running': () => runner.running(),
  'conversations:list': (root) => db.conversations(root === undefined ? undefined : str(root, 'path', 4096)),
  'conversations:get': (id) => {
    const summary = db.conversation(Number(id));
    if (!summary) throw new Error('Conversation not found.');
    return { summary, messages: db.messages(summary.id) };
  },
  'conversations:delete': (id) => account.remove(Number(id)),
  'conversations:adopt': (id, root) => db.adoptConversation(Number(id), projectRoot(root)),
  'account:get': () => account.user(),
  'account:signUp': (name, email, password) => account.signUp(str(name, 'name', 100), str(email, 'email', 320), str(password, 'password', 200)),
  'account:logIn': (email, password) => account.logIn(str(email, 'email', 320), str(password, 'password', 200)),
  'account:logOut': () => account.logOut(),
  'account:requestReset': (email) => account.requestReset(str(email, 'email', 320)),
  'account:reset': (email, code, password) => account.reset(str(email, 'email', 320), str(code, 'code', 20), str(password, 'password', 200)),
  'chats:sync': () => account.sync(),
  'agents:list': () => db.agents(),
  'agents:save': (agent) => {
    const a = (agent ?? {}) as Record<string, unknown>;
    const id = str(a.id, 'agent id', 64);
    if (!/^[a-z0-9-]+$/.test(id)) throw new Error('Agent id must be lowercase letters, digits and hyphens.');
    const tools = Array.isArray(a.tools) ? a.tools.filter((t): t is string => typeof t === 'string') : [];
    db.saveAgent({ id, name: str(a.name, 'name', 80).trim() || id, description: str(a.description, 'description', 500), prompt: str(a.prompt, 'instructions', 20_000), model: str(a.model, 'model', 200), tools, builtin: false });
    return db.agents();
  },
  'agents:delete': (id) => (db.deleteAgent(str(id, 'agent id', 64)), db.agents()),
  'terminal:create': (root) => {
    const cwd = projectRoot(root);
    const file = process.platform === 'win32' ? 'powershell.exe' : process.env.SHELL || '/bin/bash';
    const term = pty.spawn(file, [], { name: 'xterm-256color', cols: 80, rows: 24, cwd, env: process.env as Record<string, string> });
    const id = nextTerminal++;
    terminals.set(id, term);
    term.onData((data) => send('terminal:data', { id, data }));
    term.onExit(({ exitCode }) => {
      terminals.delete(id);
      send('terminal:exit', { id, code: exitCode });
    });
    return id;
  },
  'terminal:write': (id, data) => terminals.get(Number(id))?.write(str(data, 'input', 100_000)),
  'terminal:resize': (id, cols, rows) => {
    const c = Math.max(2, Math.min(500, Number(cols) || 80));
    const r = Math.max(2, Math.min(300, Number(rows) || 24));
    terminals.get(Number(id))?.resize(c, r);
  },
  'terminal:kill': (id) => terminals.get(Number(id))?.kill(),
  'git:status': (root) => gitOps.status(projectRoot(root)),
  'git:fileDiff': async (root, p) => {
    const r = projectRoot(root);
    await resolveInRoot(r, p);
    return gitOps.fileDiff(r, str(p, 'path', 4096));
  },
  'git:commit': (root, message) => gitOps.commitAll(projectRoot(root), str(message, 'message', 20_000)),
  'git:log': (root) => gitOps.log(projectRoot(root)),
  'git:branches': (root) => gitOps.branches(projectRoot(root)),
  'git:checkout': (root, branch, create) => gitOps.checkout(projectRoot(root), str(branch, 'branch', 200), create === true),
  'git:init': async (root) => (await gitOps.git(projectRoot(root), ['init'])).trim(),
  'skills:list': (root) => skillsFor(root === undefined ? undefined : projectRoot(root)),
  'skills:read': async (dir) => {
    const d = str(dir, 'skill folder', 4096);
    const known = [await skillsFor(), ...(await Promise.all(db.projects().map((p) => skillsFor(p.path))))].flat();
    if (!known.some((s) => s.dir === d)) throw new Error('Unknown skill.');
    return readFile(path.join(d, 'SKILL.md'), 'utf8');
  },
  'skills:setEnabled': async (name, enabled) => (db.setSkillEnabled(str(name, 'skill', 100), enabled === true), skillsFor()),
  'skills:import': async () => {
    const dir = await pickFolder('Choose a skill folder (it must contain SKILL.md)');
    return dir ? importSkill(dir, userSkillsDir()) : { errors: [] };
  },
  'skills:create': async (s) => {
    const v = (s ?? {}) as Record<string, unknown>;
    const errors = await createSkill(userSkillsDir(), { name: str(v.name, 'name', 64), description: str(v.description, 'description', 1024), body: str(v.body, 'instructions', 100_000) });
    if (errors.length) throw new Error(errors.join(' '));
    return skillsFor();
  },
  'mcp:list': () => mcpStatus(),
  'mcp:save': (server) => {
    const s = (server ?? {}) as Record<string, unknown>;
    const id = str(s.id, 'id', 64);
    if (!/^[a-z0-9-]+$/.test(id)) throw new Error('Server id must be lowercase letters, digits and hyphens.');
    const args = Array.isArray(s.args) ? s.args.map((a) => str(a, 'argument', 2000)) : [];
    const env = Object.fromEntries(Object.entries((s.env ?? {}) as Record<string, unknown>).map(([k, v]) => [str(k, 'variable', 200), str(v, 'value', 5000)]));
    db.saveMcpServer({ id, name: str(s.name, 'name', 80).trim() || id, command: str(s.command, 'command', 1000).trim(), args, env, enabled: s.enabled !== false });
    return mcpStatus();
  },
  'mcp:delete': (id) => {
    mcpClients.get(str(id, 'id', 64))?.client.close();
    mcpClients.delete(id as string);
    db.deleteMcpServer(id as string);
    return mcpStatus();
  },
  'mcp:connect': async (id) => {
    const s = db.mcpServers().find((x) => x.id === id);
    if (!s) throw new Error('Unknown server.');
    await mcpConnect(s);
    return mcpStatus();
  },
  'mcp:disconnect': (id) => {
    mcpClients.get(str(id, 'id', 64))?.client.close();
    mcpClients.delete(id as string);
    return mcpStatus();
  },
  'github:search': (q) => github.search(str(q, 'query', 256)),
  'github:repo': (name) => github.repo(str(name, 'repository', 200)),
  'github:clone': async (name) => {
    const full = str(name, 'repository', 200);
    if (!github.isRepoName(full)) throw new Error('Invalid repository name.');
    const parent = await pickFolder(`Choose where to clone ${full}`);
    if (!parent) return null;
    const dir = path.join(parent, full.split('/')[1]);
    if (await stat(dir).then(() => true, () => false)) throw new Error(`${dir} already exists.`);
    // --no-recurse-submodules and no hooks run on clone; the code is not executed.
    await gitOps.git(parent, ['clone', '--depth', '50', `https://github.com/${full}.git`, dir]);
    return openProject(dir);
  },
  'shell:openExternal': async (url) => {
    const u = new URL(str(url, 'link', 2000));
    if (u.protocol !== 'https:') throw new Error('Only https links can be opened.');
    await shell.openExternal(u.toString());
  },
  'shell:reveal': async (root, p) => shell.showItemInFolder(await resolveInRoot(projectRoot(root), p)),
  'window:setTheme': (dark) => {
    if (process.platform !== 'darwin') win?.setTitleBarOverlay?.(dark ? { color: '#16181d', symbolColor: '#e8eaee' } : { color: '#ffffff', symbolColor: '#16181d' });
  },
};

const rendererUrl = () => process.env.ELECTRON_RENDERER_URL;
function trusted(e: IpcMainInvokeEvent): boolean {
  const url = e.senderFrame?.url ?? '';
  const dev = rendererUrl();
  return e.sender === win?.webContents && (dev ? url.startsWith(dev) : url.startsWith('file://'));
}

function registerIpc() {
  for (const [channel, fn] of Object.entries(handlers)) {
    ipcMain.handle(channel, async (e, ...args) => {
      if (!trusted(e)) throw new Error('Blocked: request from an untrusted page.');
      return fn(...args);
    });
  }
}

function createWindow() {
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 1100, minHeight: 680, show: false, backgroundColor: '#0e0f12', title: 'COLOSSEUM',
    titleBarStyle: 'hidden',
    ...(process.platform !== 'darwin' ? { titleBarOverlay: { color: '#16181d', symbolColor: '#e8eaee', height: 40 } } : { trafficLightPosition: { x: 14, y: 12 } }),
    webPreferences: { preload: path.join(import.meta.dirname, '../preload/index.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true, spellcheck: false },
  });
  win.once('ready-to-show', () => win?.show());
  // The window never navigates away and never opens other windows; https links go to the browser.
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url);
    return { action: 'deny' };
  });
  if (rendererUrl()) void win.loadURL(rendererUrl()!);
  else void win.loadFile(path.join(import.meta.dirname, '../renderer/index.html'));
}

app.whenReady().then(async () => {
  // shortcut: Linux without a keyring (gnome-keyring/KWallet) can only obfuscate the key; Settings says so. Install a keyring for real encryption.
  if (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text') safeStorage.setUsePlainTextEncryption(true);
  await mkdir(app.getPath('userData'), { recursive: true });
  db = new Db(path.join(app.getPath('userData'), 'colosseum.db'));
  account = accountService(db);
  await account.init();
  runner = new AgentRunner({
    db, base: BASE,
    apiKey: readApiKey,
    defaultModel: () => db.getSetting('defaultModel') ?? '',
    autonomy: () => (db.getSetting('autonomy') as Autonomy) ?? 'supervised',
    skills: (root) => skillsFor(root),
    mcp: () => db.mcpServers().flatMap((s) => {
      const c = mcpClients.get(s.id);
      return c?.state === 'connected' ? [{ server: s.id, client: c.client }] : [];
    }),
    emit: (e) => {
      send('agent:event', e);
      if (e.type === 'done') account.syncSoon();
    },
  });
  registerIpc();
  createWindow();
  for (const s of db.mcpServers()) if (s.enabled) void mcpConnect(s);
});

app.on('window-all-closed', () => {
  for (const t of terminals.values()) t.kill();
  for (const c of mcpClients.values()) c.client.close();
  db?.close();
  app.quit();
});
