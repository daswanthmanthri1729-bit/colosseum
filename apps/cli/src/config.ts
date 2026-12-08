import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export interface Config {
  apiKey?: string;
  model?: string;
}

export const configDir = () => process.env.COLOSSEUM_HOME ?? path.join(os.homedir(), '.colosseum');
export const configPath = () => path.join(configDir(), 'config.json');

export async function loadConfig(): Promise<Config> {
  try {
    return JSON.parse(await readFile(configPath(), 'utf8'));
  } catch {
    return {};
  }
}

// shortcut: the key sits in a user-only file (mode 600 on macOS/Linux, the user profile on Windows),
// not the OS credential store; move to Windows Credential Manager / Keychain when a native dependency is acceptable.
export async function saveConfig(patch: Config): Promise<void> {
  const next = { ...(await loadConfig()), ...patch };
  await mkdir(configDir(), { recursive: true, mode: 0o700 });
  await writeFile(configPath(), JSON.stringify(next, null, 2), { mode: 0o600 });
  await chmod(configPath(), 0o600).catch(() => {});
}
