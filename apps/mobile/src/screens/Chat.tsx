import { Check, FilePen, FilePlus, FileText, History, List, Loader2, Plus, Send, Square, Trash2, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { chatStore, newChatId, supabaseChats, syncedChats, titleFor, type ChatSummary } from '../lib/chats';
import { supabase } from '../lib/auth';
import { runAgent, SYSTEM_PROMPT, type Change } from '../lib/agent';
import { chat, diffLines, dropUnansweredToolCalls, withSystem, type Message, type ToolCall } from '@colosseum/core';
import { workspaceFor } from '../lib/workspace';
import { Button } from '../ui';

interface Props {
  account: string;
  apiKey: string;
  model: string;
  openSettings: () => void;
}

export default function Chat({ account, apiKey, model, openSettings }: Props) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [pending, setPending] = useState<{ change: Change; resolve: (ok: boolean) => void }>();
  const stopped = useRef(false);
  const store = useMemo(() => syncedChats(chatStore(account), supabaseChats(supabase())), [account]);
  const ws = useMemo(() => workspaceFor(account), [account]);
  const [chatId, setChatId] = useState<string | null>(null);
  const [history, setHistory] = useState<ChatSummary[] | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState('');
  const changed = useRef(false); // true when messages changed by this session, not by opening a saved chat

  // Save after every new message, so a chat survives closing the app mid-task.
  useEffect(() => {
    if (!changed.current || !chatId || !messages.some((m) => m.role === 'user')) return;
    changed.current = false;
    store.save({ id: chatId, title: titleFor(messages), updatedAt: Date.now(), messages }).catch((e) => setError(`Could not save this chat: ${(e as Error).message}`));
  }, [messages, chatId, store]);

  async function refreshHistory() {
    setSyncing(true);
    try {
      const { chats, error } = await store.list();
      setHistory(chats);
      setSyncError(error ?? '');
    } catch (e) {
      setHistory(null);
      setError((e as Error).message);
    } finally {
      setSyncing(false);
    }
  }
  function openHistory() {
    setHistory([]);
    void refreshHistory();
  }

  async function openChat(id: string) {
    try {
      const saved = await store.load(id);
      setMessages(withSystem({ role: 'system', content: SYSTEM_PROMPT }, dropUnansweredToolCalls(saved.messages)));
      setChatId(id);
      setError('');
      setHistory(null);
    } catch (e) {
      setError(`Could not open the chat: ${(e as Error).message}`);
    }
  }

  async function deleteChat(c: ChatSummary) {
    if (!confirm(`Delete “${c.title}” from all your devices? Files it changed stay in the workspace.`)) return;
    try {
      await store.remove(c.id);
    } catch (e) {
      return setSyncError(`Not deleted: ${(e as Error).message}. Try again when you are online.`);
    }
    if (c.id === chatId) newChat();
    await refreshHistory();
  }

  function newChat() {
    setMessages([]);
    setChatId(null);
    setError('');
  }
  const bottom = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: 'end' });
  }, [messages, busy]);

  const ready = Boolean(apiKey && model);

  async function send() {
    const text = input.trim();
    if (!text || busy || !ready) return;
    const history: Message[] = [...(messages.length ? messages : [{ role: 'system' as const, content: SYSTEM_PROMPT }]), { role: 'user', content: text }];
    changed.current = true;
    if (!chatId) setChatId(newChatId());
    setMessages(history);
    setInput('');
    setError('');
    setBusy(true);
    stopped.current = false;
    try {
      await runAgent(history, {
        ws,
        chat: (msgs, tools) => {
          if (stopped.current) throw new Error('Stopped.');
          return chat({ apiKey, model, messages: msgs, tools });
        },
        approve: (change) => (stopped.current ? Promise.resolve(false) : new Promise((resolve) => setPending({ change, resolve }))),
        onMessage: (m) => ((changed.current = true), setMessages((prev) => [...prev, m])),
      });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function decide(ok: boolean) {
    pending?.resolve(ok);
    setPending(undefined);
  }

  const results = new Map(messages.flatMap((m) => (m.role === 'tool' ? [[m.tool_call_id, m.content] as const] : [])));
  const visible = messages.filter((m) => m.role === 'user' || m.role === 'assistant');

  return (
    <div className="flex h-full flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        {visible.length === 0 && (
          <div className="mx-auto mt-16 max-w-sm text-center">
            <h1 className="text-lg font-semibold">What should we build?</h1>
            <p className="mt-2 text-sm text-muted">
              Describe a change. COLOSSEUM reads and edits files in this app's workspace, and asks you before every change.
            </p>
            {!ready && (
              <Button variant="primary" className="mt-6" onClick={openSettings}>
                {apiKey ? 'Choose a free model' : 'Add your OpenRouter key'}
              </Button>
            )}
          </div>
        )}
        <ol className="mx-auto flex max-w-2xl flex-col gap-3">
          {visible.map((m, i) => (
            <li key={i}>
              {m.role === 'user' ? (
                <div className="ml-8 rounded-ui bg-surface-2 px-3 py-2 text-sm whitespace-pre-wrap">{m.content}</div>
              ) : (
                <div className="flex flex-col gap-1.5">
                  {m.content && <div className="text-sm leading-relaxed whitespace-pre-wrap">{m.content}</div>}
                  {m.role === 'assistant' && m.tool_calls?.map((c) => <ToolRow key={c.id} call={c} result={results.get(c.id)} />)}
                </div>
              )}
            </li>
          ))}
        </ol>
        {busy && !pending && (
          <p className="mx-auto mt-3 flex max-w-2xl items-center gap-2 text-sm text-muted" role="status">
            <Loader2 size={16} className="animate-spin" aria-hidden /> Working…
          </p>
        )}
        {error && (
          <p className="mx-auto mt-3 max-w-2xl rounded-ui border border-danger px-3 py-2 text-sm text-danger" role="alert">
            {error}
          </p>
        )}
        <div ref={bottom} />
      </div>

      <form
        className="flex shrink-0 items-end gap-2 border-t border-line bg-surface p-3"
        onSubmit={(e) => (e.preventDefault(), send())}
      >
        <Button type="button" variant="ghost" aria-label="New chat" disabled={busy} onClick={newChat}>
          <Plus size={18} />
        </Button>
        <Button type="button" variant="ghost" aria-label="Saved chats" disabled={busy} onClick={openHistory}>
          <History size={18} />
        </Button>
        <textarea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={ready ? 'Describe a change…' : 'Set up Settings first'}
          disabled={!ready}
          rows={1}
          aria-label="Message"
          className="max-h-40 min-h-10 flex-1 resize-none rounded-ui border border-line bg-bg px-3 py-2 text-sm placeholder:text-muted focus:border-accent focus:outline-none disabled:opacity-50"
        />
        {busy ? (
          <Button type="button" variant="danger" aria-label="Stop" onClick={() => ((stopped.current = true), decide(false))}>
            <Square size={16} />
          </Button>
        ) : (
          <Button type="submit" variant="primary" aria-label="Send" disabled={!ready || !input.trim()}>
            <Send size={16} />
          </Button>
        )}
      </form>

      {pending && <ApprovalSheet change={pending.change} onDecide={decide} />}
      {history && (
        <div className="fixed inset-0 z-20 flex flex-col justify-end bg-black/50" role="dialog" aria-modal="true" aria-label="Saved chats">
          <div className="max-h-[80%] overflow-y-auto rounded-t-xl border-t border-line bg-surface pb-[env(safe-area-inset-bottom)]">
            <div className="flex items-center px-4 pt-3">
              <h2 className="flex-1 text-base font-semibold">Saved chats</h2>
              <Button variant="ghost" aria-label="Close" onClick={() => setHistory(null)}>
                <X size={18} />
              </Button>
            </div>
            <p className="px-4 pb-2 text-xs text-muted" role="status">
              {syncing ? 'Syncing with your account…' : syncError ? `Not synced: ${syncError}` : 'Synced with your account.'}
            </p>
            {history.length === 0 && !syncing && <p className="px-4 pb-6 text-sm text-muted">No saved chats yet. Chats are saved as you work and synced to your account.</p>}
            <ul>
              {history.map((c) => (
                <li key={c.id} className="flex items-center border-t border-line">
                  <button onClick={() => openChat(c.id)} className={`flex min-h-14 min-w-0 flex-1 flex-col justify-center px-4 text-left ${c.id === chatId ? 'text-accent' : ''}`}>
                    <span className="truncate text-sm">{c.title}</span>
                    <span className="text-xs text-muted">{new Date(c.updatedAt).toLocaleString()}</span>
                  </button>
                  <Button variant="ghost" aria-label={`Delete ${c.title}`} className="mr-2" onClick={() => deleteChat(c)}>
                    <Trash2 size={16} />
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </div>
  );
}

const TOOL_LABELS: Record<string, [typeof FileText, string]> = {
  list_files: [List, 'List files'],
  read_file: [FileText, 'Read'],
  write_file: [FilePlus, 'Write'],
  edit_file: [FilePen, 'Edit'],
};

function ToolRow({ call, result }: { call: ToolCall; result?: string }) {
  const [Icon, verb] = TOOL_LABELS[call.function.name] ?? [FileText, call.function.name];
  let path = '';
  try {
    path = JSON.parse(call.function.arguments).path ?? '';
  } catch {
    /* shown without a path */
  }
  const failed = result !== undefined && (result.startsWith('Error') || result.startsWith('The user rejected'));
  return (
    <div className="flex flex-col gap-0.5 rounded-ui border border-line bg-surface px-3 py-2">
      <div className="flex items-center gap-2 text-xs text-muted">
        <Icon size={14} aria-hidden />
        <span>{verb}</span>
        <span className="truncate font-mono text-fg">{path}</span>
        {result === undefined && <Loader2 size={12} className="ml-auto animate-spin" aria-label="Running" />}
      </div>
      {failed && <div className="text-xs text-danger">{result}</div>}
    </div>
  );
}

function ApprovalSheet({ change, onDecide }: { change: Change; onDecide: (ok: boolean) => void }) {
  const lines = change.before === null ? change.after.split('\n').map((text) => ({ kind: '+' as const, text })) : diffLines(change.before, change.after);
  const added = lines.filter((l) => l.kind === '+').length;
  const removed = lines.filter((l) => l.kind === '-').length;
  return (
    <div className="fixed inset-0 z-10 flex items-end bg-black/50" role="dialog" aria-modal="true" aria-labelledby="approval-title">
      <div className="flex max-h-[85%] w-full flex-col rounded-t-xl border-t border-line bg-surface pb-[env(safe-area-inset-bottom)]">
        <div className="border-b border-line px-4 py-3">
          <h2 id="approval-title" className="text-sm font-semibold">
            {change.before === null ? 'Create file' : 'Change file'}
          </h2>
          <p className="mt-0.5 flex gap-3 font-mono text-xs">
            <span className="truncate">{change.path}</span>
            <span className="text-success">+{added}</span>
            <span className="text-danger">−{removed}</span>
          </p>
        </div>
        <pre className="min-h-0 flex-1 overflow-auto font-mono text-xs leading-5">
          {lines.map((l, i) => (
            <div key={i} className={`px-4 whitespace-pre ${l.kind === '+' ? 'bg-add' : l.kind === '-' ? 'bg-del' : ''}`}>
              <span className="mr-3 text-muted select-none">{l.kind}</span>
              {l.text}
            </div>
          ))}
        </pre>
        <div className="flex gap-2 border-t border-line p-3">
          <Button className="flex-1" onClick={() => onDecide(false)}>
            <X size={16} aria-hidden /> Reject
          </Button>
          <Button variant="primary" className="flex-1" onClick={() => onDecide(true)} autoFocus>
            <Check size={16} aria-hidden /> Apply change
          </Button>
        </div>
      </div>
    </div>
  );
}
