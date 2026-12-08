import { spawn } from 'node:child_process';
import { mkdir, readdir, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { applyEdit, parseArgs, type ToolCall } from '@colosseum/core';

export type PermissionRequest =
  | { kind: 'edit'; path: string; before: string | null; after: string }
  | { kind: 'command'; command: string }
  | { kind: 'read-sensitive'; path: string };

export type Decision = { allow: true } | { allow: false; feedback?: string };

export interface ToolContext {
  root: string;
  ask: (req: PermissionRequest) => Promise<Decision>;
  signal?: AbortSignal;
}

const str = (description: string) => ({ type: 'string', description });
const num = (description: string) => ({ type: 'number', description });
const bool = (description: string) => ({ type: 'boolean', description });
function tool(name: string, description: string, properties: Record<string, unknown>, required: string[]) {
  return { type: 'function', function: { name, description, parameters: { type: 'object', properties, required } } };
}

export const TOOLS = [
  tool('Read', 'Read a text file. Output has line numbers. Use offset/limit for large files.', {
    file_path: str('Path relative to the project root'),
    offset: num('First line to read, starting at 1'),
    limit: num('Number of lines to read (default 2000)'),
  }, ['file_path']),
  tool('Write', 'Create a file or replace its whole content. Prefer Edit for changes to existing files.', {
    file_path: str('Path relative to the project root'),
    content: str('Full file content'),
  }, ['file_path', 'content']),
  tool('Edit', 'Replace old_string with new_string in a file. old_string must match exactly, including indentation, and be unique unless replace_all is true.', {
    file_path: str('Path relative to the project root'),
    old_string: str('Exact text to replace'),
    new_string: str('Replacement text'),
    replace_all: bool('Replace every occurrence'),
  }, ['file_path', 'old_string', 'new_string']),
  tool('Bash', 'Run a shell command in the project root and return its output and exit code. Each call starts a fresh shell.', {
    command: str('The command to run'),
    timeout: num('Timeout in milliseconds (default 120000, max 600000)'),
  }, ['command']),
  tool('Glob', 'Find files by glob pattern, e.g. "src/**/*.ts" or "**/*.{js,jsx}".', {
    pattern: str('Glob pattern relative to the project root'),
  }, ['pattern']),
  tool('Grep', 'Search file contents with a JavaScript regular expression. Returns path:line: text.', {
    pattern: str('Regular expression'),
    path: str('Directory or file to search, relative to the project root (default: whole project)'),
    glob: str('Only search files matching this glob, e.g. "**/*.py"'),
    case_insensitive: bool('Ignore case'),
  }, ['pattern']),
];

/** Resolves a model-supplied path and refuses anything outside the project root, including via symlinks. */
export async function resolveInRoot(root: string, p: unknown): Promise<string> {
  if (typeof p !== 'string' || !p.trim() || p.includes('\0')) throw new Error('A file path is required.');
  const abs = path.resolve(root, p);
  const inside = (r: string, a: string) => {
    const rel = path.relative(r, a);
    return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
  };
  if (!inside(root, abs)) throw new Error(`"${p}" is outside the project. Only files under ${root} can be used.`);
  // Check the deepest existing ancestor, so a symlinked folder cannot point outside the project.
  let probe = abs;
  for (;;) {
    try {
      if (!inside(await realpath(root), await realpath(probe))) throw new Error(`"${p}" resolves outside the project through a link.`);
      return abs;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
      const parent = path.dirname(probe);
      if (parent === probe) return abs;
      probe = parent;
    }
  }
}

const SENSITIVE = /^(\.env(\..*)?|.*\.(pem|key|p12|pfx)|id_(rsa|dsa|ecdsa|ed25519)|\.npmrc|\.netrc|credentials(\.json)?)$/i;
export const isSensitive = (file: string) => SENSITIVE.test(path.basename(file));

// shortcut: skips these folders instead of reading .gitignore; read .gitignore if users hit misses.
const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', 'out', '.next', 'target', '.venv', 'venv', '__pycache__', '.gradle', '.idea']);

async function* walk(dir: string): AsyncGenerator<string> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) yield* walk(full);
    } else if (e.isFile()) yield full;
  }
}

/** Glob to RegExp: supports **, *, ?, and {a,b}. Matches against forward-slash relative paths. */
export function globToRegExp(glob: string): RegExp {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') {
      const slash = glob[i + 2] === '/';
      re += slash ? '(?:.*/)?' : '.*';
      i += slash ? 2 : 1;
    } else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else if (c === '{') {
      const end = glob.indexOf('}', i);
      if (end === -1) re += '\\{';
      else {
        re += `(?:${glob.slice(i + 1, end).split(',').map((s) => s.replace(/[.+^$()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*')).join('|')})`;
        i = end;
      }
    } else re += c.replace(/[.+^$()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}

const rel = (root: string, f: string) => path.relative(root, f).split(path.sep).join('/');
const MAX_OUTPUT = 30_000;

export async function runTool(call: ToolCall, ctx: ToolContext): Promise<string> {
  const args = parseArgs(call);
  if (typeof args === 'string') return args;
  try {
    switch (call.function.name) {
      case 'Read':
        return await read(ctx, args);
      case 'Write': {
        const file = await resolveInRoot(ctx.root, args.file_path);
        if (typeof args.content !== 'string') return 'Error: content must be a string.';
        const before = await readFile(file, 'utf8').catch(() => null);
        return await applyChange(ctx, file, before, args.content);
      }
      case 'Edit': {
        const file = await resolveInRoot(ctx.root, args.file_path);
        const before = await readFile(file, 'utf8');
        let [oldS, newS] = [String(args.old_string ?? ''), String(args.new_string ?? '')];
        if (before.includes('\r\n')) [oldS, newS] = [oldS.replace(/\r?\n/g, '\r\n'), newS.replace(/\r?\n/g, '\r\n')]; // models write \n
        return await applyChange(ctx, file, before, applyEdit(before, oldS, newS, args.replace_all === true));
      }
      case 'Bash':
        return await bash(ctx, args);
      case 'Glob': {
        if (typeof args.pattern !== 'string') return 'Error: pattern is required.';
        const re = globToRegExp(args.pattern.replace(/^\.\//, ''));
        const out: string[] = [];
        for await (const f of walk(ctx.root)) if (re.test(rel(ctx.root, f))) out.push(rel(ctx.root, f));
        out.sort();
        return out.length ? out.slice(0, 500).join('\n') + (out.length > 500 ? `\n[${out.length - 500} more]` : '') : 'No files found.';
      }
      case 'Grep':
        return await grep(ctx, args);
      default:
        return `Error: unknown tool "${call.function.name}".`;
    }
  } catch (e) {
    const err = e as NodeJS.ErrnoException;
    return `Error: ${err.code === 'ENOENT' ? 'file does not exist.' : err.message}`;
  }
}

async function read(ctx: ToolContext, args: Record<string, unknown>): Promise<string> {
  const file = await resolveInRoot(ctx.root, args.file_path);
  if ((await stat(file)).isDirectory()) return 'Error: that is a directory. Use Glob to list files.';
  if (isSensitive(file)) {
    const d = await ctx.ask({ kind: 'read-sensitive', path: rel(ctx.root, file) });
    if (!d.allow) return denied(d, `read ${rel(ctx.root, file)}`);
  }
  const buf = await readFile(file);
  if (buf.subarray(0, 8000).includes(0)) return 'Error: binary file; not shown.';
  const lines = buf.toString('utf8').split(/\r?\n/);
  if (lines.length > 1 && lines.at(-1) === '') lines.pop(); // trailing newline is not a line
  const start = Math.max(1, Number(args.offset) || 1);
  const limit = Math.max(1, Number(args.limit) || 2000);
  const slice = lines.slice(start - 1, start - 1 + limit);
  const body = slice.map((l, i) => `${String(start + i).padStart(6)}\t${l.length > 2000 ? `${l.slice(0, 2000)}…` : l}`).join('\n');
  const rest = lines.length - (start - 1 + slice.length);
  return (body || '(empty file)') + (rest > 0 ? `\n[${rest} more lines; use offset ${start + slice.length}]` : '');
}

async function applyChange(ctx: ToolContext, file: string, before: string | null, after: string): Promise<string> {
  const name = rel(ctx.root, file);
  if (before === after) return `No change: ${name} already has that content.`;
  const d = await ctx.ask({ kind: 'edit', path: name, before, after });
  if (!d.allow) return denied(d, `change ${name}`);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, after, 'utf8');
  return before === null ? `Created ${name}.` : `Updated ${name}.`;
}

function denied(d: { feedback?: string }, what: string) {
  return `The user did not allow you to ${what}.${d.feedback ? ` They said: ${d.feedback}` : ' Ask them how to proceed.'}`;
}

export function shellFor(platform = process.platform): { file: string; args: (cmd: string) => string[]; name: string } {
  return platform === 'win32'
    ? {
        file: 'powershell.exe',
        // -Command turns every failure into exit code 1; re-raise the real code of a failed program.
        args: (c) => ['-NoProfile', '-NonInteractive', '-Command', `${c}\n$__ok = $?; if (-not $__ok) { if ($LASTEXITCODE) { exit $LASTEXITCODE } else { exit 1 } }`],
        name: 'PowerShell',
      }
    : { file: '/bin/bash', args: (c) => ['-c', c], name: 'bash' };
}

async function bash(ctx: ToolContext, args: Record<string, unknown>): Promise<string> {
  const command = typeof args.command === 'string' ? args.command.trim() : '';
  if (!command) return 'Error: command is required.';
  const d = await ctx.ask({ kind: 'command', command });
  if (!d.allow) return denied(d, `run \`${command}\``);
  const timeout = Math.min(Math.max(Number(args.timeout) || 120_000, 1000), 600_000);
  const sh = shellFor();
  return new Promise((resolve) => {
    const child = spawn(sh.file, sh.args(command), { cwd: ctx.root, detached: process.platform !== 'win32', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let why = '';
    const add = (b: Buffer) => {
      out += b.toString();
      if (out.length > MAX_OUTPUT * 2) out = out.slice(-MAX_OUTPUT); // keep the end; errors are usually last
    };
    child.stdout.on('data', add);
    child.stderr.on('data', add);
    const kill = (reason: string) => {
      why = reason;
      if (!child.pid) return;
      // Kill the whole process tree so dev servers and watchers do not linger.
      if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
      else {
        try {
          process.kill(-child.pid, 'SIGKILL');
        } catch {
          /* already exited */
        }
      }
    };
    const timer = setTimeout(() => kill(`Timed out after ${timeout} ms.`), timeout);
    const onAbort = () => kill('Stopped by the user.');
    ctx.signal?.addEventListener('abort', onAbort, { once: true });
    const finish = (code: number | null, err?: Error) => {
      clearTimeout(timer);
      ctx.signal?.removeEventListener('abort', onAbort);
      const text = out.length > MAX_OUTPUT ? `[output truncated]\n${out.slice(-MAX_OUTPUT)}` : out;
      resolve(`${err ? `Error: ${err.message}\n` : ''}${why ? `${why}\n` : ''}Exit code: ${code ?? 'killed'}\n${text.trimEnd() || '(no output)'}`);
    };
    child.on('error', (e) => finish(null, e));
    child.on('close', (code) => finish(code));
  });
}

async function grep(ctx: ToolContext, args: Record<string, unknown>): Promise<string> {
  if (typeof args.pattern !== 'string') return 'Error: pattern is required.';
  let re: RegExp;
  try {
    re = new RegExp(args.pattern, args.case_insensitive ? 'i' : '');
  } catch (e) {
    return `Error: invalid regular expression: ${(e as Error).message}`;
  }
  const base = await resolveInRoot(ctx.root, typeof args.path === 'string' && args.path ? args.path : '.');
  const only = typeof args.glob === 'string' && args.glob ? globToRegExp(args.glob) : null;
  const files = (await stat(base)).isDirectory() ? walk(base) : (async function* () { yield base; })();
  const out: string[] = [];
  for await (const f of files) {
    const name = rel(ctx.root, f);
    if ((only && !only.test(name)) || isSensitive(f)) continue;
    const info = await stat(f);
    if (info.size > 2_000_000) continue;
    const buf = await readFile(f);
    if (buf.subarray(0, 8000).includes(0)) continue;
    const lines = buf.toString('utf8').split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      if (re.test(lines[i])) out.push(`${name}:${i + 1}: ${lines[i].slice(0, 300)}`);
      if (out.length >= 200) return `${out.join('\n')}\n[stopped at 200 matches; narrow the search]`;
    }
  }
  return out.length ? out.join('\n') : 'No matches.';
}

export interface SessionPermissions {
  acceptEdits: boolean;
  allowedCommands: Set<string>;
  /** Autonomous mode: run commands without asking, except ones that look destructive or outward-facing. */
  autoCommands?: boolean;
}

// shortcut: pattern list, not a parser; it catches common destructive forms. Extend it as new cases show up.
const DANGEROUS = [
  /\brm\s+(-\w*[rf]\w*\s+)+/i, /\bRemove-Item\b.*-(Recurse|Force)/i, /\b(rd|rmdir)\s+\/s/i, /\bdel\s+\/[sfq]/i,
  /\bgit\s+push\b.*(--force|-f\b|--delete|--mirror)/i, /\bgit\s+(reset\s+--hard|clean\s+-\w*f|checkout\s+--\s|branch\s+-D)/i,
  /\b(npm|pnpm|yarn|cargo|twine|gh)\s+(publish|release)\b/i, /\b(shutdown|reboot|format|mkfs|diskpart)\b/i,
  /\b(curl|wget|iwr|Invoke-WebRequest)\b.*\|\s*(sh|bash|iex|Invoke-Expression|pwsh|powershell)\b/i,
  /\bsudo\b/, /\b(kubectl|terraform|vercel|netlify|firebase)\b.*\b(delete|destroy|deploy|apply)\b/i, /\bdrop\s+(table|database)\b/i,
];
export const isDangerousCommand = (cmd: string) => DANGEROUS.some((re) => re.test(cmd));

/** Returns a decision without asking when the session already allows it, otherwise undefined. */
export function autoDecision(req: PermissionRequest, s: SessionPermissions): Decision | undefined {
  if (req.kind === 'edit' && s.acceptEdits) return { allow: true };
  if (req.kind === 'command' && s.allowedCommands.has(req.command)) return { allow: true };
  if (req.kind === 'command' && s.autoCommands && !isDangerousCommand(req.command)) return { allow: true };
  return undefined;
}
