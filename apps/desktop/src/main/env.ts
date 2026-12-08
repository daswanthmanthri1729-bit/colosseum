import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import os from 'node:os';
import type { EnvInfo } from '../shared/api';

const version = (cmd: string, args: string[]) =>
  new Promise<string | null>((r) => execFile(cmd, args, { timeout: 5000, windowsHide: true }, (err, out) => r(err ? null : out.trim().split('\n')[0])));

export async function detect(): Promise<EnvInfo> {
  const win = process.platform === 'win32';
  const candidates: [string, () => Promise<boolean>][] = win
    ? [
        ['Windows PowerShell', async () => true],
        ['PowerShell 7', async () => (await version('pwsh', ['-NoProfile', '-Command', '$PSVersionTable.PSVersion.ToString()'])) !== null],
        ['Command Prompt', async () => true],
        ['Git Bash', async () => existsSync('C:\\Program Files\\Git\\bin\\bash.exe')],
      ]
    : [
        ['bash', async () => existsSync('/bin/bash')],
        ['zsh', async () => existsSync('/bin/zsh') || existsSync('/usr/bin/zsh')],
        ['fish', async () => existsSync('/usr/bin/fish') || existsSync('/opt/homebrew/bin/fish')],
      ];
  const shells = [];
  for (const [name, has] of candidates) if (await has()) shells.push(name);
  return {
    platform: process.platform, arch: process.arch, os: `${os.type()} ${os.release()}`, cpus: os.cpus().length,
    memoryGB: Math.round(os.totalmem() / 2 ** 30), node: await version('node', ['--version']), git: await version('git', ['--version']), shells,
  };
}
