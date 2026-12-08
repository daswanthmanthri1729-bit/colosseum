import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import { useEffect, useRef, useState } from 'react';
import { call, errorText, on } from '../api';

function themeColors() {
  const css = getComputedStyle(document.documentElement);
  const v = (n: string) => css.getPropertyValue(n).trim();
  return { background: v('--bg'), foreground: v('--text'), cursor: v('--accent'), selectionBackground: v('--surface-3') };
}

/** A real shell (PowerShell on Windows) in the project folder, via a pseudo-terminal in the main process. */
export function TerminalView({ root, visible, themeKey }: { root: string; visible: boolean; themeKey: string }) {
  const host = useRef<HTMLDivElement>(null);
  const term = useRef<Terminal | null>(null);
  const fit = useRef<FitAddon | null>(null);
  const [error, setError] = useState('');
  const [exited, setExited] = useState<number | null>(null);
  const [generation, setGeneration] = useState(0);

  useEffect(() => {
    const t = new Terminal({ fontFamily: "'JetBrains Mono', 'Cascadia Code', Consolas, monospace", fontSize: 13, cursorBlink: true, theme: themeColors(), scrollback: 5000 });
    const f = new FitAddon();
    t.loadAddon(f);
    t.open(host.current!);
    term.current = t;
    fit.current = f;
    let id: number | null = null;
    let disposed = false;
    setExited(null);
    const offData = on('terminal:data', (e) => e.id === id && t.write(e.data));
    const offExit = on('terminal:exit', (e) => e.id === id && setExited(e.code));
    call('terminal:create', root).then(
      (tid) => {
        if (disposed) return void call('terminal:kill', tid);
        id = tid;
        f.fit();
        void call('terminal:resize', tid, t.cols, t.rows);
      },
      (e) => setError(errorText(e)),
    );
    const input = t.onData((d) => id !== null && void call('terminal:write', id, d));
    const resize = t.onResize(({ cols, rows }) => id !== null && void call('terminal:resize', id, cols, rows));
    const observer = new ResizeObserver(() => {
      if (host.current?.offsetParent) f.fit();
    });
    observer.observe(host.current!);
    return () => {
      disposed = true;
      observer.disconnect();
      input.dispose();
      resize.dispose();
      offData();
      offExit();
      if (id !== null) void call('terminal:kill', id);
      t.dispose();
    };
  }, [root, generation]);

  useEffect(() => {
    if (term.current) term.current.options.theme = themeColors();
  }, [themeKey]);

  useEffect(() => {
    if (visible) requestAnimationFrame(() => {
      fit.current?.fit();
      term.current?.focus();
    });
  }, [visible]);

  return (
    <div className="relative h-full">
      <div ref={host} className="h-full" />
      {(error || exited !== null) && (
        <div className="absolute right-3 bottom-3 flex items-center gap-2 rounded-ui border border-line bg-surface px-3 py-2 text-xs shadow-pop">
          <span className={error ? 'text-danger' : 'text-muted'}>{error || `Shell exited (code ${exited}).`}</span>
          <button className="text-accent hover:underline" onClick={() => (setError(''), setGeneration((g) => g + 1))}>
            Restart
          </button>
        </div>
      )}
    </div>
  );
}
