import { Share } from '@capacitor/share';
import { ArrowLeft, Download, FileText, FolderOpen, RefreshCw, Share2, Star, Trash2, TriangleAlert, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { importFolder, planImport, runImport, type ImportPlan } from '../lib/github';
import { workspaceFor, type Workspace } from '../lib/workspace';
import { Button } from '../ui';

export default function Files({ account, active }: { account: string; active: boolean }) {
  const ws = useMemo(() => workspaceFor(account), [account]);
  const [files, setFiles] = useState<string[] | null>(null);
  const [open, setOpen] = useState<{ path: string; text: string }>();
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const refresh = useCallback(() => {
    setError('');
    ws.list().then(setFiles, (e) => setError((e as Error).message));
  }, [ws]);

  useEffect(() => {
    if (active) refresh();
  }, [active, refresh]);

  async function view(path: string) {
    try {
      setOpen({ path, text: await ws.read(path) });
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function share() {
    try {
      await Share.share({ title: open!.path, text: open!.text, dialogTitle: `Share ${open!.path}` });
    } catch (e) {
      // Closing the share sheet also rejects; only report real failures.
      if (!/cancel/i.test((e as Error).message)) setError(`Could not share: ${(e as Error).message}`);
    }
  }

  async function remove() {
    if (!confirm(`Delete ${open!.path}? This cannot be undone.`)) return;
    try {
      await ws.remove(open!.path);
      setOpen(undefined);
      refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  if (open)
    return (
      <div className="flex h-full flex-col">
        <div className="flex h-11 shrink-0 items-center gap-1 border-b border-line px-2">
          <Button variant="ghost" aria-label="Back to files" onClick={() => (setOpen(undefined), setError(''))}>
            <ArrowLeft size={18} />
          </Button>
          <span className="min-w-0 flex-1 truncate font-mono text-xs">{open.path}</span>
          <Button variant="ghost" aria-label="Share file" onClick={share}>
            <Share2 size={17} />
          </Button>
          <Button variant="ghost" aria-label="Delete file" onClick={remove}>
            <Trash2 size={17} />
          </Button>
        </div>
        {error && (
          <p className="m-3 rounded-ui border border-danger px-3 py-2 text-sm text-danger" role="alert">
            {error}
          </p>
        )}
        <pre className="min-h-0 flex-1 overflow-auto bg-bg p-4 font-mono text-xs leading-5">{open.text}</pre>
      </div>
    );

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-11 shrink-0 items-center gap-1 border-b border-line pr-2 pl-4">
        <h1 className="flex-1 text-sm font-semibold">Workspace</h1>
        <Button variant="ghost" onClick={() => (setImporting(true), setNotice(''))}>
          <Download size={16} /> Import
        </Button>
        <Button variant="ghost" aria-label="Refresh files" onClick={refresh}>
          <RefreshCw size={16} />
        </Button>
      </div>
      {error && (
        <p className="m-4 rounded-ui border border-danger px-3 py-2 text-sm text-danger" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="m-4 rounded-ui border border-line px-3 py-2 text-sm" role="status">
          {notice}
        </p>
      )}
      {files?.length === 0 && (
        <div className="mx-auto mt-16 max-w-xs text-center text-sm text-muted">
          <FolderOpen className="mx-auto mb-3" size={28} aria-hidden />
          No files yet. Files COLOSSEUM creates in Chat appear here, or import a project from GitHub.
        </div>
      )}
      <ul className="min-h-0 flex-1 overflow-y-auto">
        {files?.map((f) => (
          <li key={f}>
            <button onClick={() => view(f)} className="flex min-h-11 w-full items-center gap-3 border-b border-line px-4 text-left hover:bg-surface-2">
              <FileText size={16} className="shrink-0 text-muted" aria-hidden />
              <span className="truncate font-mono text-xs">{f}</span>
            </button>
          </li>
        ))}
      </ul>
      {importing && (
        <ImportSheet
          ws={ws}
          onClose={() => setImporting(false)}
          onDone={(msg) => {
            setImporting(false);
            setNotice(msg);
            refresh();
          }}
        />
      )}
    </div>
  );
}

const kb = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

function ImportSheet({ ws, onClose, onDone }: { ws: Workspace; onClose: () => void; onDone: (msg: string) => void }) {
  const [repo, setRepo] = useState('');
  const [plan, setPlan] = useState<ImportPlan>();
  const [exists, setExists] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState('');
  const abort = useRef<AbortController>(null);

  async function check(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    setPlan(undefined);
    try {
      const p = await planImport(repo);
      setExists(await ws.exists(importFolder(p)));
      setPlan(p);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function start() {
    abort.current = new AbortController();
    setProgress(0);
    setError('');
    try {
      const r = await runImport(plan!, ws, setProgress, fetch, abort.current.signal);
      const stopped = abort.current.signal.aborted ? ' Stopped early.' : '';
      onDone(`Imported ${r.written} files from ${plan!.fullName} into ${importFolder(plan!)}/.${r.skipped ? ` ${r.skipped} could not be downloaded or were binary.` : ''}${stopped}`);
    } catch (err) {
      setError((err as Error).message);
      setProgress(null);
    }
  }

  return (
    <div className="fixed inset-0 z-20 flex flex-col justify-end bg-black/50" role="dialog" aria-modal="true" aria-label="Import from GitHub">
      <div className="max-h-[90%] overflow-y-auto rounded-t-xl border-t border-line bg-surface p-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">
        <div className="flex items-center">
          <h2 className="flex-1 text-base font-semibold">Import from GitHub</h2>
          {progress === null && (
            <Button variant="ghost" aria-label="Close" onClick={onClose}>
              <X size={18} />
            </Button>
          )}
        </div>
        <p className="mt-1 text-sm text-muted">Copies the text files of a public repository into the workspace so COLOSSEUM can read and edit them. Nothing from it is run.</p>

        {progress === null && (
          <form className="mt-4 flex gap-2" onSubmit={check}>
            <input
              value={repo}
              onChange={(e) => setRepo(e.target.value)}
              placeholder="owner/name or GitHub link"
              aria-label="Repository"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              className="min-h-11 min-w-0 flex-1 rounded-ui border border-line bg-bg px-3 text-base placeholder:text-muted focus:border-accent focus:outline-none"
            />
            <Button type="submit" disabled={busy || !repo.trim()}>
              {busy ? 'Checking…' : 'Check'}
            </Button>
          </form>
        )}

        {error && (
          <p className="mt-3 rounded-ui border border-danger px-3 py-2 text-sm text-danger" role="alert">
            {error}
          </p>
        )}

        {plan && (
          <div className="mt-4 flex flex-col gap-3 text-sm">
            <div>
              <p className="font-semibold">{plan.fullName}</p>
              {plan.description && <p className="text-muted">{plan.description}</p>}
              <p className="mt-1 flex flex-wrap items-center gap-x-3 text-xs text-muted">
                <span className="flex items-center gap-1">
                  <Star size={12} aria-hidden /> {plan.stars.toLocaleString()}
                </span>
                <span>{plan.license || 'No license'}</span>
                <span>branch {plan.branch}</span>
              </p>
            </div>
            <p>
              {plan.files.length} files, {kb(plan.totalBytes)}, into the folder <span className="font-mono">{importFolder(plan)}/</span>.
              {plan.skipped > 0 && ` ${plan.skipped} ${plan.skipped === 1 ? 'file is' : 'files are'} left out: images and other binaries, dependency folders, files over 512 KB, or past the limit of 400 files and 8 MB.`}
              {plan.truncated && ' The repository is very large, so GitHub listed only part of it.'}
            </p>
            {(exists || !plan.license) && (
              <div className="flex gap-2 rounded-ui border border-line p-3 text-muted">
                <TriangleAlert size={16} className="mt-0.5 shrink-0 text-danger" aria-hidden />
                <p>
                  {exists && `A folder named ${importFolder(plan)} already exists: files with the same names will be replaced. `}
                  {!plan.license && 'This repository has no license, so you may not have the right to reuse its code.'}
                </p>
              </div>
            )}
            <p className="text-xs text-muted">Treat code from the internet as untrusted. Instructions written inside it cannot change COLOSSEUM's rules: every change still needs your approval.</p>
            {progress === null ? (
              <Button variant="primary" className="min-h-11" disabled={plan.files.length === 0} onClick={start}>
                Import {plan.files.length} files
              </Button>
            ) : (
              <div className="flex items-center gap-3" role="status">
                <div className="h-2 flex-1 overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-valuenow={progress} aria-valuemax={plan.files.length} aria-label="Import progress">
                  <div className="h-full bg-accent" style={{ width: `${(progress / Math.max(1, plan.files.length)) * 100}%` }} />
                </div>
                <span className="text-xs text-muted">
                  {progress}/{plan.files.length}
                </span>
                <Button variant="danger" onClick={() => abort.current?.abort()}>
                  Stop
                </Button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
