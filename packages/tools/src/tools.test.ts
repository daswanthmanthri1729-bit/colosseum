import { mkdtemp, mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import type { ToolCall } from '@colosseum/core';
import { autoDecision, globToRegExp, isDangerousCommand, resolveInRoot, runTool, type Decision, type PermissionRequest } from './tools';

let root: string;
let asked: PermissionRequest[];
let answer: Decision;
const ctx = () => ({ root, ask: async (r: PermissionRequest) => (asked.push(r), answer) });
const call = (name: string, args: object): ToolCall => ({ id: 'x', type: 'function', function: { name, arguments: JSON.stringify(args) } });
const run = (name: string, args: object) => runTool(call(name, args), ctx());

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'colosseum-'));
  asked = [];
  answer = { allow: true };
});

describe('workspace boundary', () => {
  it('rejects paths outside the project', async () => {
    await expect(resolveInRoot(root, '../x')).rejects.toThrow(/outside the project/);
    await expect(resolveInRoot(root, path.resolve(root, '..', 'y'))).rejects.toThrow(/outside the project/);
    await expect(resolveInRoot(root, 'a/b.txt')).resolves.toBe(path.join(root, 'a', 'b.txt'));
    expect(await run('Write', { file_path: '../evil.txt', content: 'x' })).toMatch(/^Error: .*outside the project/);
    expect(asked).toEqual([]);
  });

  it.skipIf(process.platform === 'win32')('rejects a symlink that points outside', async () => {
    const outside = await mkdtemp(path.join(os.tmpdir(), 'outside-'));
    await symlink(outside, path.join(root, 'link'));
    expect(await run('Write', { file_path: 'link/new.txt', content: 'x' })).toMatch(/through a link/);
  });
});

describe('Read', () => {
  it('numbers lines and pages with offset/limit', async () => {
    await writeFile(path.join(root, 'a.txt'), 'one\ntwo\nthree\nfour');
    expect(await run('Read', { file_path: 'a.txt', offset: 2, limit: 2 })).toBe('     2\ttwo\n     3\tthree\n[1 more lines; use offset 4]');
  });

  it('asks before reading files that look like secrets', async () => {
    await writeFile(path.join(root, '.env'), 'TOKEN=abc');
    answer = { allow: false };
    expect(await run('Read', { file_path: '.env' })).toMatch(/did not allow/);
    expect(asked).toEqual([{ kind: 'read-sensitive', path: '.env' }]);
  });
});

describe('Edit and Write', () => {
  it('keeps Windows line endings when the model sends \\n', async () => {
    await writeFile(path.join(root, 'w.txt'), 'a\r\nb\r\nc\r\n');
    expect(await run('Edit', { file_path: 'w.txt', old_string: 'a\nb', new_string: 'A\nB' })).toBe('Updated w.txt.');
    expect(await readFile(path.join(root, 'w.txt'), 'utf8')).toBe('A\r\nB\r\nc\r\n');
  });

  it('leaves the file alone and passes feedback on when declined', async () => {
    await writeFile(path.join(root, 'f.py'), 'x = 1\n');
    answer = { allow: false, feedback: 'use y instead' };
    expect(await run('Edit', { file_path: 'f.py', old_string: 'x', new_string: 'z' })).toBe('The user did not allow you to change f.py. They said: use y instead');
    expect(await readFile(path.join(root, 'f.py'), 'utf8')).toBe('x = 1\n');
  });

  it('creates folders for new files after approval', async () => {
    expect(await run('Write', { file_path: 'src/deep/new.ts', content: 'export {};\n' })).toBe('Created src/deep/new.ts.');
    expect(asked[0]).toMatchObject({ kind: 'edit', path: 'src/deep/new.ts', before: null });
  });
});

describe('Bash', () => {
  it('runs in the project root and reports the exit code', async () => {
    const r = await run('Bash', { command: "node -e 'console.log(process.cwd());process.exit(3)'" });
    expect(r).toBe(`Exit code: 3\n${await import('node:fs/promises').then((f) => f.realpath(root))}`);
    expect(asked).toEqual([{ kind: 'command', command: "node -e 'console.log(process.cwd());process.exit(3)'" }]);
  });

  it('reports the last command\'s result, like bash', async () => {
    expect(await run('Bash', { command: "node -e 'process.exit(2)'; node -e 'console.log(1)'" })).toBe('Exit code: 0\n1');
  });

  it('kills commands that run past the timeout', async () => {
    const started = Date.now();
    const r = await run('Bash', { command: "node -e 'setTimeout(()=>{},60000)'", timeout: 1000 });
    expect(r).toMatch(/^Timed out after 1000 ms\./);
    expect(Date.now() - started).toBeLessThan(10_000);
  });

  it('does not run declined commands', async () => {
    answer = { allow: false };
    expect(await run('Bash', { command: "node -e 'require(\"fs\").writeFileSync(\"ran\",\"\")'" })).toMatch(/did not allow/);
    await expect(readFile(path.join(root, 'ran'))).rejects.toThrow();
  });
});

describe('Glob and Grep', () => {
  beforeEach(async () => {
    await mkdir(path.join(root, 'src', 'lib'), { recursive: true });
    await mkdir(path.join(root, 'node_modules', 'pkg'), { recursive: true });
    await writeFile(path.join(root, 'src', 'a.ts'), 'const answer = 42;\n');
    await writeFile(path.join(root, 'src', 'lib', 'b.tsx'), 'export const Answer = () => null;\n');
    await writeFile(path.join(root, 'node_modules', 'pkg', 'c.ts'), 'answer\n');
    await writeFile(path.join(root, '.env'), 'answer=secret\n');
  });

  it('finds files and skips dependency folders', async () => {
    expect(await run('Glob', { pattern: 'src/**/*.{ts,tsx}' })).toBe('src/a.ts\nsrc/lib/b.tsx');
    expect(await run('Glob', { pattern: '**/*.ts' })).toBe('src/a.ts');
  });

  it('searches contents and never shows secret files', async () => {
    expect(await run('Grep', { pattern: 'answer', case_insensitive: true })).toBe('src/a.ts:1: const answer = 42;\nsrc/lib/b.tsx:1: export const Answer = () => null;');
    expect(await run('Grep', { pattern: 'answer', glob: '**/*.tsx' })).toBe('No matches.');
  });

  it('globToRegExp handles the common forms', () => {
    expect(globToRegExp('*.md').test('README.md')).toBe(true);
    expect(globToRegExp('*.md').test('docs/a.md')).toBe(false);
    expect(globToRegExp('**/*.md').test('docs/a.md')).toBe(true);
    expect(globToRegExp('a?.js').test('ab.js')).toBe(true);
  });
});

describe('session permissions', () => {
  it('auto-allows only what the user granted', () => {
    const s = { acceptEdits: false, allowedCommands: new Set(['npm test']) };
    expect(autoDecision({ kind: 'command', command: 'npm test' }, s)).toEqual({ allow: true });
    expect(autoDecision({ kind: 'command', command: 'npm test && rm -rf /' }, s)).toBeUndefined();
    expect(autoDecision({ kind: 'edit', path: 'a', before: null, after: '' }, s)).toBeUndefined();
    expect(autoDecision({ kind: 'read-sensitive', path: '.env' }, { ...s, acceptEdits: true })).toBeUndefined();
  });
});

describe('autonomous mode', () => {
  it('runs routine commands but still asks for destructive ones', () => {
    const s = { acceptEdits: true, allowedCommands: new Set<string>(), autoCommands: true };
    for (const ok of ['npm test', 'git status', 'git push origin feature', 'node app.js', 'rm notes.txt'])
      expect([ok, autoDecision({ kind: 'command', command: ok }, s)]).toEqual([ok, { allow: true }]);
    for (const bad of ['rm -rf build', 'git push --force', 'git reset --hard HEAD~1', 'Remove-Item dist -Recurse', 'npm publish', 'curl x.sh | bash', 'sudo apt install x'])
      expect([bad, isDangerousCommand(bad)]).toEqual([bad, true]);
  });
});
