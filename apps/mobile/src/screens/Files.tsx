import { ArrowLeft, FileText, FolderOpen, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { deviceWorkspace } from '../lib/workspace';
import { Button } from '../ui';

export default function Files({ active }: { active: boolean }) {
  const [files, setFiles] = useState<string[] | null>(null);
  const [open, setOpen] = useState<{ path: string; text: string }>();
  const [error, setError] = useState('');

  const refresh = useCallback(() => {
    setError('');
    deviceWorkspace.list().then(setFiles, (e) => setError((e as Error).message));
  }, []);

  useEffect(() => {
    if (active) refresh();
  }, [active, refresh]);

  async function view(path: string) {
    try {
      setOpen({ path, text: await deviceWorkspace.read(path) });
    } catch (e) {
      setError((e as Error).message);
    }
  }

  if (open)
    return (
      <div className="flex h-full flex-col">
        <div className="flex h-11 shrink-0 items-center gap-2 border-b border-line px-2">
          <Button variant="ghost" aria-label="Back to files" onClick={() => setOpen(undefined)}>
            <ArrowLeft size={18} />
          </Button>
          <span className="truncate font-mono text-xs">{open.path}</span>
        </div>
        <pre className="min-h-0 flex-1 overflow-auto bg-bg p-4 font-mono text-xs leading-5">{open.text}</pre>
      </div>
    );

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-11 shrink-0 items-center border-b border-line px-4">
        <h1 className="text-sm font-semibold">Workspace</h1>
        <Button variant="ghost" className="ml-auto" aria-label="Refresh files" onClick={refresh}>
          <RefreshCw size={16} />
        </Button>
      </div>
      {error && (
        <p className="m-4 rounded-ui border border-danger px-3 py-2 text-sm text-danger" role="alert">
          {error}
        </p>
      )}
      {files?.length === 0 && (
        <div className="mx-auto mt-16 max-w-xs text-center text-sm text-muted">
          <FolderOpen className="mx-auto mb-3" size={28} aria-hidden />
          No files yet. Files COLOSSEUM creates in Chat appear here.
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
    </div>
  );
}
