import { CornerDownLeft, Search } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';

export interface Command {
  id: string;
  label: string;
  group: string;
  hint?: string;
  run: () => void;
}

/** Ctrl+K: search every page, action, recent project and project file. */
export function CommandPalette({ commands, onClose }: { commands: Command[]; onClose: () => void }) {
  const [q, setQ] = useState('');
  const [index, setIndex] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);

  const results = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return commands.filter((c) => words.every((w) => `${c.group} ${c.label}`.toLowerCase().includes(w))).slice(0, 60);
  }, [q, commands]);

  useEffect(() => input.current?.focus(), []);
  useEffect(() => setIndex(0), [q]);
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [index]);

  const run = (c: Command | undefined) => {
    if (!c) return;
    onClose();
    c.run();
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-center bg-black/40 pt-[12vh]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label="Command palette" className="flex h-fit max-h-[60vh] w-full max-w-xl flex-col overflow-hidden rounded-lg border border-line bg-surface shadow-pop">
        <div className="flex items-center gap-2 border-b border-line px-3">
          <Search size={16} className="text-faint" aria-hidden />
          <input
            ref={input}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') (e.preventDefault(), setIndex((i) => Math.min(i + 1, results.length - 1)));
              else if (e.key === 'ArrowUp') (e.preventDefault(), setIndex((i) => Math.max(i - 1, 0)));
              else if (e.key === 'Enter') (e.preventDefault(), run(results[index]));
              else if (e.key === 'Escape') onClose();
            }}
            placeholder="Go to a page, run an action, open a file…"
            aria-label="Search commands"
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-list"
            className="h-11 flex-1 bg-transparent text-sm outline-none placeholder:text-faint"
          />
        </div>
        <ul ref={list} id="palette-list" role="listbox" className="min-h-0 overflow-y-auto py-1">
          {results.length === 0 && <li className="px-4 py-6 text-center text-[13px] text-muted">No matches.</li>}
          {results.map((c, i) => (
            <li
              key={c.id}
              role="option"
              aria-selected={i === index}
              onMouseMove={() => setIndex(i)}
              onClick={() => run(c)}
              className={`flex h-9 cursor-pointer items-center gap-3 px-4 text-[13px] ${i === index ? 'bg-accent-soft' : ''}`}
            >
              <span className="w-20 shrink-0 text-xs text-faint">{c.group}</span>
              <span className="min-w-0 flex-1 truncate">{c.label}</span>
              {c.hint && <span className="shrink-0 font-mono text-[11px] text-faint">{c.hint}</span>}
              {i === index && <CornerDownLeft size={14} className="shrink-0 text-faint" aria-hidden />}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
