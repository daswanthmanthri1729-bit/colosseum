import { diffLines } from '@colosseum/core';

/** Line diff with old/new line numbers. `before === null` means a new file. */
export function DiffView({ before, after, maxHeight = 'none' }: { before: string | null; after: string | null; maxHeight?: string }) {
  // A final newline ends the last line; it does not start an empty one.
  const split = (t: string) => (t.endsWith('\n') ? t.slice(0, -1) : t).split('\n');
  const lines = before === null ? split(after ?? '').map((text) => ({ kind: '+' as const, text })) : after === null ? split(before).map((text) => ({ kind: '-' as const, text })) : diffLines(before, after);
  let a = 0;
  let b = 0;
  const added = lines.filter((l) => l.kind === '+').length;
  const removed = lines.filter((l) => l.kind === '-').length;
  return (
    <div className="overflow-hidden rounded-ui border border-line">
      <div className="flex gap-3 border-b border-line bg-surface-2 px-3 py-1.5 font-mono text-xs">
        <span className="text-success">+{added}</span>
        <span className="text-danger">−{removed}</span>
      </div>
      <pre className="overflow-auto bg-bg font-mono text-xs leading-5" style={{ maxHeight }}>
        {lines.map((l, i) => {
          if (l.kind !== '+') a++;
          if (l.kind !== '-') b++;
          return (
            <div key={i} className={`flex ${l.kind === '+' ? 'bg-add' : l.kind === '-' ? 'bg-del' : ''}`}>
              <span className="w-10 shrink-0 pr-2 text-right text-faint select-none">{l.kind !== '+' ? a : ''}</span>
              <span className="w-10 shrink-0 pr-2 text-right text-faint select-none">{l.kind !== '-' ? b : ''}</span>
              <span className="w-4 shrink-0 text-faint select-none">{l.kind === ' ' ? '' : l.kind === '-' ? '−' : '+'}</span>
              <span className="pr-4 whitespace-pre">{l.text}</span>
            </div>
          );
        })}
      </pre>
    </div>
  );
}
