import { Download, ExternalLink, GitFork, Search, Star, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import type { RepoDetails, RepoSummary } from '../../../shared/api';
import { call, errorText } from '../api';
import { RichText } from '../components/RichText';
import { useApp } from '../context';
import { Badge, Button, Dialog, Empty, ErrorBox, Input, PageHeader, Spinner } from '../ui';

export default function GitHubPage() {
  const { setProject, go, toast } = useApp();
  const [q, setQ] = useState('');
  const [results, setResults] = useState<RepoSummary[] | null>(null);
  const [details, setDetails] = useState<RepoDetails | null>(null);
  const [loadingRepo, setLoadingRepo] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [cloning, setCloning] = useState(false);
  const [error, setError] = useState('');

  const search = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!q.trim()) return;
    setBusy(true);
    setError('');
    try {
      setResults(await call('github:search', q.trim()));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const open = async (name: string) => {
    setLoadingRepo(name);
    setError('');
    try {
      setDetails(await call('github:repo', name));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoadingRepo('');
    }
  };

  const clone = async () => {
    setConfirming(false);
    setCloning(true);
    setError('');
    try {
      const p = await call('github:clone', details!.fullName);
      if (p) {
        setProject(p);
        toast(`Cloned ${details!.fullName}.`, 'success');
        go('workspace');
      }
    } catch (err) {
      setError(errorText(err));
    } finally {
      setCloning(false);
    }
  };

  return (
    <div className="flex h-full flex-col">
      <PageHeader title="GitHub" description="Find a public repository, read about it, and clone it as a project." />
      <div className="flex min-h-0 flex-1">
        <aside className="flex w-96 shrink-0 flex-col border-r border-line">
          <form onSubmit={search} className="flex gap-2 p-3">
            <Input aria-label="Search repositories" placeholder="e.g. fastapi template language:python" value={q} onChange={(e) => setQ(e.target.value)} />
            <Button type="submit" loading={busy}>
              <Search size={14} /> Search
            </Button>
          </form>
          {error && <div className="px-3"><ErrorBox>{error}</ErrorBox></div>}
          <ul className="min-h-0 flex-1 overflow-y-auto" aria-label="Repositories">
            {results?.length === 0 && <li className="px-3 py-2 text-[13px] text-muted">No repositories found.</li>}
            {results?.map((r) => (
              <li key={r.fullName}>
                <button onClick={() => void open(r.fullName)} className={`flex w-full flex-col gap-1 border-b border-line px-3 py-2.5 text-left hover:bg-surface-2 ${details?.fullName === r.fullName ? 'bg-accent-soft' : ''}`}>
                  <span className="flex items-center gap-2 text-[13px] font-medium">
                    <span className="min-w-0 flex-1 truncate">{r.fullName}</span>
                    {loadingRepo === r.fullName && <Spinner label="" />}
                  </span>
                  <span className="line-clamp-2 text-xs text-muted">{r.description || 'No description.'}</span>
                  <span className="flex items-center gap-3 text-xs text-faint">
                    <span className="flex items-center gap-1"><Star size={11} aria-hidden /> {r.stars.toLocaleString()}</span>
                    {r.language && <span>{r.language}</span>}
                    {r.license && <span>{r.license}</span>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </aside>
        <section className="min-w-0 flex-1 overflow-y-auto">
          {!details ? (
            <Empty icon={<GitFork size={28} />} title="Search for a repository">
              Results show stars, language and license. Pick one to read its README before you clone it.
            </Empty>
          ) : (
            <div className="mx-auto flex max-w-4xl flex-col gap-4 px-6 py-5">
              <div className="flex items-start gap-3">
                <div className="min-w-0 flex-1">
                  <h2 className="text-base font-semibold">{details.fullName}</h2>
                  <p className="text-[13px] text-muted">{details.description}</p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    <Badge><Star size={11} className="mr-1" /> {details.stars.toLocaleString()}</Badge>
                    <Badge>{details.forks.toLocaleString()} forks</Badge>
                    <Badge>{details.openIssues.toLocaleString()} open issues</Badge>
                    {details.language && <Badge>{details.language}</Badge>}
                    <Badge tone={details.license ? 'neutral' : 'warning'}>{details.license || 'No license'}</Badge>
                    <Badge>Updated {new Date(details.updatedAt).toLocaleDateString()}</Badge>
                  </div>
                </div>
                <Button onClick={() => void call('shell:openExternal', details.url)}>
                  <ExternalLink size={14} /> Open on GitHub
                </Button>
                <Button variant="primary" loading={cloning} onClick={() => setConfirming(true)}>
                  <Download size={14} /> Clone
                </Button>
              </div>
              <article className="rounded-ui border border-line p-5 text-[13px]">{details.readme ? <RichText text={details.readme} /> : <p className="text-muted">This repository has no README.</p>}</article>
            </div>
          )}
        </section>
      </div>

      {confirming && details && (
        <Dialog
          title={`Clone ${details.fullName}?`}
          onClose={() => setConfirming(false)}
          footer={
            <>
              <Button onClick={() => setConfirming(false)}>Cancel</Button>
              <Button variant="primary" onClick={() => void clone()}>
                Choose folder and clone
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-3 text-[13px]">
            <p>
              This downloads the last 50 commits of <span className="font-mono">{details.cloneUrl}</span> (branch {details.defaultBranch}) into a folder you choose, and opens it as a project.
            </p>
            <p className="text-muted">Cloning does not run any code from the repository: no install scripts, no Git hooks.</p>
            <div className="flex gap-2 rounded-ui border border-warning/40 p-3 text-muted">
              <TriangleAlert size={16} className="mt-0.5 shrink-0 text-warning" aria-hidden />
              <p>
                Treat code from the internet as untrusted. Its files, including any instructions written for AI agents, cannot change COLOSSEUM's approval rules. Agents ask before running its commands unless your autonomy setting is
                Autonomous; use Supervised while you get to know an unfamiliar repository.{!details.license && ' This repository has no license, so you may not have the right to reuse its code.'}
              </p>
            </div>
          </div>
        </Dialog>
      )}
    </div>
  );
}
