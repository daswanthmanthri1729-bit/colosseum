import { Check, Copy } from 'lucide-react';
import { useState, type ReactNode } from 'react';

/** Renders model text safely as React nodes (never as HTML): fenced code blocks, inline code, bold, headings, lists. */
export function RichText({ text }: { text: string }) {
  const parts = text.split(/(```[^\n]*\n[\s\S]*?(?:```|$))/g);
  return (
    <div className="flex flex-col gap-2 text-[13px] leading-relaxed">
      {parts.map((p, i) => {
        const fence = /^```([^\n]*)\n([\s\S]*?)(?:```)?$/.exec(p);
        if (fence) return <CodeBlock key={i} lang={fence[1].trim()} code={fence[2].replace(/\n$/, '')} />;
        return p.trim() ? <Prose key={i} text={p.trim()} /> : null;
      })}
    </div>
  );
}

function Prose({ text }: { text: string }) {
  const blocks = text.split(/\n{2,}/);
  return (
    <>
      {blocks.map((b, i) => {
        const lines = b.split('\n');
        if (lines.every((l) => /^\s*([-*]|\d+\.)\s+/.test(l)))
          return (
            <ul key={i} className="flex list-disc flex-col gap-0.5 pl-5">
              {lines.map((l, j) => <li key={j}>{inline(l.replace(/^\s*([-*]|\d+\.)\s+/, ''))}</li>)}
            </ul>
          );
        const h = /^(#{1,4})\s+(.*)$/.exec(b);
        if (h && lines.length === 1) return <p key={i} className="font-semibold">{inline(h[2])}</p>;
        return <p key={i} className="whitespace-pre-wrap">{inline(b)}</p>;
      })}
    </>
  );
}

function inline(s: string): ReactNode[] {
  return s.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/g).map((t, i) =>
    t.startsWith('`') && t.endsWith('`') && t.length > 1 ? <code key={i} className="rounded bg-surface-2 px-1 py-px font-mono text-[12px]">{t.slice(1, -1)}</code>
    : t.startsWith('**') && t.endsWith('**') && t.length > 4 ? <strong key={i}>{t.slice(2, -2)}</strong>
    : t,
  );
}

function CodeBlock({ lang, code }: { lang: string; code: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="overflow-hidden rounded-ui border border-line">
      <div className="flex h-7 items-center border-b border-line bg-surface-2 px-3 text-xs text-faint">
        <span className="flex-1 font-mono">{lang || 'code'}</span>
        <button
          className="flex items-center gap-1 hover:text-fg"
          onClick={() => void navigator.clipboard.writeText(code).then(() => (setCopied(true), setTimeout(() => setCopied(false), 1500)))}
        >
          {copied ? <Check size={12} /> : <Copy size={12} />} {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre className="overflow-x-auto bg-bg p-3 font-mono text-xs leading-5">{code}</pre>
    </div>
  );
}
