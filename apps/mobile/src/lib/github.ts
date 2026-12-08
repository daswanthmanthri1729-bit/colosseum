import { safePath, type Workspace } from './workspace';

// Imports a public GitHub repository's text files into the workspace. Nothing from the repository is run.
// Two GitHub API calls per import (repository and file tree), then files come from raw.githubusercontent.com.

export interface ImportPlan {
  fullName: string;
  description: string;
  branch: string;
  license: string;
  stars: number;
  files: { path: string; size: number }[];
  totalBytes: number;
  skipped: number; // binaries, large files, dependency folders, unsafe names, or over the limits
  truncated: boolean; // GitHub returned only part of a very large tree
}

const MAX_FILE = 512 * 1024;
const MAX_FILES = 400;
const MAX_TOTAL = 8 * 1024 * 1024;
const SKIP_DIR = /(^|\/)(node_modules|\.git|dist|build|out|target|vendor|\.next|\.gradle|__pycache__|\.venv|venv)(\/|$)/;
const BINARY = /\.(png|jpe?g|gif|webp|ico|bmp|pdf|zip|gz|tgz|bz2|xz|7z|rar|jar|war|class|so|dll|exe|dylib|a|o|bin|woff2?|ttf|otf|eot|mp[34]|mov|avi|webm|wav|ogg|flac|psd|sqlite|db|keystore|jks|apk|aab|ipa)$/i;

export function parseRepo(input: string): string {
  const s = input.trim().replace(/\/+$/, '').replace(/\.git$/, '');
  const m = /^(?:https?:\/\/(?:www\.)?github\.com\/)?([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100})$/.exec(s);
  if (!m || m[2] === '.' || m[2] === '..') throw new Error('Enter a repository as owner/name, for example vitejs/vite, or paste its GitHub link.');
  return `${m[1]}/${m[2]}`;
}

async function getJson<T>(fetchFn: typeof fetch, url: string): Promise<T> {
  const res = await fetchFn(url, { headers: { Accept: 'application/vnd.github+json' } });
  if (res.status === 404) throw new Error('Repository not found. Only public repositories can be imported.');
  if (res.status === 403 || res.status === 429) throw new Error('GitHub limits imports without an account to 60 requests an hour. Try again later.');
  if (!res.ok) throw new Error(`GitHub answered HTTP ${res.status}.`);
  return (await res.json()) as T;
}

export async function planImport(input: string, fetchFn: typeof fetch = fetch): Promise<ImportPlan> {
  const fullName = parseRepo(input);
  const repo = await getJson<{ full_name: string; description: string | null; default_branch: string; license: { spdx_id: string } | null; stargazers_count: number }>(
    fetchFn,
    `https://api.github.com/repos/${fullName}`,
  );
  const tree = await getJson<{ tree: { path: string; type: string; size?: number }[]; truncated: boolean }>(
    fetchFn,
    `https://api.github.com/repos/${fullName}/git/trees/${encodeURIComponent(repo.default_branch)}?recursive=1`,
  );
  const files: ImportPlan['files'] = [];
  let skipped = 0;
  let totalBytes = 0;
  for (const e of tree.tree) {
    if (e.type !== 'blob') continue;
    const size = e.size ?? 0;
    const ok = !SKIP_DIR.test(e.path) && !BINARY.test(e.path) && size <= MAX_FILE && files.length < MAX_FILES && totalBytes + size <= MAX_TOTAL && isSafe(e.path);
    if (!ok) {
      skipped++;
      continue;
    }
    files.push({ path: e.path, size });
    totalBytes += size;
  }
  return {
    fullName: repo.full_name,
    description: repo.description ?? '',
    branch: repo.default_branch,
    license: repo.license?.spdx_id && repo.license.spdx_id !== 'NOASSERTION' ? repo.license.spdx_id : '',
    stars: repo.stargazers_count,
    files,
    totalBytes,
    skipped,
    truncated: tree.truncated,
  };
}

const isSafe = (p: string) => {
  try {
    safePath(p);
    return true;
  } catch {
    return false;
  }
};

/** The folder an import goes into: the repository name. */
export const importFolder = (plan: ImportPlan) => plan.fullName.split('/')[1];

export async function runImport(
  plan: ImportPlan,
  ws: Workspace,
  onProgress: (done: number) => void = () => {},
  fetchFn: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<{ written: number; skipped: number }> {
  const folder = importFolder(plan);
  let written = 0;
  let skipped = 0;
  for (const f of plan.files) {
    if (signal?.aborted) break;
    const url = `https://raw.githubusercontent.com/${plan.fullName}/${encodeURIComponent(plan.branch)}/${f.path.split('/').map(encodeURIComponent).join('/')}`;
    let text: string | null;
    try {
      const res = await fetchFn(url, { signal });
      text = res.ok ? await res.text() : null;
    } catch (e) {
      if (signal?.aborted) break; // Stop pressed mid-download: keep what is written
      throw e;
    }
    if (text === null || text.includes('\0')) skipped++; // failed, or binary without a known extension
    else {
      await ws.write(`${folder}/${f.path}`, text);
      written++;
    }
    onProgress(written + skipped);
  }
  return { written, skipped };
}
