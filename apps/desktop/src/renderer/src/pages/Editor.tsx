import * as monaco from 'monaco-editor';
import EditorWorker from 'monaco-editor/editor/editor.worker?worker';
import CssWorker from 'monaco-editor/language/css/css.worker?worker';
import HtmlWorker from 'monaco-editor/language/html/html.worker?worker';
import JsonWorker from 'monaco-editor/language/json/json.worker?worker';
import TsWorker from 'monaco-editor/language/typescript/ts.worker?worker';
import { ChevronRight, File, FileSearch, Folder, Save, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { SearchHit } from '../../../shared/api';
import { call, errorText } from '../api';
import { useApp } from '../context';
import { Button, Empty, ErrorBox, IconButton, Input, Spinner, Tabs } from '../ui';

// Each language service runs in its own worker; everything else uses the base editor worker.
self.MonacoEnvironment = {
  getWorker: (_id: string, label: string) => {
    if (label === 'typescript' || label === 'javascript') return new TsWorker();
    if (label === 'json') return new JsonWorker();
    if (label === 'css' || label === 'scss' || label === 'less') return new CssWorker();
    if (label === 'html' || label === 'handlebars' || label === 'razor') return new HtmlWorker();
    return new EditorWorker();
  },
};

interface Open {
  path: string;
  model: monaco.editor.ITextModel;
  saved: string;
}

export default function Editor() {
  const { project, fileRequest, toast } = useApp();
  const root = project!.path;
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const [files, setFiles] = useState<string[] | null>(null);
  const [open, setOpen] = useState<Open[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const [dirty, setDirty] = useState<Set<string>>(new Set());
  const [side, setSide] = useState<'files' | 'search'>('files');
  const [filter, setFilter] = useState('');
  const [error, setError] = useState('');
  const openRef = useRef(open);
  openRef.current = open;
  const activeRef = useRef(active);
  activeRef.current = active;

  const loadFiles = () => void call('files:list', root).then(setFiles, (e) => setError(errorText(e)));
  useEffect(loadFiles, [root]);

  useEffect(() => {
    const ed = monaco.editor.create(host.current!, {
      automaticLayout: true,
      fontSize: 13,
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
      model: null,
    });
    editor.current = ed;
    ed.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => void save());
    return () => {
      ed.dispose();
      for (const o of openRef.current) o.model.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Follows the page theme, which the shell sets on <html data-theme>.
  useEffect(() => {
    const apply = () => monaco.editor.setTheme(document.documentElement.dataset.theme === 'light' ? 'vs' : 'vs-dark');
    apply();
    const obs = new MutationObserver(apply);
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => obs.disconnect();
  }, []);

  async function openFile(path: string, line?: number) {
    setError('');
    let entry = openRef.current.find((o) => o.path === path);
    if (!entry) {
      try {
        const text = await call('files:read', root, path);
        const model = monaco.editor.createModel(text, undefined, monaco.Uri.file(`/${path}`));
        model.onDidChangeContent(() => {
          const e = openRef.current.find((o) => o.path === path);
          setDirty((d) => {
            const n = new Set(d);
            if (e && model.getValue() !== e.saved) n.add(path);
            else n.delete(path);
            return n;
          });
        });
        entry = { path, model, saved: text };
        setOpen((o) => [...o, entry!]);
      } catch (e) {
        setError(`${path}: ${errorText(e)}`);
        return;
      }
    }
    editor.current!.setModel(entry.model);
    setActive(path);
    if (line) {
      editor.current!.revealLineInCenter(line);
      editor.current!.setPosition({ lineNumber: line, column: 1 });
    }
    editor.current!.focus();
  }

  useEffect(() => {
    if (fileRequest) void openFile(fileRequest.path, fileRequest.line);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fileRequest?.nonce]);

  async function save() {
    const e = openRef.current.find((o) => o.path === activeRef.current);
    if (!e) return;
    const text = e.model.getValue();
    try {
      await call('files:write', root, e.path, text);
      e.saved = text;
      setDirty((d) => {
        const n = new Set(d);
        n.delete(e.path);
        return n;
      });
      toast(`Saved ${e.path}`, 'success');
    } catch (err) {
      toast(`Could not save ${e.path}: ${errorText(err)}`, 'error');
    }
  }

  function close(path: string) {
    if (dirty.has(path) && !confirm(`${path} has unsaved changes. Close it anyway?`)) return;
    const e = open.find((o) => o.path === path)!;
    const rest = open.filter((o) => o.path !== path);
    setOpen(rest);
    setDirty((d) => {
      const n = new Set(d);
      n.delete(path);
      return n;
    });
    if (active === path) {
      const next = rest.at(-1);
      editor.current!.setModel(next?.model ?? null);
      setActive(next?.path ?? null);
    }
    e.model.dispose();
  }

  const shown = useMemo(() => (files ?? []).filter((f) => f.toLowerCase().includes(filter.toLowerCase())).slice(0, 2000), [files, filter]);

  return (
    <div className="flex h-full">
      <aside className="flex w-64 shrink-0 flex-col border-r border-line bg-surface">
        <Tabs
          className="border-b border-line px-2 py-1.5"
          tabs={[
            { id: 'files', label: 'Files' },
            { id: 'search', label: 'Search' },
          ]}
          value={side}
          onChange={setSide}
        />
        {side === 'files' ? (
          <>
            <div className="p-2">
              <Input placeholder="Filter files" aria-label="Filter files" value={filter} onChange={(e) => setFilter(e.target.value)} />
            </div>
            <ul className="min-h-0 flex-1 overflow-y-auto pb-2 text-[13px]" aria-label="Project files">
              {files === null && <li className="px-3"><Spinner /></li>}
              {files?.length === 0 && <li className="px-3 text-muted">This folder is empty.</li>}
              {shown.map((f) => {
                const parts = f.split('/');
                return (
                  <li key={f}>
                    <button
                      onClick={() => void openFile(f)}
                      title={f}
                      className={`flex w-full items-center gap-1.5 px-3 py-0.5 text-left hover:bg-surface-2 ${active === f ? 'bg-accent-soft text-accent' : ''}`}
                    >
                      <File size={13} className="shrink-0 text-faint" aria-hidden />
                      <span className="truncate">{parts.at(-1)}</span>
                      {parts.length > 1 && <span className="truncate text-xs text-faint">{parts.slice(0, -1).join('/')}</span>}
                    </button>
                  </li>
                );
              })}
            </ul>
          </>
        ) : (
          <SearchPanel root={root} onOpen={(h) => void openFile(h.path, h.line)} />
        )}
      </aside>

      <section className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-9 shrink-0 items-stretch overflow-x-auto border-b border-line bg-surface" role="tablist" aria-label="Open files">
          {open.map((o) => (
            <div key={o.path} className={`flex items-center gap-1 border-r border-line pr-1 pl-3 text-[13px] ${active === o.path ? 'bg-bg text-fg' : 'text-muted'}`}>
              <button role="tab" aria-selected={active === o.path} onClick={() => void openFile(o.path)} title={o.path} className="max-w-48 truncate">
                {o.path.split('/').pop()}
                {dirty.has(o.path) && <span className="ml-1 text-accent" aria-label="unsaved">●</span>}
              </button>
              <IconButton label={`Close ${o.path}`} onClick={() => close(o.path)}>
                <X size={13} />
              </IconButton>
            </div>
          ))}
          <div className="flex-1" />
          {active && (
            <div className="flex items-center gap-2 px-2">
              <span className="hidden items-center gap-1 text-xs text-faint lg:flex">
                <Folder size={12} aria-hidden /> {active.split('/').slice(0, -1).join(' / ') || project!.name} <ChevronRight size={12} aria-hidden />
              </span>
              <Button size="sm" onClick={() => void save()} disabled={!dirty.has(active)} title="Save (Ctrl+S)">
                <Save size={13} /> Save
              </Button>
            </div>
          )}
        </div>
        {error && <div className="p-2"><ErrorBox>{error}</ErrorBox></div>}
        <div className="relative min-h-0 flex-1">
          <div ref={host} className="absolute inset-0" />
          {!active && (
            <div className="absolute inset-0 bg-bg">
              <Empty icon={<File size={28} />} title="No file open">
                Pick a file on the left, or press Ctrl+K and type its name.
              </Empty>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

function SearchPanel({ root, onOpen }: { root: string; onOpen: (h: SearchHit) => void }) {
  const [q, setQ] = useState('');
  const [ci, setCi] = useState(true);
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!q.trim()) return;
    setBusy(true);
    setError('');
    try {
      setHits(await call('files:search', root, q, ci));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <form onSubmit={run} className="flex flex-col gap-2 p-2">
        <Input placeholder="Search text (regular expression)" aria-label="Search text" value={q} onChange={(e) => setQ(e.target.value)} />
        <label className="flex items-center gap-2 text-xs text-muted">
          <input type="checkbox" checked={ci} onChange={(e) => setCi(e.target.checked)} /> Ignore case
        </label>
        <Button type="submit" size="sm" loading={busy}>
          <FileSearch size={13} /> Search
        </Button>
      </form>
      {error && <div className="px-2"><ErrorBox>{error}</ErrorBox></div>}
      <ul className="min-h-0 flex-1 overflow-y-auto pb-2 text-xs" aria-label="Search results">
        {hits?.length === 0 && <li className="px-3 text-muted">No matches.</li>}
        {hits?.map((h, i) => (
          <li key={i}>
            <button onClick={() => onOpen(h)} className="flex w-full flex-col px-3 py-1 text-left hover:bg-surface-2">
              <span className="truncate text-muted">
                {h.path}:{h.line}
              </span>
              <span className="truncate font-mono text-fg">{h.text.trim()}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
