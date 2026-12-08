import { AlertCircle, Bot, ChevronRight, FileCode2, FilePen, FilePlus, FileSearch, Loader2, MessageSquarePlus, Plug, Search, Send, Sparkles, Square, Terminal, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Message, ToolCall } from '@colosseum/core';
import type { Agent, AgentEvent, ConversationSummary } from '../../../shared/api';
import { call, errorText, on } from '../api';
import { RichText } from '../components/RichText';
import { summarizeArgs, useApp } from '../context';
import { Badge, Button, ErrorBox, IconButton, Select, Spinner, Textarea, timeAgo } from '../ui';

const SUGGESTIONS = [
  'Explain how this project is structured and how to run it.',
  'Find a bug in this project, fix it, and prove the fix with a test.',
  'Add unit tests for the most important module and run them.',
  'Write a README that explains setup, usage and tests.',
];

export default function Workspace() {
  const app = useApp();
  const project = app.project!;
  const [convs, setConvs] = useState<ConversationSummary[]>([]);
  const [convId, setConvId] = useState<number | null>(null);
  const convRef = useRef<number | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [partial, setPartial] = useState('');
  const [agents, setAgents] = useState<Agent[]>([]);
  const [agentId, setAgentId] = useState('developer');
  const [input, setInput] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const bottom = useRef<HTMLDivElement>(null);
  const running = convId !== null && app.running.includes(convId);

  const loadList = () => void call('conversations:list', project.path).then(setConvs);
  useEffect(loadList, [project.path]);
  useEffect(() => void call('agents:list').then(setAgents), []);

  const select = async (id: number | null) => {
    convRef.current = id;
    setConvId(id);
    setPartial('');
    setError('');
    if (id === null) return setMessages([]);
    setLoading(true);
    try {
      const c = await call('conversations:get', id);
      if (convRef.current !== id) return;
      setMessages(c.messages.filter((m) => m.role !== 'system'));
      setAgentId(c.summary.agentId);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setLoading(false);
    }
  };

  // Another page (History, Home, palette) asked to open a conversation.
  useEffect(() => {
    if (app.conversationRequest) void select(app.conversationRequest.id);
  }, [app.conversationRequest]);

  useEffect(
    () =>
      on('agent:event', (e: AgentEvent) => {
        if (e.conversationId !== convRef.current) {
          if (e.type === 'done') loadList();
          return;
        }
        if (e.type === 'text') setPartial((p) => p + e.text);
        else if (e.type === 'message') {
          if (e.message.role === 'assistant') setPartial('');
          setMessages((m) => [...m, e.message]);
        } else if (e.type === 'done') {
          setPartial('');
          if (e.error) setError(e.error);
          loadList();
        }
      }),
    [project.path],
  );

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: 'end' });
  }, [messages, partial]);

  async function send(text = input) {
    const t = text.trim();
    if (!t || running) return;
    setError('');
    setInput('');
    setMessages((m) => [...m, { role: 'user', content: t }]);
    try {
      const id = await call('agent:start', { root: project.path, conversationId: convId ?? undefined, text: t, agentId });
      convRef.current = id;
      setConvId(id);
      loadList();
    } catch (e) {
      setError(errorText(e));
      setMessages((m) => m.slice(0, -1));
      setInput(t);
    }
  }

  const results = useMemo(() => new Map(messages.flatMap((m) => (m.role === 'tool' ? [[m.tool_call_id, m.content] as const] : []))), [messages]);
  const agent = agents.find((a) => a.id === agentId);
  const model = agent?.model || app.settings.defaultModel;
  const ready = app.settings.hasApiKey && Boolean(model);

  return (
    <div className="flex h-full">
      <aside className="flex w-60 shrink-0 flex-col border-r border-line bg-surface" aria-label="Conversations">
        <div className="flex h-11 shrink-0 items-center gap-1 border-b border-line px-3">
          <h2 className="flex-1 text-xs font-semibold text-muted">CONVERSATIONS</h2>
          <IconButton label="New conversation" onClick={() => select(null)}><MessageSquarePlus size={16} /></IconButton>
        </div>
        <ul className="min-h-0 flex-1 overflow-y-auto p-1.5">
          {convs.length === 0 && <li className="px-2 py-4 text-xs text-faint">No conversations in this project yet.</li>}
          {convs.map((c) => (
            <li key={c.id} className="group relative">
              <button onClick={() => select(c.id)} aria-current={c.id === convId ? 'true' : undefined} className={`flex w-full flex-col rounded-ui px-2.5 py-2 text-left ${c.id === convId ? 'bg-accent-soft' : 'hover:bg-surface-2'}`}>
                <span className="flex items-center gap-1.5 truncate pr-5 text-[13px]">{app.running.includes(c.id) && <Loader2 size={12} className="shrink-0 animate-spin text-accent" aria-label="Working" />}<span className="truncate">{c.title}</span></span>
                <span className="text-[11px] text-faint">{agents.find((a) => a.id === c.agentId)?.name ?? c.agentId} · {timeAgo(c.updatedAt)}</span>
              </button>
              <IconButton
                label="Delete conversation"
                className="absolute top-1.5 right-1 opacity-0 group-hover:opacity-100 focus:opacity-100"
                disabled={app.running.includes(c.id)}
                onClick={async () => {
                  await call('conversations:delete', c.id);
                  if (c.id === convId) void select(null);
                  loadList();
                }}
              >
                <Trash2 size={13} />
              </IconButton>
            </li>
          ))}
        </ul>
      </aside>

      <section className="flex min-w-0 flex-1 flex-col" aria-label="Chat">
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto flex max-w-3xl flex-col gap-4 px-6 py-6">
            {loading && <Spinner />}
            {!loading && messages.length === 0 && (
              <div className="mt-10 text-center">
                <Sparkles className="mx-auto text-accent" size={26} aria-hidden />
                <h1 className="mt-3 text-lg font-semibold">What should we build in {project.name}?</h1>
                <p className="mx-auto mt-1.5 max-w-md text-[13px] text-muted">The {agent?.name ?? 'selected'} agent explores the code, makes changes and runs commands. You approve what your permission mode requires.</p>
                <div className="mt-6 grid grid-cols-2 gap-2 text-left">
                  {SUGGESTIONS.map((s) => (
                    <button key={s} disabled={!ready} onClick={() => send(s)} className="rounded-ui border border-line bg-surface p-3 text-[13px] text-muted hover:border-accent hover:text-fg disabled:opacity-50">{s}</button>
                  ))}
                </div>
              </div>
            )}
            {messages.map((m, i) =>
              m.role === 'user' ? (
                <div key={i} className="ml-16 self-end rounded-lg bg-surface-2 px-3.5 py-2.5 text-[13px] whitespace-pre-wrap">{m.content}</div>
              ) : m.role === 'assistant' ? (
                <div key={i} className="flex flex-col gap-2">
                  {m.content && <RichText text={m.content} />}
                  {m.tool_calls?.map((c) => <ToolRow key={c.id} call={c} result={results.get(c.id)} running={running} openFile={app.openFile} />)}
                </div>
              ) : null,
            )}
            {partial && <RichText text={partial} />}
            {running && !partial && <Spinner label="Working" />}
            <ErrorBox>{error}</ErrorBox>
            <div ref={bottom} />
          </div>
        </div>

        <div className="shrink-0 border-t border-line bg-surface p-3">
          <div className="mx-auto max-w-3xl">
            {!ready && (
              <p className="mb-2 flex items-center gap-2 text-xs text-warning">
                <AlertCircle size={14} aria-hidden />
                {!app.settings.hasApiKey ? <>Add your OpenRouter key in <button className="underline" onClick={() => app.go('settings')}>Settings</button> to start.</> : <>Choose a free model in <button className="underline" onClick={() => app.go('models')}>Models</button> to start.</>}
              </p>
            )}
            <div className="rounded-lg border border-line bg-bg focus-within:border-accent">
              <Textarea
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) (e.preventDefault(), send());
                }}
                rows={3}
                placeholder={running ? 'The agent is working. Stop it to send a new message.' : 'Describe what to build or fix. Enter to send, Shift+Enter for a new line.'}
                aria-label="Message"
                disabled={!ready}
                className="resize-none border-0 bg-transparent focus:border-0"
              />
              <div className="flex items-center gap-2 px-2 pb-2">
                <Select value={agentId} onChange={(e) => setAgentId(e.target.value)} disabled={convId !== null} className="h-7 w-48 text-xs" aria-label="Agent" title={convId !== null ? 'The agent is fixed for an existing conversation' : 'Agent for the new conversation'}>
                  {agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </Select>
                <span className="truncate font-mono text-[11px] text-faint">{model || 'no model'}</span>
                <div className="flex-1" />
                {running ? (
                  <Button variant="danger" size="sm" onClick={() => convId !== null && call('agent:stop', convId)}><Square size={12} /> Stop</Button>
                ) : (
                  <Button variant="primary" size="sm" onClick={() => send()} disabled={!ready || !input.trim()}><Send size={12} /> Send</Button>
                )}
              </div>
            </div>
          </div>
        </div>
      </section>

      <ContextPanel agent={agent} model={model} messages={messages} partial={partial} running={running} />
    </div>
  );
}

const TOOL_ICONS: Record<string, typeof FileCode2> = { Read: FileCode2, Write: FilePlus, Edit: FilePen, Bash: Terminal, Glob: FileSearch, Grep: Search, Skill: Sparkles };

function ToolRow({ call: c, result, running, openFile }: { call: ToolCall; result?: string; running: boolean; openFile: (p: string) => void }) {
  const [open, setOpen] = useState(false);
  const Icon = c.function.name.startsWith('mcp__') ? Plug : TOOL_ICONS[c.function.name] ?? Bot;
  const failed = result !== undefined && /^(Error|The user did not allow)/.test(result);
  let path = '';
  try {
    path = JSON.parse(c.function.arguments || '{}').file_path ?? '';
  } catch {
    /* no path */
  }
  return (
    <div className="rounded-ui border border-line bg-surface">
      <button onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex h-8 w-full items-center gap-2 px-3 text-left text-xs">
        <ChevronRight size={13} className={`shrink-0 text-faint transition-transform ${open ? 'rotate-90' : ''}`} aria-hidden />
        <Icon size={13} className="shrink-0 text-muted" aria-hidden />
        <span className="font-medium">{c.function.name.replace(/^mcp__/, 'MCP ')}</span>
        <span className="min-w-0 flex-1 truncate font-mono text-muted">{summarizeArgs(c.function.arguments)}</span>
        {result === undefined ? (running ? <Loader2 size={12} className="animate-spin text-accent" aria-label="Running" /> : <Badge>Interrupted</Badge>) : failed ? <Badge tone="danger">{result.startsWith('The user') ? 'Declined' : 'Failed'}</Badge> : <Badge tone="success">Done</Badge>}
      </button>
      {open && (
        <div className="border-t border-line p-3">
          {path && !failed && <button className="mb-2 text-xs text-accent hover:underline" onClick={() => openFile(path)}>Open {path} in the editor</button>}
          <pre className="max-h-80 overflow-auto font-mono text-xs leading-5 whitespace-pre-wrap text-muted">{result ?? 'Waiting for the result…'}</pre>
        </div>
      )}
    </div>
  );
}

function ContextPanel({ agent, model, messages, partial, running }: { agent?: Agent; model: string; messages: Message[]; partial: string; running: boolean }) {
  const { models, settings, openFile } = useApp();
  const m = models.find((x) => x.id === model);
  const chars = messages.reduce((n, x) => n + (('content' in x && x.content) || '').length + (x.role === 'assistant' ? JSON.stringify(x.tool_calls ?? []).length : 0), 0) + partial.length;
  const tokens = Math.round(chars / 4);
  const limit = m?.context_length ?? 0;
  const calls = messages.flatMap((x) => (x.role === 'assistant' ? x.tool_calls ?? [] : []));
  const changed = [...new Set(messages.flatMap((x) => (x.role === 'tool' ? [/^(?:Created|Updated) (.+)\.$/.exec(x.content)?.[1]].filter((v): v is string => !!v) : [])))];
  return (
    <aside className="flex w-72 shrink-0 flex-col gap-5 overflow-y-auto border-l border-line bg-surface p-4 text-[13px]" aria-label="Task context">
      <section>
        <h3 className="mb-2 text-xs font-semibold text-muted">AGENT</h3>
        <p className="font-medium">{agent?.name ?? '—'}</p>
        <p className="mt-0.5 text-xs text-muted">{agent?.description}</p>
        <div className="mt-2 flex flex-wrap gap-1">{agent?.tools.map((t) => <Badge key={t}>{t}</Badge>)}</div>
      </section>
      <section>
        <h3 className="mb-2 text-xs font-semibold text-muted">MODEL</h3>
        <p className="font-mono text-xs break-all">{model || 'None selected'}</p>
        <p className="mt-1">{m ? <Badge tone="success">Free right now</Badge> : model ? <Badge tone="warning">Not in the free list</Badge> : null}</p>
      </section>
      <section>
        <h3 className="mb-2 text-xs font-semibold text-muted">STATUS</h3>
        <p className="flex items-center gap-2">{running ? <><Loader2 size={13} className="animate-spin text-accent" /> Working</> : messages.length ? 'Idle' : 'Not started'}</p>
        <p className="mt-1 text-xs text-muted">{calls.length} tool calls · mode: {settings.autonomy}</p>
      </section>
      <section>
        <h3 className="mb-2 text-xs font-semibold text-muted">CONTEXT USAGE</h3>
        <div className="h-1.5 overflow-hidden rounded-full bg-surface-3" role="progressbar" aria-valuenow={tokens} aria-valuemax={limit || undefined} aria-label="Context used">
          <div className={`h-full ${limit && tokens / limit > 0.8 ? 'bg-warning' : 'bg-accent'}`} style={{ width: `${limit ? Math.min(100, (tokens / limit) * 100) : 0}%` }} />
        </div>
        <p className="mt-1.5 text-xs text-muted">About {tokens.toLocaleString()} tokens{limit ? ` of ${limit.toLocaleString()}` : ''} (estimated from text length)</p>
      </section>
      <section>
        <h3 className="mb-2 text-xs font-semibold text-muted">FILES CHANGED</h3>
        {changed.length === 0 ? <p className="text-xs text-faint">None yet.</p> : (
          <ul className="flex flex-col gap-0.5">
            {changed.map((f) => <li key={f}><button className="w-full truncate text-left font-mono text-xs text-accent hover:underline" onClick={() => openFile(f)}>{f}</button></li>)}
          </ul>
        )}
      </section>
    </aside>
  );
}
