import type { RepoDetails, RepoSummary } from '../shared/api';

const API = process.env.COLOSSEUM_GITHUB_API ?? 'https://api.github.com';
const headers = { Accept: 'application/vnd.github+json', 'User-Agent': 'COLOSSEUM-desktop', 'X-GitHub-Api-Version': '2022-11-28' };

async function get<T>(url: string, accept?: string): Promise<T> {
  const res = await fetch(url, { headers: accept ? { ...headers, Accept: accept } : headers });
  if (res.status === 403 || res.status === 429) throw new Error('GitHub rate limit reached (60 searches an hour without sign-in). Try again later.');
  if (!res.ok) throw new Error(`GitHub request failed (HTTP ${res.status}).`);
  return (accept?.includes('raw') ? res.text() : res.json()) as Promise<T>;
}

interface ApiRepo {
  full_name: string; description: string | null; stargazers_count: number; language: string | null; license: { spdx_id?: string; name?: string } | null;
  updated_at: string; html_url: string; default_branch: string; open_issues_count: number; forks_count: number; clone_url: string;
}

const summary = (r: ApiRepo): RepoSummary => ({
  fullName: r.full_name, description: r.description ?? '', stars: r.stargazers_count, language: r.language ?? '',
  license: r.license?.spdx_id && r.license.spdx_id !== 'NOASSERTION' ? r.license.spdx_id : r.license?.name ?? 'None', updatedAt: r.updated_at, url: r.html_url,
});

export const isRepoName = (s: string) => /^[\w.-]+\/[\w.-]+$/.test(s);

export async function search(query: string): Promise<RepoSummary[]> {
  if (!query.trim()) return [];
  const body = await get<{ items: ApiRepo[] }>(`${API}/search/repositories?q=${encodeURIComponent(query)}&per_page=30`);
  return body.items.map(summary);
}

export async function repo(fullName: string): Promise<RepoDetails> {
  if (!isRepoName(fullName)) throw new Error('Invalid repository name.');
  const r = await get<ApiRepo>(`${API}/repos/${fullName}`);
  const readme = await get<string>(`${API}/repos/${fullName}/readme`, 'application/vnd.github.raw').catch(() => '');
  return { ...summary(r), defaultBranch: r.default_branch, openIssues: r.open_issues_count, forks: r.forks_count, readme: readme.slice(0, 200_000), cloneUrl: r.clone_url };
}
