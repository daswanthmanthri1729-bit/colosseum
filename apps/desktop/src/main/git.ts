import { execFile } from 'node:child_process';
import type { GitCommit, GitStatus } from '../shared/api';

export function git(root: string, args: string[], input?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile('git', args, { cwd: root, maxBuffer: 20 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      if (err) reject(new Error((stderr || err.message).trim()));
      else resolve(stdout);
    });
    if (input !== undefined) child.stdin?.end(input);
  });
}

export async function status(root: string): Promise<GitStatus> {
  try {
    await git(root, ['rev-parse', '--is-inside-work-tree']);
  } catch {
    return { isRepo: false, branch: '', files: [] };
  }
  // -z keeps paths with spaces or unicode intact.
  const out = await git(root, ['status', '--porcelain=v1', '-z', '--branch', '--untracked-files=all']);
  const parts = out.split('\0').filter(Boolean);
  let branch = '';
  const files = [];
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (p.startsWith('## ')) {
      branch = p.slice(3).replace(/^No commits yet on /, '').split('...')[0];
      continue;
    }
    const code = p.slice(0, 2);
    files.push({ status: code, path: p.slice(3) });
    if (code[0] === 'R' || code[0] === 'C') i++; // the next part is the old path
  }
  return { isRepo: true, branch, files };
}

export async function fileDiff(root: string, file: string): Promise<{ before: string | null; after: string | null }> {
  const before = await git(root, ['show', `HEAD:${file}`]).catch(() => null);
  const { readFile } = await import('node:fs/promises');
  const after = await readFile(`${root}/${file}`, 'utf8').catch(() => null);
  return { before, after };
}

export async function commitAll(root: string, message: string): Promise<string> {
  if (!message.trim()) throw new Error('Write a commit message first.');
  await git(root, ['add', '-A']);
  return (await git(root, ['commit', '-F', '-'], message)).trim();
}

export async function log(root: string): Promise<GitCommit[]> {
  const out = await git(root, ['log', '-n', '100', '--pretty=format:%H%x1f%an%x1f%ad%x1f%s', '--date=iso']).catch(() => '');
  return out.split('\n').filter(Boolean).map((l) => {
    const [hash, author, date, subject] = l.split('\x1f');
    return { hash, author, date, subject };
  });
}

export async function branches(root: string): Promise<{ current: string; all: string[] }> {
  const out = await git(root, ['branch', '--format=%(HEAD)%(refname:short)']).catch(() => '');
  const lines = out.split('\n').filter(Boolean);
  return { current: (lines.find((l) => l.startsWith('*')) ?? '').slice(1), all: lines.map((l) => l.slice(1)) };
}

export async function checkout(root: string, branch: string, create: boolean): Promise<string> {
  if (!/^[\w./-]+$/.test(branch) || branch.startsWith('-')) throw new Error('Invalid branch name.');
  return (await git(root, create ? ['checkout', '-b', branch] : ['checkout', branch])).trim() || `Switched to ${branch}.`;
}
