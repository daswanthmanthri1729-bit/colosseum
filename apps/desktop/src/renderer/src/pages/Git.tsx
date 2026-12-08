import { FolderGit2, GitBranch, GitCommitHorizontal, Plus, RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { GitCommit, GitStatus } from '../../../shared/api';
import { call, errorText } from '../api';
import { DiffView } from '../components/DiffView';
import { useApp } from '../context';
import { Badge, Button, Dialog, Empty, ErrorBox, Field, IconButton, Input, PageHeader, Select, Spinner, Tabs, Textarea } from '../ui';

const STATUS: Record<string, [string, 'success' | 'warning' | 'danger' | 'info']> = {
  '??': ['New', 'success'],
  A: ['Added', 'success'],
  M: ['Modified', 'warning'],
  D: ['Deleted', 'danger'],
  R: ['Renamed', 'info'],
  U: ['Conflict', 'danger'],
};
const statusOf = (code: string) => STATUS[code] ?? STATUS[code.trim()[0]] ?? [code.trim(), 'info'];

export default function GitPage() {
  const { project, toast } = useApp();
  const root = project!.path;
  const [status, setStatus] = useState<GitStatus | null>(null);
  const [branches, setBranches] = useState<{ current: string; all: string[] }>({ current: '', all: [] });
  const [log, setLog] = useState<GitCommit[]>([]);
  const [tab, setTab] = useState<'changes' | 'history'>('changes');
  const [selected, setSelected] = useState<string | null>(null);
  const [diff, setDiff] = useState<{ before: string | null; after: string | null } | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [newBranch, setNewBranch] = useState<string | null>(null);

  const load = async () => {
    setError('');
    try {
      const s = await call('git:status', root);
      setStatus(s);
      if (s.isRepo) {
        setBranches(await call('git:branches', root));
        setLog(await call('git:log', root));
      }
    } catch (e) {
      setError(errorText(e));
    }
  };
  useEffect(() => void load(), [root]);

  useEffect(() => {
    setDiff(null);
    if (selected) call('git:fileDiff', root, selected).then(setDiff, (e) => setError(errorText(e)));
  }, [selected, root]);

  const act = async (fn: () => Promise<string>, done: string) => {
    setBusy(true);
    setError('');
    try {
      await fn();
      toast(done, 'success');
      await load();
      return true;
    } catch (e) {
      setError(errorText(e));
      return false;
    } finally {
      setBusy(false);
    }
  };

  if (!status) return <div className="p-6"><Spinner /></div>;
  if (!status.isRepo)
    return (
      <Empty icon={<FolderGit2 size={28} />} title="Not a Git repository" action={<Button variant="primary" loading={busy} onClick={() => void act(() => call('git:init', root), 'Repository created.')}>Initialize repository</Button>}>
        Track changes to {project!.name} with Git so you can review and undo what the agents change.
        {error && <span className="mt-3 block"><ErrorBox>{error}</ErrorBox></span>}
      </Empty>
    );

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title="Source Control"
        description={`${status.files.length} changed file${status.files.length === 1 ? '' : 's'} on ${branches.current || status.branch}`}
        actions={
          <>
            <GitBranch size={15} className="text-muted" aria-hidden />
            <Select aria-label="Branch" className="w-48" value={branches.current} disabled={busy} onChange={(e) => void act(() => call('git:checkout', root, e.target.value, false), `Switched to ${e.target.value}.`)}>
              {branches.all.map((b) => (
                <option key={b}>{b}</option>
              ))}
            </Select>
            <IconButton label="New branch" onClick={() => setNewBranch('')}>
              <Plus size={15} />
            </IconButton>
            <IconButton label="Refresh" onClick={() => void load()}>
              <RefreshCw size={15} />
            </IconButton>
          </>
        }
      />
      {error && <div className="px-6 pt-3"><ErrorBox>{error}</ErrorBox></div>}
      <div className="flex min-h-0 flex-1">
        <aside className="flex w-80 shrink-0 flex-col border-r border-line">
          <Tabs className="px-3 py-2" tabs={[{ id: 'changes', label: `Changes (${status.files.length})` }, { id: 'history', label: 'History' }]} value={tab} onChange={setTab} />
          {tab === 'changes' ? (
            <>
              <ul className="min-h-0 flex-1 overflow-y-auto text-[13px]" aria-label="Changed files">
                {status.files.length === 0 && <li className="px-3 py-2 text-muted">No changes. The working tree matches the last commit.</li>}
                {status.files.map((f) => {
                  const [label, tone] = statusOf(f.status);
                  return (
                    <li key={f.path}>
                      <button onClick={() => setSelected(f.path)} className={`flex w-full items-center gap-2 px-3 py-1 text-left hover:bg-surface-2 ${selected === f.path ? 'bg-accent-soft' : ''}`}>
                        <span className="min-w-0 flex-1 truncate" title={f.path}>{f.path}</span>
                        <Badge tone={tone}>{label}</Badge>
                      </button>
                    </li>
                  );
                })}
              </ul>
              <form
                className="flex flex-col gap-2 border-t border-line p-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  void act(() => call('git:commit', root, message), 'Committed.').then((ok) => ok && setMessage(''));
                }}
              >
                <Textarea aria-label="Commit message" placeholder="Commit message" rows={3} value={message} onChange={(e) => setMessage(e.target.value)} />
                <Button type="submit" variant="primary" loading={busy} disabled={!message.trim() || status.files.length === 0}>
                  <GitCommitHorizontal size={14} /> Commit all changes
                </Button>
              </form>
            </>
          ) : (
            <ol className="min-h-0 flex-1 overflow-y-auto text-[13px]" aria-label="Commits">
              {log.length === 0 && <li className="px-3 py-2 text-muted">No commits yet.</li>}
              {log.map((c) => (
                <li key={c.hash} className="border-b border-line px-3 py-2">
                  <p className="truncate">{c.subject}</p>
                  <p className="text-xs text-faint">
                    <span className="font-mono">{c.hash.slice(0, 7)}</span> · {c.author} · {new Date(c.date).toLocaleString()}
                  </p>
                </li>
              ))}
            </ol>
          )}
        </aside>
        <section className="min-w-0 flex-1 overflow-auto p-4">
          {!selected ? (
            <Empty title="Select a changed file">Its diff against the last commit appears here.</Empty>
          ) : !diff ? (
            <Spinner />
          ) : (
            <>
              <h2 className="mb-2 font-mono text-[13px]">{selected}</h2>
              <DiffView before={diff.before} after={diff.after} />
            </>
          )}
        </section>
      </div>

      {newBranch !== null && (
        <Dialog
          title="New branch"
          onClose={() => setNewBranch(null)}
          footer={
            <>
              <Button onClick={() => setNewBranch(null)}>Cancel</Button>
              <Button variant="primary" disabled={!newBranch.trim()} loading={busy} onClick={() => void act(() => call('git:checkout', root, newBranch.trim(), true), `Created ${newBranch.trim()}.`).then((ok) => ok && setNewBranch(null))}>
                Create and switch
              </Button>
            </>
          }
        >
          <Field label="Branch name" hint={`Starts from ${branches.current}. Uncommitted changes come along.`}>
            <Input value={newBranch} onChange={(e) => setNewBranch(e.target.value)} placeholder="feature/login" />
          </Field>
        </Dialog>
      )}
    </div>
  );
}
